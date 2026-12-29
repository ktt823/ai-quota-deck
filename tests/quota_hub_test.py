import http.client
import importlib.util
import io
import json
import os
import struct
import sys
import tempfile
import threading
import time
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path

os.environ["QUOTA_HUB_HOME"] = tempfile.mkdtemp()
spec = importlib.util.spec_from_file_location(
    "quota_hub", Path(__file__).resolve().parent.parent / "mac-hub" / "quota_hub.py"
)
hub = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hub)


def push(provider="claude", observed_at=None, **payload):
    return {"version": 1, "provider": provider, "observed_at": observed_at or int(time.time()), "payload": payload}


def frame(message):
    body = json.dumps(message).encode()
    return struct.pack("=I", len(body)) + body


class QuotaHub(unittest.TestCase):
    def test_chrome_pushes_are_stored_and_older_ones_ignored(self):
        now = int(time.time())
        sink = io.BytesIO()
        stream = frame(push(observed_at=now, a=1)) + frame(push(observed_at=now - 9, a=2)) + frame(push("codex"))
        hub.native_host(hub.BRIDGE_ORIGIN, io.BytesIO(stream), sink)
        self.assertEqual(hub.read("claude")["payload"], {"a": 1})
        self.assertIsNone(hub.read("codex"))
        self.assertIn(b'"ok": false', sink.getvalue())

    def test_another_extension_is_refused(self):
        hub.native_host("chrome-extension://other/", io.BytesIO(frame(push("gemini"))), io.BytesIO())
        self.assertIsNone(hub.read("gemini"))

    def test_only_this_mac_and_the_tailnet_are_answered(self):
        for allowed in ("127.0.0.1", "100.64.0.1", "100.127.255.254", "fd7a:115c:a1e0::1"):
            self.assertTrue(hub.is_allowed(allowed), allowed)
        for refused in ("192.168.1.5", "100.128.0.1", "8.8.8.8", "::ffff:8.8.8.8", "x"):
            self.assertFalse(hub.is_allowed(refused), refused)

    def test_web_service(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), hub.Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        hub.PROBLEMS["codex"] = "x"
        hub.store(push("gemini"), hub.BROWSER)

        def ask(method, path):
            connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=5)
            connection.request(method, path)
            reply = connection.getresponse()
            body = reply.read()
            connection.close()
            return reply.status, body

        self.assertEqual(ask("POST", "/quota.json")[0], 501)
        self.assertEqual(ask("GET", "/../quota_hub.py")[0], 404)
        self.assertIn("AI 剩餘額度".encode(), ask("GET", "/")[1])
        answer = json.loads(ask("GET", "/quota.json")[1])
        self.assertIn("gemini", answer["providers"])
        self.assertEqual(answer["problems"], {"codex": "x"})
        server.shutdown()
        server.server_close()
        hub.PROBLEMS.clear()

    def test_official_commands(self):
        folder = Path(tempfile.mkdtemp())

        def tool(name, script):
            (folder / name).write_text("#!%s\n%s" % (sys.executable, script), "utf-8")
            (folder / name).chmod(0o755)

        codex = {"rateLimits": {"planType": "plus",
                 "primary": {"usedPercent": 12, "windowDurationMins": 300, "resetsAt": 1798560000},
                 "secondary": {"usedPercent": 18, "windowDurationMins": 10080, "resetsAt": None}}}
        tool("codex", "import sys,json\nfor line in sys.stdin:\n m=json.loads(line)\n"
             " if m.get('id')==2: print(json.dumps({'id':2,'result':%r}),flush=True)\n" % codex)
        agy = {"command": {"name": "usage", "data": {"groups": [{"name": "Claude and GPT models", "buckets": [
            {"window": "weekly", "remaining_fraction": 0.75, "reset_time": "2027-01-05T06:19:00Z"},
            {"window": "5h", "remaining_fraction": 1, "reset_time": "1970-01-01T00:00:00Z"}]}]}}}
        tool("agy", "import sys,json\nif sys.argv[1]=='usage': print(json.dumps(%r))\n" % agy)
        path = os.environ["PATH"]
        os.environ["PATH"] = str(folder)
        try:
            hub.read_commands()
            self.assertEqual(hub.PROBLEMS, {})
            payload = hub.read("codex")["payload"]
            self.assertEqual(payload["plan"], "Plus")
            self.assertEqual([w["label"] for w in payload["windows"]], ["Session (5h)", "Weekly"])
            weekly, session = hub.read("antigravity")["payload"]["windows"]
            self.assertEqual((weekly["label"], weekly["percent"]), ("Weekly · Claude+GPT", 25.0))
            self.assertEqual(weekly["resets_at"], 1799129940)
            self.assertIsNone(session["resets_at"])
            tool("agy", "import sys\nsys.exit(1)\n")
            hub.read_commands()
            self.assertIn("還沒登入", hub.PROBLEMS["antigravity"])
        finally:
            os.environ["PATH"] = path
            hub.PROBLEMS.clear()


if __name__ == "__main__":
    unittest.main()
