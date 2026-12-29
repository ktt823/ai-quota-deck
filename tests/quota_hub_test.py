import http.client
import importlib.util
import io
import json
import os
import struct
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

        def ask(method, path, body=None, kind="application/json"):
            connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=5)
            connection.request(method, path, body, {"Content-Type": kind} if body else {})
            reply = connection.getresponse()
            return reply.status, reply.read()

        self.assertEqual(ask("POST", "/share", json.dumps(push("muse", windows=[])))[0], 204)
        self.assertEqual(ask("POST", "/share", json.dumps(push("claude")))[0], 400)
        self.assertEqual(ask("POST", "/share", json.dumps(push("grok")), "text/plain")[0], 404)
        self.assertEqual(ask("POST", "/share", "nonsense")[0], 400)
        self.assertEqual(ask("GET", "/../quota_hub.py")[0], 404)
        self.assertIn("AI 剩餘額度".encode(), ask("GET", "/")[1])
        self.assertIn("muse", json.loads(ask("GET", "/quota.json")[1])["providers"])
        server.shutdown()


if __name__ == "__main__":
    unittest.main()
