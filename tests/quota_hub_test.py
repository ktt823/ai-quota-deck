import http.client
import importlib.util
import io
import json
import os
import shutil
import struct
import sys
import tempfile
import threading
import time
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path

os.environ["QUOTA_HUB_HOME"] = tempfile.mkdtemp()
sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "mac-hub"))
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
    def setUp(self):
        shutil.rmtree(hub.DATA, ignore_errors=True)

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
        for logo in hub.LOGOS:
            self.assertIn(b"<svg", ask("GET", logo)[1])
        self.assertEqual(ask("GET", "/logos/../phone.html")[0], 404)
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


class Alerts(unittest.TestCase):
    NOW = 1_798_600_000

    def setUp(self):
        self.state = {}

    def check(self, minutes, session, weekly=50, resets=3600, week_resets=300_000, provider="codex", age=0):
        """`resets` 從 NOW 起算。"""
        now = self.NOW + minutes * 60
        windows = [
            {"label": "Session (5h)", "percent": session, "resets_at": self.NOW + resets, "window_seconds": 18000},
            {"label": "Weekly", "percent": weekly, "resets_at": self.NOW + week_resets, "window_seconds": 604800},
        ]
        reading = {provider: {"observed_at": now - age, "payload": {"windows": windows}}}
        return [a["kind"] for a in hub.alerts.check(self.state, reading, now, self.NOW - 9999)]

    def test_low_out_and_back_are_each_said_once(self):
        self.assertEqual(self.check(0, 50), [])
        self.assertEqual(self.check(1, 81), ["low"])
        self.assertEqual(self.check(2, 85), [])
        self.assertEqual(self.check(3, 100), ["out"])
        self.assertEqual(self.check(4, 100), [])
        self.assertEqual(self.check(61, 0, resets=90000), ["back"])
        self.assertEqual(self.check(62, 0, resets=90060), [])
        self.assertEqual(self.check(90, 82, resets=90060), ["low"])

    def test_a_reset_does_not_help_while_the_week_is_used_up(self):
        self.check(0, 100, weekly=100)
        self.assertEqual(self.check(61, 0, weekly=100, resets=90000), [])

    def test_a_reset_without_running_out_is_not_news(self):
        self.check(0, 85)
        self.assertEqual(self.check(61, 0, resets=90000), [])

    def test_weekly_quota_about_to_be_wasted(self):
        self.assertEqual(self.check(0, 0, weekly=50, week_resets=23 * 3600), ["waste"])
        self.assertEqual(self.check(5, 0, weekly=50, week_resets=23 * 3600), [])
        self.state = {}
        self.assertEqual(self.check(0, 0, weekly=70, week_resets=23 * 3600), [])

    def test_missing_data_is_said_once_until_it_returns(self):
        self.assertEqual(self.check(0, 0, age=1900), ["stale"])
        self.assertEqual(self.check(5, 0, age=2200), [])
        self.assertEqual(self.check(6, 0), [])
        self.assertEqual(self.check(50, 0, age=1900), ["stale"])

    def test_browser_readings_are_understood(self):
        claude = hub.alerts.windows_of("claude", {"limits": [
            {"kind": "session", "percent": 48.0, "resets_at": "2026-12-30T10:20:00.123456+00:00", "scope": None},
            {"kind": "weekly_scoped", "percent": 9, "resets_at": None, "scope": {"model": {"display_name": "Opus"}}}]})
        self.assertEqual([w["title"] for w in claude], ["5 小時", "每週（Opus）"])
        self.assertEqual(claude[0]["resets_at"], 1798626000)
        gemini = hub.alerts.windows_of("gemini", {"ratio5h": 0.5, "resetTime5h": 5, "ratio7d": 0, "resetTime7d": 6})
        self.assertEqual([w["percent"] for w in gemini], [50.0, 0])

    def test_unsent_alerts_are_retried_and_then_sent_once(self):
        hub.store(push("codex", windows=[{"label": "Weekly", "percent": 90, "resets_at": None, "window_seconds": 604800}]), hub.COMMANDS)
        hub.save(hub.HOME / "telegram.json", {"token": "secret", "chat": 1})
        calls, real = [], hub.alerts.telegram

        def fake(token, method, **values):
            calls.append(values["text"])
            if len(calls) == 1:
                raise hub.alerts.TelegramError("x")

        hub.alerts.telegram = fake
        try:
            with self.assertRaises(hub.alerts.TelegramError):
                hub.check_alerts(0)
            hub.check_alerts(0)
            hub.check_alerts(0)
        finally:
            hub.alerts.telegram = real
        self.assertEqual(calls, ["🟠 Codex 每週只剩 10%。"] * 2)
        self.assertNotIn("secret", json.dumps(hub.snapshot()))
        self.assertEqual(hub.snapshot()["alerts"][0]["kind"], "low")


if __name__ == "__main__":
    unittest.main()
