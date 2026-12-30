"""什麼時候該通知，以及送到 Telegram。只在額度中心裡使用。

每個額度週期、每種狀況只通知一次；換週期後重新計算。
"""
import json
import time
import urllib.error
import urllib.request
from datetime import datetime

LOW = 80  # 已用到這個百分比：剩 20%
OUT = 99.5  # 四捨五入後就是用完
WASTE_LEFT = 40  # 每週額度剩這麼多……
WASTE_HOURS = 24  # ……而且這麼久之內就要重置
STALE = 30 * 60  # 這麼久沒有新資料就算停擺
KEEP = 24 * 3600
NAMES = {"claude": "Claude", "codex": "Codex", "antigravity": "Antigravity", "gemini": "Gemini"}
WEEK = 7 * 24 * 3600


def windows_of(provider, payload):
    """每個服務都轉成同一種格式。讀不懂的項目略過。"""
    found = []

    def add(name, percent, resets_at, seconds, scope=""):
        if isinstance(percent, (int, float)):
            title = name + ("（%s）" % scope if scope else "")
            found.append(
                {"title": title, "scope": scope, "percent": percent, "resets_at": resets_at, "seconds": seconds}
            )

    if provider == "claude":
        for limit in payload.get("limits") or []:
            model = ((limit.get("scope") or {}).get("model") or {}).get("display_name") or ""
            moment = limit.get("resets_at")
            resets_at = int(datetime.fromisoformat(moment.replace("Z", "+00:00")).timestamp()) if moment else None
            session = limit.get("kind") == "session"
            add("5 小時" if session else "每週", limit.get("percent"), resets_at, 18000 if session else WEEK, model)
    elif provider == "gemini":
        for name, ratio, reset, seconds in (
            ("5 小時", "ratio5h", "resetTime5h", 18000),
            ("每週", "ratio7d", "resetTime7d", WEEK),
        ):
            if isinstance(payload.get(ratio), (int, float)):
                add(name, payload[ratio] * 100, payload.get(reset), seconds)
    else:
        for item in payload.get("windows") or []:
            scope = item["label"].partition(" · ")[2]
            name = {18000: "5 小時", WEEK: "每週"}.get(item.get("window_seconds"), item["label"])
            add(name, item.get("percent"), item.get("resets_at"), item.get("window_seconds"), scope)
    return found


def clock(moment, now):
    local = time.localtime(moment)
    same_day = local[:3] == time.localtime(now)[:3]
    return time.strftime("%H:%M" if same_day else "%m/%d %H:%M", local)


def check(state, readings, now, started):
    """比對上次的狀態，回傳新的通知。`state` 會直接更新。"""
    seen = state.setdefault("windows", {})
    stale = state.setdefault("stale", {})
    new = []

    def alert(kind, provider, text):
        new.append(
            {"id": "%d-%s-%s-%d" % (now, provider, kind, len(new)), "at": now, "kind": kind, "provider": provider, "text": text}
        )

    for provider, reading in readings.items():
        name = NAMES[provider]
        age = now - reading["observed_at"]
        if age > STALE:
            # 剛開機時 Chrome 還沒準備好，先不急著說停擺。
            if not stale.get(provider) and now - started > 15 * 60:
                stale[provider] = True
                alert("stale", provider, "%s 已經 %d 分鐘沒有新資料，請看一下 Mac mini。" % (name, age // 60))
            continue
        stale.pop(provider, None)

        windows = windows_of(provider, reading["payload"])
        for item in windows:
            key = "%s|%s" % (provider, item["title"])
            percent, resets_at = item["percent"], item["resets_at"]
            before = seen.get(key)
            renewed = before is not None and (
                percent < before["percent"] - 5 or bool(before["resets_at"] and now >= before["resets_at"])
            )
            current = before if before and not renewed else {"sent": []}
            current.update(percent=percent, resets_at=resets_at)
            seen[key] = current
            left = max(0, round(100 - percent))
            title = "%s %s" % (name, item["title"])
            until = "，%s 重置" % clock(resets_at, now) if resets_at and resets_at > now else ""

            if renewed and "out" in before["sent"] and percent < LOW:
                # 每週額度也用完的話，5 小時重置了還是不能用。
                blocked = any(o["percent"] >= OUT for o in windows if o["scope"] == item["scope"])
                if not blocked:
                    alert("back", provider, "%s額度重置了，可以再用了（剩 %d%%）。" % (title, left))
            if percent >= OUT:
                if "out" not in current["sent"]:
                    current["sent"] += ["out", "low"]
                    alert("out", provider, "%s額度用完了%s。" % (title, until))
            elif percent >= LOW and "low" not in current["sent"]:
                current["sent"].append("low")
                alert("low", provider, "%s只剩 %d%%%s。" % (title, left, until))
            if (
                item["seconds"] == WEEK
                and resets_at
                and 0 < resets_at - now <= WASTE_HOURS * 3600
                and left >= WASTE_LEFT
                and "waste" not in current["sent"]
            ):
                current["sent"].append("waste")
                alert("waste", provider, "%s還剩 %d%% 沒用%s，不用就浪費了。" % (title, left, until))

    recent = [item for item in state.get("alerts", []) if now - item["at"] < KEEP]
    state["alerts"] = recent + new
    return new


# ── Telegram ────────────────────────────────────────────────────────────────

ICONS = {"low": "🟠", "out": "🔴", "back": "🟢", "waste": "🔵", "stale": "⚠️"}


class TelegramError(Exception):
    """訊息裡絕不包含網址，因為網址帶有機器人的金鑰。"""


def telegram(token, method, **values):
    request = urllib.request.Request(
        "https://api.telegram.org/bot%s/%s" % (token, method),
        json.dumps(values).encode(),
        {"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=15) as reply:
            return json.load(reply)["result"]
    except urllib.error.HTTPError as error:
        raise TelegramError("Telegram 拒絕了（%d）" % error.code) from None
    except (OSError, ValueError, KeyError):
        raise TelegramError("連不到 Telegram") from None


def send(settings, items, now):
    """深夜照送但不出聲。"""
    quiet = not 8 <= time.localtime(now).tm_hour < 23
    text = "\n".join("%s %s" % (ICONS[item["kind"]], item["text"]) for item in items)
    telegram(settings["token"], "sendMessage", chat_id=settings["chat"], text=text, disable_notification=quiet)
