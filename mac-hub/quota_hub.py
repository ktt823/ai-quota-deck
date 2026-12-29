#!/usr/bin/env python3
"""AI 額度中心：讓一台常開的 Mac 代替其他電腦開 claude.ai 與 Gemini。

  python3 quota_hub.py install     安裝（或更新）並啟動
  python3 quota_hub.py status      查看目前收到的資料
  python3 quota_hub.py uninstall   停止並移除自動啟動與 Chrome 連線

只存放額度百分比與重置時間。只回應這台 Mac 與同一個 Tailscale 網路裡的裝置。
相容 macOS 內建的 Python 3.9，不需要安裝任何套件。
"""
import ipaddress
import json
import os
import plistlib
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PORT = 8787
HOST_NAME = "io.github.ktt823.ai_quota_deck"
BRIDGE_ORIGIN = "chrome-extension://jlblffcabkbddjebkhmfjkocajchabic/"
LABEL = "io.github.ktt823.ai-quota-hub"
HOME = Path(os.environ.get("QUOTA_HUB_HOME") or Path.home() / "ai-quota-hub")
DATA = HOME / "data"
AGENT = Path.home() / "Library/LaunchAgents" / (LABEL + ".plist")
CHROME_HOST = (
    Path.home() / "Library/Application Support/Google/Chrome/NativeMessagingHosts" / (HOST_NAME + ".json")
)
TAILSCALE = "/Applications/Tailscale.app/Contents/MacOS/Tailscale"
# 瀏覽器分頁讀到的，與 Windows 面板分享過來給手機看的。
BROWSER = ("claude", "gemini")
SHARED = ("codex", "antigravity", "muse", "grok", "grok_bot")
MAX_BYTES = 64 * 1024
TAILNET = [ipaddress.ip_network("100.64.0.0/10"), ipaddress.ip_network("fd7a:115c:a1e0::/48")]


# ── 資料 ────────────────────────────────────────────────────────────────────

def read(provider):
    try:
        return json.loads((DATA / (provider + ".json")).read_text("utf-8"))
    except (OSError, ValueError):
        return None


def store(message, allowed):
    """收下較新的額度；格式不對就拒絕。"""
    if not isinstance(message, dict) or message.get("provider") not in allowed:
        raise ValueError("unknown provider")
    observed = message.get("observed_at")
    if type(observed) is not int or not 0 < observed <= time.time() + 60:
        raise ValueError("bad observed_at")
    if message.get("version") != 1 or not isinstance(message.get("payload"), dict):
        raise ValueError("bad payload")
    provider = message["provider"]
    previous = read(provider)
    if previous and previous["observed_at"] >= observed:
        return
    DATA.mkdir(parents=True, exist_ok=True)
    kept = {key: message[key] for key in ("version", "provider", "observed_at", "payload")}
    handle, staging = tempfile.mkstemp(dir=str(DATA))
    with os.fdopen(handle, "w", encoding="utf-8") as file:
        json.dump(kept, file)
    os.replace(staging, DATA / (provider + ".json"))


def snapshot():
    found = {provider: read(provider) for provider in BROWSER + SHARED}
    return {"version": 1, "providers": {key: value for key, value in found.items() if value}}


# ── Chrome 連線（由擴充功能啟動） ───────────────────────────────────────────

def native_host(origin, source, sink):
    if origin != BRIDGE_ORIGIN:
        return
    while True:
        prefix = source.read(4)
        if len(prefix) < 4:
            return
        length = struct.unpack("=I", prefix)[0]
        if not 0 < length <= MAX_BYTES:
            return
        body = source.read(length)
        if len(body) < length:
            return
        try:
            store(json.loads(body), BROWSER)
            answer = {"ok": True}
        except (ValueError, OSError) as error:
            answer = {"ok": False, "error": str(error)}
        data = json.dumps(answer).encode()
        sink.write(struct.pack("=I", len(data)) + data)
        sink.flush()


# ── 網頁與資料服務 ──────────────────────────────────────────────────────────

def is_allowed(address):
    try:
        ip = ipaddress.ip_address(address.split("%")[0])
    except ValueError:
        return False
    return ip.is_loopback or any(ip in network for network in TAILNET)


class Handler(BaseHTTPRequestHandler):
    timeout = 15

    def log_message(self, *args):
        pass

    def answer(self, status, body=b"", kind="application/json; charset=utf-8"):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if not is_allowed(self.client_address[0]):
            return self.answer(403)
        path = self.path.split("?")[0]
        if path == "/quota.json":
            return self.answer(200, json.dumps(snapshot()).encode())
        if path == "/":
            page = Path(__file__).resolve().with_name("phone.html").read_bytes()
            return self.answer(200, page, "text/html; charset=utf-8")
        return self.answer(404)

    def do_POST(self):
        # 限定 JSON：其他網站的網頁無法不經同意就送出這種請求。
        if not is_allowed(self.client_address[0]):
            return self.answer(403)
        if self.path != "/share" or self.headers.get_content_type() != "application/json":
            return self.answer(404)
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if not 0 < length <= MAX_BYTES:
                raise ValueError("bad length")
            store(json.loads(self.rfile.read(length)), SHARED)
        except ValueError:
            return self.answer(400)
        return self.answer(204)


def serve(port=PORT):
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()


# ── 安裝 ────────────────────────────────────────────────────────────────────

def tailscale_address():
    for command in (TAILSCALE, "tailscale", "/opt/homebrew/bin/tailscale", "/usr/local/bin/tailscale"):
        try:
            result = subprocess.run(
                [command, "ip", "-4"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=10
            )
        except (OSError, subprocess.TimeoutExpired):
            continue
        lines = result.stdout.decode().split()
        if result.returncode == 0 and lines and is_allowed(lines[0]):
            return lines[0]
    return None


def launchctl(*arguments):
    return subprocess.run(
        ["launchctl", *arguments], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
    ).returncode


def answers():
    try:
        with urllib.request.urlopen("http://127.0.0.1:%d/quota.json" % PORT, timeout=3) as reply:
            return json.load(reply).get("version") == 1
    except (OSError, ValueError):
        return False


def install():
    if sys.platform != "darwin":
        sys.exit("這個程式要在 Mac 上安裝。")
    source = Path(__file__).resolve().parent
    bridge = source.parent / "browser-bridge"
    if source != HOME.resolve():
        if not (bridge / "manifest.json").is_file():
            sys.exit("找不到 browser-bridge 資料夾，請重新下載完整的專案。")
        HOME.mkdir(parents=True, exist_ok=True)
        for name in ("quota_hub.py", "phone.html"):
            shutil.copyfile(source / name, HOME / name)
        # 直接覆蓋檔案：Chrome 載入的就是這個資料夾。
        for name in ["manifest.json"] + ["src/" + item.name for item in (bridge / "src").glob("*.js")]:
            target = HOME / "browser-bridge" / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(bridge / name, target)

    # Chrome 啟動程式時沒有終端機的 PATH，所以把 Python 的位置寫死。
    program = str(HOME / "quota_hub.py")
    wrapper = HOME / "chrome-host.sh"
    wrapper.write_text('#!/bin/sh\nexec "%s" "%s" "$@"\n' % (sys.executable, program), "utf-8")
    wrapper.chmod(0o755)
    CHROME_HOST.parent.mkdir(parents=True, exist_ok=True)
    CHROME_HOST.write_text(
        json.dumps(
            {
                "name": HOST_NAME,
                "description": "AI quota hub",
                "path": str(wrapper),
                "type": "stdio",
                "allowed_origins": [BRIDGE_ORIGIN],
            },
            indent=2,
        ),
        "utf-8",
    )

    AGENT.parent.mkdir(parents=True, exist_ok=True)
    with AGENT.open("wb") as file:
        plistlib.dump(
            {
                "Label": LABEL,
                "ProgramArguments": [sys.executable, program, "serve"],
                "RunAtLoad": True,
                "KeepAlive": True,
                "ThrottleInterval": 10,
                "StandardErrorPath": str(HOME / "error.log"),
            },
            file,
        )
    domain = "gui/%d" % os.getuid()
    launchctl("bootout", domain + "/" + LABEL)
    for _ in range(10):
        if launchctl("bootstrap", domain, str(AGENT)) == 0:
            break
        time.sleep(1)
    for _ in range(10):
        if answers():
            break
        time.sleep(1)
    else:
        sys.exit("安裝了，但服務沒有啟動。錯誤紀錄在 %s" % (HOME / "error.log"))

    address = tailscale_address()
    print("\n服務已啟動，開機登入後會自動執行。\n")
    print("接下來在這台 Mac 的 Chrome：")
    print("  1. 開啟 chrome://extensions，打開「開發人員模式」")
    print("  2. 按「載入未封裝項目」，選擇 %s" % (HOME / "browser-bridge"))
    print("  3. 點一下擴充功能圖示，按「允許」")
    print("  4. 登入 claude.ai 與 gemini.google.com，兩個分頁都留著\n")
    if address:
        print("Windows 面板填入的位址：%s" % address)
        print("手機開啟的網址：http://%s:%d" % (address, PORT))
    else:
        print("還沒找到 Tailscale。安裝並登入後，再執行一次 install 就會顯示位址。")


def status():
    print("服務：%s" % ("執行中" if answers() else "沒有回應"))
    print("Tailscale 位址：%s" % (tailscale_address() or "找不到"))
    providers = snapshot()["providers"]
    if not providers:
        print("還沒有收到任何額度資料。")
    for name, entry in providers.items():
        print("%s：%d 分鐘前" % (name, max(0, time.time() - entry["observed_at"]) // 60))


def uninstall():
    launchctl("bootout", "gui/%d/%s" % (os.getuid(), LABEL))
    for path in (AGENT, CHROME_HOST):
        if path.exists():
            path.unlink()
    print("已停止並移除自動啟動。資料夾 %s 可以自己刪除，擴充功能請到 chrome://extensions 移除。" % HOME)


def main():
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if command.startswith("chrome-extension://"):
        native_host(command, sys.stdin.buffer, sys.stdout.buffer)
    elif command in ("install", "status", "uninstall", "serve"):
        globals()[command]()
    else:
        print(__doc__)


if __name__ == "__main__":
    main()
