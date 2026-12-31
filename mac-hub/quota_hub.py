#!/usr/bin/env python3
"""AI 額度中心：由一台常開的 Mac 統一讀取額度，其他電腦與手機都向它拿。

  python3 quota_hub.py install     安裝（或更新）並啟動
  python3 quota_hub.py telegram    設定 Telegram 通知
  python3 quota_hub.py status      查看目前收到的資料
  python3 quota_hub.py uninstall   停止並移除自動啟動與 Chrome 連線

只存放額度百分比與重置時間。只回應這台 Mac 與同一個 Tailscale 網路裡的裝置。
相容 macOS 內建的 Python 3.9，不需要安裝任何套件。
"""
import calendar
import getpass
import ipaddress
import json
import os
import plistlib
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import alerts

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
# 前兩個由 Chrome 分頁讀取，後兩個由官方指令讀取。
BROWSER = ("claude", "gemini")
COMMANDS = ("codex", "antigravity")
READ_EVERY = 5 * 60
SEARCH = [Path.home() / ".local/bin", Path("/opt/homebrew/bin"), Path("/usr/local/bin")]
CODEX_APPS = [
    Path("/Applications/%s.app/Contents/Resources/codex" % name) for name in ("Codex", "ChatGPT")
]
MAX_BYTES = 64 * 1024
TAILNET = [ipaddress.ip_network("100.64.0.0/10"), ipaddress.ip_network("fd7a:115c:a1e0::/48")]


# ── 資料 ────────────────────────────────────────────────────────────────────

def read(provider):
    try:
        return json.loads((DATA / (provider + ".json")).read_text("utf-8"))
    except (OSError, ValueError):
        return None


def load(name):
    try:
        return json.loads((HOME / name).read_text("utf-8"))
    except (OSError, ValueError):
        return {}


def save(path, value):
    """一次寫完再換上去；暫存檔只有自己讀得到。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, staging = tempfile.mkstemp(dir=str(path.parent))
    with os.fdopen(handle, "w", encoding="utf-8") as file:
        json.dump(value, file, ensure_ascii=False)
    os.replace(staging, path)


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
    kept = {key: message[key] for key in ("version", "provider", "observed_at", "payload")}
    save(DATA / (provider + ".json"), kept)


def snapshot():
    found = {provider: read(provider) for provider in BROWSER + COMMANDS}
    return {
        "version": 1,
        "providers": {key: value for key, value in found.items() if value},
        "problems": dict(PROBLEMS),
        "alerts": load("alerts.json").get("alerts", []),
    }


# ── Codex 與 Antigravity（官方指令，自己管理登入） ──────────────────────────

PROBLEMS = {}


class Problem(Exception):
    """使用者看得懂、而且能自己處理的狀況。"""


def find_tool(name, extra=()):
    found = shutil.which(name)
    candidates = [Path(found)] if found else []
    for path in candidates + [folder / name for folder in SEARCH] + list(extra):
        if os.access(str(path), os.X_OK):
            return str(path)
    return None


def window(minutes, scope, percent, resets_at):
    names = {300: "Session (5h)", 1440: "Daily", 10080: "Weekly", 43200: "Monthly"}
    label = names.get(minutes, "%d-minute" % minutes)
    return {
        "label": label + (" · " + scope if scope else ""),
        "percent": min(100.0, max(0.0, float(percent))),
        "resets_at": resets_at,
        "window_seconds": minutes * 60,
        "severity": None,
    }


def parse_codex(result):
    limits = result.get("rateLimits") or {}
    windows = [
        window(item["windowDurationMins"], "", item["usedPercent"], item.get("resetsAt"))
        for item in (limits.get("primary"), limits.get("secondary"))
        if item and item.get("windowDurationMins")
    ]
    plan = limits.get("planType")
    return {"plan": "Plus" if plan == "plus" else plan, "windows": windows}


def read_codex():
    tool = find_tool("codex", CODEX_APPS)
    if not tool:
        raise Problem("Mac 上沒有安裝 Codex")
    server = subprocess.Popen(
        [tool, "app-server"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL
    )
    timer = threading.Timer(40, server.kill)
    timer.start()
    try:
        client = {"name": "ai-quota-hub", "title": "AI quota hub", "version": "1"}
        for message in (
            {"id": 1, "method": "initialize", "params": {"clientInfo": client}},
            {"method": "initialized"},
            {"id": 2, "method": "account/rateLimits/read"},
        ):
            server.stdin.write(json.dumps(message).encode() + b"\n")
            server.stdin.flush()
        for line in server.stdout:
            answer = json.loads(line)
            if answer.get("id") != 2:
                continue
            if "result" in answer:
                return parse_codex(answer["result"])
            if "authentication" in str(answer.get("error")):
                raise Problem("Mac 上的 Codex 還沒登入")
            break
    finally:
        # 關掉輸入就會自己結束；npm 版外面多包一層，直接砍會留下裡面那個。
        server.stdin.close()
        try:
            server.wait(5)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait()
        timer.cancel()
        server.stdout.close()
    raise Problem("Mac 上的 Codex 沒有回傳額度")


def parse_antigravity(answer):
    windows = []
    for group in answer["command"]["data"]["groups"]:
        name = group["name"]
        scope = name[: -len("models")].strip() if name.lower().endswith("models") else name
        for bucket in group["buckets"]:
            minutes = {"5h": 300, "weekly": 10080}.get(bucket.get("window"))
            left = bucket.get("remaining_fraction")
            if not minutes or bucket.get("disabled") or not isinstance(left, (int, float)):
                continue
            # 1970 年代表這個週期還沒開始；還沒用過的重置時間也沒有意義。
            moment = bucket.get("reset_time") or "1970-01-01T00:00:00Z"
            resets_at = int(calendar.timegm(time.strptime(moment[:19], "%Y-%m-%dT%H:%M:%S")))
            windows.append(
                window(
                    minutes,
                    scope.replace(" and ", "+"),
                    (1 - left) * 100,
                    resets_at if resets_at > 0 and left < 1 else None,
                )
            )
    return {"plan": None, "windows": windows}


def read_antigravity():
    tool = find_tool("agy")
    if not tool:
        raise Problem("Mac 上沒有安裝 Antigravity CLI（agy）")
    env = dict(os.environ, AGY_CLI_DISABLE_AUTO_UPDATE="true")

    def run(*arguments):
        return subprocess.run(
            [tool, *arguments],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=40,
            env=env,
        )

    # 沒登入時直接查額度會跳出登入網頁，所以先問登入狀態。
    if run("login", "--status").returncode != 0:
        raise Problem("Mac 上的 Antigravity 還沒登入")
    result = run("usage", "--json")
    if result.returncode != 0:
        raise Problem("Mac 上的 Antigravity 沒有回傳額度")
    return parse_antigravity(json.loads(result.stdout))


def read_commands():
    for provider, reader in (("codex", read_codex), ("antigravity", read_antigravity)):
        try:
            payload = reader()
            if not payload["windows"]:
                raise Problem("這個帳號沒有回報額度")
            message = {"version": 1, "provider": provider, "observed_at": int(time.time()), "payload": payload}
            store(message, COMMANDS)
            PROBLEMS.pop(provider, None)
        except Problem as problem:
            PROBLEMS[provider] = str(problem)
        except Exception as error:  # 任何一個壞掉都不能讓服務停下來。
            PROBLEMS[provider] = "讀取失敗（%s）" % type(error).__name__


def keep_reading():
    while True:
        read_commands()
        time.sleep(READ_EVERY)


# ── 通知 ────────────────────────────────────────────────────────────────────

def check_alerts(started):
    now = int(time.time())
    state = load("alerts.json")
    readings = {provider: read(provider) for provider in BROWSER + COMMANDS}
    alerts.check(state, {key: value for key, value in readings.items() if value}, now, started)
    # 先存再送：寧可漏一則，也不要每分鐘重複同一則。
    save(HOME / "alerts.json", state)
    settings = load("telegram.json")
    # 沒送成功的，一小時內會再試。
    waiting = [item for item in state["alerts"] if not item.get("sent") and now - item["at"] < 3600]
    if settings and waiting:
        alerts.send(settings, waiting, now)
        for item in waiting:
            item["sent"] = True
        save(HOME / "alerts.json", state)


def keep_checking():
    started = time.time()
    while True:
        time.sleep(60)
        try:
            check_alerts(started)
        except Exception as error:  # 通知壞掉不能影響讀額度。
            print("通知失敗：%s" % (error if isinstance(error, alerts.TelegramError) else type(error).__name__), file=sys.stderr, flush=True)


def telegram():
    print("1. 在 Telegram 找 @BotFather，傳 /newbot，照指示建立機器人。")
    print("2. 它會給你一串金鑰（token）。貼在下面，畫面不會顯示。直接按 Enter 則停用通知。\n")
    token = getpass.getpass("金鑰：").strip()
    target = HOME / "telegram.json"
    if not token:
        if target.exists():
            target.unlink()
        print("已停用 Telegram 通知。")
        return
    try:
        name = alerts.telegram(token, "getMe")["username"]
        print("\n3. 用手機打開 https://t.me/%s，按「開始」或傳任何一句話給它。等待中…" % name)
        chat = None
        for _ in range(60):
            for update in alerts.telegram(token, "getUpdates"):
                message = update.get("message") or {}
                if (message.get("chat") or {}).get("type") == "private":
                    chat = message["chat"]
            if chat:
                break
            time.sleep(3)
        if not chat:
            sys.exit("等了 3 分鐘沒有收到訊息，請再執行一次。")
        alerts.telegram(token, "sendMessage", chat_id=chat["id"], text="AI 額度通知設定好了 ✅")
    except alerts.TelegramError as error:
        sys.exit("設定失敗：%s" % error)
    save(target, {"token": token, "chat": chat["id"]})
    print("完成，通知會送給 %s。手機應該已經收到一則測試訊息。" % (chat.get("first_name") or "你"))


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


LOGOS = ["/logos/%s.svg" % name for name in ("claude", "codex", "antigravity", "gemini")]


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
        if path in LOGOS:
            folder = Path(__file__).resolve().parent
            folder = folder if (folder / "logos").is_dir() else folder.parent / "src"
            return self.answer(200, (folder / path[1:]).read_bytes(), "image/svg+xml")
        return self.answer(404)


def serve(port=PORT):
    threading.Thread(target=keep_reading, daemon=True).start()
    threading.Thread(target=keep_checking, daemon=True).start()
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
        for name in ("quota_hub.py", "alerts.py", "phone.html"):
            shutil.copyfile(source / name, HOME / name)
        (HOME / "logos").mkdir(exist_ok=True)
        for logo in LOGOS:
            shutil.copyfile(source.parent / "src" / logo[1:], HOME / logo[1:])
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
                # 背景服務沒有終端機的 PATH，codex 可能需要它才找得到 node。
                "EnvironmentVariables": {"PATH": os.environ.get("PATH", "/usr/bin:/bin")},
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

    print("正在檢查 Codex 與 Antigravity…")
    read_commands()
    address = tailscale_address()
    print("\n服務已啟動，開機登入後會自動執行。\n")
    print("接下來在這台 Mac 的 Chrome：")
    print("  1. 開啟 chrome://extensions，打開「開發人員模式」")
    print("  2. 按「載入未封裝項目」，選擇 %s" % (HOME / "browser-bridge"))
    print("  3. 點一下擴充功能圖示，按「允許」")
    print("  4. 登入 claude.ai 與 gemini.google.com，兩個分頁都留著\n")
    print("Codex：%s" % (PROBLEMS.get("codex") or "讀得到額度"))
    print("Antigravity：%s" % (PROBLEMS.get("antigravity") or "讀得到額度"))
    if PROBLEMS:
        print("  處理方式請看 mac-hub/README.md，登入後最多 5 分鐘會自動出現。")
    print()
    if address:
        print("Windows 面板填入的位址：%s" % address)
        print("手機開啟的網址：http://%s:%d" % (address, PORT))
    else:
        print("還沒找到 Tailscale。安裝並登入後，再執行一次 install 就會顯示位址。")


def status():
    print("服務：%s" % ("執行中" if answers() else "沒有回應"))
    print("Telegram 通知：%s" % ("已設定" if load("telegram.json") else "未設定（執行 telegram 來設定）"))
    print("Tailscale 位址：%s" % (tailscale_address() or "找不到"))
    read_commands()
    for name, problem in PROBLEMS.items():
        print("%s：%s" % (name, problem))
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
    elif command in ("install", "telegram", "status", "uninstall", "serve"):
        globals()[command]()
    else:
        print(__doc__)


if __name__ == "__main__":
    main()
