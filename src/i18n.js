// Traditional Chinese for everything the Rust side says.
//
// Rust keeps upstream's English on the wire: window labels double as keys (see
// widget-model.js), and leaving those files alone keeps upstream merges clean.
// tests/i18n.test.js reads the Rust sources and fails when a message has no
// entry here, so an upstream update cannot quietly reintroduce English.

const SUBJECTS = {
  "the Claude usage endpoint": "Claude 用量服務",
  "the Codex usage endpoint": "Codex 用量服務",
  "the Grok billing endpoint": "Grok 用量服務",
  "Grok Bot's usage service": "Grok Bot 用量服務",
  "the Antigravity language server": "Antigravity 語言伺服器",
  "Grok Bot Local State": "Grok Bot 的 Local State",
  "Grok Bot's local sign-in record": "Grok Bot 的本機登入紀錄",
  "Grok Bot access token": "Grok Bot 存取權杖",
  "Grok Bot machine id": "Grok Bot 裝置識別碼",
};

// `{0}`, `{1}` … are the runtime values. Captured values are translated too, so
// a message wrapped inside another one still reads in one language.
const MESSAGES = {
  // Shared
  "{0} Repeated rate limits can also occur with an invalid CLI login. Open a terminal, run claude and check /status; if sign-in has expired, run /login. Claude Desktop may still appear signed in.":
    "{0}若一再被限制，也可能是 CLI 登入失效：請開啟終端機執行 claude，用 /status 檢查；若登入已過期，請執行 /login。此時 Claude Desktop 可能仍顯示已登入。",
  "{0} is rate limiting these checks — the deck will slow down.":
    "{0}正在限制查詢頻率，面板會自動放慢。",
  "{0} returned {1}": "{0}回傳 {1}",
  "request to {0} failed: {1}": "連線到{0}失敗：{1}",
  "request to the usage endpoint failed: {0}": "連線到用量服務失敗：{0}",
  "request to the billing endpoint failed: {0}": "連線到用量服務失敗：{0}",
  "could not parse the usage response: {0}": "無法解析用量回應：{0}",
  "could not parse the billing response: {0}": "無法解析用量回應：{0}",
  "could not build HTTP client: {0}": "無法建立網路連線元件：{0}",
  "could not locate the home directory": "找不到使用者資料夾",
  "could not locate the local application data directory": "找不到本機應用程式資料夾",
  "unexpected value at line {0} column {1}": "第 {0} 行第 {1} 欄的內容不符預期",
  "file ends too early at line {0} column {1}": "檔案在第 {0} 行第 {1} 欄中斷",
  "invalid JSON at line {0} column {1}": "第 {0} 行第 {1} 欄不是有效的 JSON",
  "unexpected shape in auth.json: {0}": "auth.json 的格式不符預期：{0}",
  "unexpected shape in .credentials.json: {0}": ".credentials.json 的格式不符預期：{0}",
  "The deck could not run its {0} check: {1}": "面板無法執行 {0} 的檢查：{1}",

  // Claude
  "Claude Code CLI sign-in needs attention. Open a terminal, run claude, then /login to sign in again. Claude Desktop sign-in does not confirm the CLI login.":
    "Claude Code CLI 需要重新登入。請開啟終端機執行 claude，再輸入 /login。Claude Desktop 已登入不代表 CLI 也已登入。",
  "cannot read {0} — is Claude Code installed and signed in? ({1})":
    "無法讀取 {0}，請確認 Claude Code 已安裝並登入。（{1}）",
  "Claude Code credentials changed while being read — retrying on the next check":
    "讀取時 Claude Code 的登入資料剛好更新，下次檢查會重試",
  "Open Claude Code and sign in again.": "請開啟 Claude Code 重新登入。",
  "Install the Browser Bridge and open claude.ai, or sign in to Claude Code, to add Claude.":
    "安裝 Browser Bridge 並開啟 claude.ai，或登入 Claude Code，即可加入 Claude。",
  "Open claude.ai in a browser so the Browser Bridge can update this card.":
    "請在瀏覽器開啟 claude.ai，讓 Browser Bridge 更新這張卡片。",
  "Claude browser extension": "Claude 瀏覽器擴充功能",
  "No recent Claude browser push is available.": "最近沒有收到瀏覽器傳來的 Claude 資料。",
  "Claude Code's local sign-in is missing.": "找不到 Claude Code 的本機登入資料。",
  "waiting for the next scheduled Claude check": "等待下次排定的 Claude 檢查",
  "last successful Claude check": "上次成功的 Claude 檢查",
  "Signed in, but this plan reports no usage limits.": "已登入，但此方案沒有回報用量上限。",

  // Codex
  "Open the Codex app and sign in to add Codex.": "開啟 Codex App 並登入，即可加入 Codex。",
  "cannot read {0} — is the Codex app installed and signed in? ({1})":
    "無法讀取 {0}，請確認 Codex App 已安裝並登入。（{1}）",
  "token rejected — open the Codex app once so it can refresh":
    "登入憑證被拒，請開啟一次 Codex App 讓它更新",
  "Signed in, but this plan reports no usage window.": "已登入，但此方案沒有回報用量週期。",
  "local Codex session log": "本機 Codex 工作階段紀錄",

  // Antigravity
  "the Antigravity language server has no quota summary": "Antigravity 語言伺服器沒有提供額度摘要",
  "could not parse the Antigravity quota summary: {0}": "無法解析 Antigravity 額度摘要：{0}",
  "Signed in to Antigravity, but this account reports no model quota.":
    "已登入 Antigravity，但此帳號沒有回報模型額度。",
  "last Antigravity check": "上次的 Antigravity 檢查",
  "the Antigravity IDE did not answer in time": "Antigravity IDE 沒有及時回應",
  "Antigravity IDE is not running.": "Antigravity IDE 未執行。",
  "Open Antigravity IDE to refresh its quota.": "請開啟 Antigravity IDE 以更新額度。",
  "Install the Antigravity CLI (agy) and sign in once, or open Antigravity IDE, to add Antigravity.":
    "安裝 Antigravity CLI（agy）並登入一次，或開啟 Antigravity IDE，即可加入 Antigravity。",
  "Open a terminal, run agy login and sign in to read the Antigravity quota.":
    "請開啟終端機執行 agy login 並登入，才能讀取 Antigravity 額度。",
  "The Antigravity CLI did not answer in time.": "Antigravity CLI 沒有及時回應。",
  "The Antigravity CLI usage command failed or timed out.": "Antigravity CLI 用量指令執行失敗或逾時。",
  "cannot inspect the Antigravity language server; if the IDE runs as administrator, start it normally":
    "無法檢查 Antigravity 語言伺服器；若 IDE 是以系統管理員身分執行，請改用一般方式啟動",
  "This version of AI Quota Deck needs a newer Antigravity IDE to read its quota summary.":
    "需要較新版的 Antigravity IDE，面板才能讀取額度摘要。",
  "the Antigravity language server is not listening on any port":
    "Antigravity 語言伺服器沒有開啟任何連接埠",

  // Muse
  "Install Muse Code and sign in once to add Muse.": "安裝 Muse Code 並登入一次，即可加入 Muse。",
  "Update Muse Code to 1.4.13 or later to read its quota.":
    "請將 Muse Code 更新到 1.4.13 以上版本，才能讀取額度。",
  "Open a terminal, run muse and sign in to Muse Code.":
    "請開啟終端機執行 muse，並登入 Muse Code。",
  "Muse Code has no active usage window.": "Muse Code 目前沒有進行中的用量週期。",
  "Muse Code has no active usage window. Use it once to see its quota.":
    "Muse Code 目前沒有進行中的用量週期，使用一次後就會顯示額度。",
  "Signed in to Muse Code, but this account reports no subscription allowance.":
    "已登入 Muse Code，但此帳號沒有回報訂閱額度。",
  "Muse Code returned an unrecognized usage response.": "Muse Code 回傳了無法辨識的用量資料。",
  "The Muse Code usage command failed or timed out.": "Muse Code 用量指令執行失敗或逾時。",
  "Muse Code returned an earlier reading.": "Muse Code 回傳的是較早的數字。",
  "last Muse Code check": "上次的 Muse Code 檢查",

  // Gemini
  "Install the optional Browser Bridge to add Gemini.": "安裝選用的 Browser Bridge，即可加入 Gemini。",
  "Gemini browser extension": "Gemini 瀏覽器擴充功能",
  "No recent Gemini browser push is available.": "最近沒有收到瀏覽器傳來的 Gemini 資料。",
  "Open Gemini in a browser once so its extension can update this card.":
    "請在瀏覽器開啟一次 Gemini，讓擴充功能更新這張卡片。",

  // Grok
  "Install the optional Browser Bridge or sign in with Grok Build to add Grok.":
    "安裝選用的 Browser Bridge，或登入 Grok Build，即可加入 Grok。",
  "Open Grok in a browser so the optional Browser Bridge can update this card.":
    "請在瀏覽器開啟 Grok，讓 Browser Bridge 更新這張卡片。",
  "cannot read {0} — is Grok Build installed and signed in? ({1})":
    "無法讀取 {0}，請確認 Grok Build 已安裝並登入。（{1}）",
  "No subscription quota on this account. Free Grok is metered by daily queries, which this endpoint does not report.":
    "此帳號沒有訂閱額度。免費版 Grok 以每日查詢次數計算，此服務不會回報。",
  "auth.json held no credentials": "auth.json 內沒有登入資料",
  "Grok browser extension": "Grok 瀏覽器擴充功能",
  "Open Grok Build once so it can refresh its sign-in, then refresh this card.":
    "請開啟一次 Grok Build 讓它更新登入，再重新整理這張卡片。",

  // Grok Bot
  "Install Grok Bot and sign in once.": "請安裝 Grok Bot 並登入一次。",
  "Open Grok Bot and sign in again so it can renew its access token.":
    "請開啟 Grok Bot 重新登入，讓它更新存取權杖。",
  "Grok Bot's local sign-in record is missing.": "找不到 Grok Bot 的本機登入紀錄。",
  "Grok Bot's local sign-in record is incomplete": "Grok Bot 的本機登入紀錄不完整",
  "Grok Bot's access token has expired.": "Grok Bot 的存取權杖已過期。",
  "Grok Bot rejected its saved access token.": "Grok Bot 拒絕了已儲存的存取權杖。",
  "could not read Grok Bot's sign-in record: {0}": "無法讀取 Grok Bot 的登入紀錄：{0}",
  "could not create the Grok Bot client: {0}": "無法建立 Grok Bot 連線：{0}",
  "Grok Bot usage request failed: {0}": "Grok Bot 用量查詢失敗：{0}",
  "could not read Grok Bot's usage response: {0}": "無法讀取 Grok Bot 的用量回應：{0}",
  "could not parse Grok Bot's usage response: {0}": "無法解析 Grok Bot 的用量回應：{0}",
  "last Grok Bot check": "上次的 Grok Bot 檢查",
  "Grok Bot uses a pooled enterprise allowance that does not report an individual percentage.":
    "Grok Bot 使用企業共用額度，不會回報個人百分比。",
  "Signed in to Grok Bot, but this account reports no included usage limit.":
    "已登入 Grok Bot，但此帳號沒有回報內含用量上限。",
  "Grok Bot did not report an individual weekly usage percentage.":
    "Grok Bot 沒有回報個人每週用量百分比。",
};

const LABELS = {
  "Session (5h)": "5 小時",
  Session: "5 小時",
  Daily: "每日",
  Weekly: "每週",
  Monthly: "每月",
  Usage: "用量",
};

const PLANS = { Free: "免費版" };

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const PATTERNS = Object.entries(MESSAGES)
  .filter(([source]) => source.includes("{0}"))
  .map(([source, target]) => [
    new RegExp(`^${source.split(/\{\d\}/).map(escape).join("(.+?)")}$`, "s"),
    target,
  ]);

/** Unknown text comes back unchanged: English is better than nothing. */
export function translateMessage(text) {
  if (!text) return text;
  if (Object.hasOwn(MESSAGES, text)) return MESSAGES[text];
  if (Object.hasOwn(SUBJECTS, text)) return SUBJECTS[text];
  for (const [pattern, target] of PATTERNS) {
    const match = pattern.exec(text);
    if (match) {
      return target.replace(/\{(\d)\}/g, (_, index) => translateMessage(match[Number(index) + 1]));
    }
  }
  return text;
}

/** "Weekly · Opus" → "每週 · Opus"; model names pass through. */
export function translateLabel(label) {
  return label
    .split(" · ")
    .map((part) => {
      if (Object.hasOwn(LABELS, part)) return LABELS[part];
      return part
        .replace(/^(\d+)-day$/, "$1 天")
        .replace(/^(\d+)-hour$/, "$1 小時")
        .replace(/^(\d+)-minute$/, "$1 分鐘")
        .replace(/^(\d+) \/ (\d+) left$/, "剩 $1 / $2");
    })
    .join(" · ");
}

export function translatePlan(plan) {
  if (Object.hasOwn(PLANS, plan)) return PLANS[plan];
  return plan.replace(/^Account (\d+)$/, "帳號 $1");
}

export function duration(seconds) {
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  if (days) return `${days} 天 ${hours} 小時`;
  if (hours) return `${hours} 小時 ${minutes} 分`;
  if (minutes) return `${minutes} 分鐘`;
  return `${Math.max(0, seconds)} 秒`;
}
