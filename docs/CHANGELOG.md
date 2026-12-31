# 📜 Changelog – AI 額度面板

Entries up to v0.3.6 are upstream AI Quota Deck by Joshua Wang; later ones belong to this fork.

---

## Mac 額度中心網頁 - 2026-12-31

- 網頁可以切換「精簡」與「完整」。精簡版跟 Windows 橫條一樣一行兩家。Windows 程式沒有變動。

---

## v0.7.1 - 2026-12-31

- 修正：兩行橫條靠近螢幕下緣時會被工作列遮住，現在會蓋在工作列上面，位置不變。

---

## v0.7.0 - 2026-12-30

- 橫條改成兩行、一行兩家，寬度約少三分之一。釘選在工作列上時維持一行。
- 通知（需要 Mac 額度中心）：剩 20%、用完、用完後重置、每週額度一天內要重置卻還剩 40% 以上、超過 30 分鐘沒有新資料。由 Mac 統一判斷，送到 Telegram 與 Windows 通知，橫條也會閃爍。
- 快要浪費掉的每週額度以藍色底線標示。

---

## v0.6.0 - 2026-12-29

- 新增 Mac 額度中心（`mac-hub/`）：由常開的 Mac 統一讀取 Claude、Codex、Antigravity、Gemini，各台面板透過 Tailscale 讀取。在「AI 來源與顯示」填入 Mac 的位址即可啟用。
- 新增手機頁面：手機連上 Tailscale 後，用瀏覽器就能看所有額度。
- Gemini 超過 10 分鐘沒有新資料才標示為「快取」（原本 5 分鐘）。
- 修正：電腦上有 Claude Code 的設定檔但沒有登入時，Claude 卡片不再顯示「格式不符預期」，改為正確提示。

---

## v0.5.4 - 2026-12-29

- 橫條的 Muse 與 Grok Bot 也改用標誌，不再顯示英文縮寫。

---

## v0.5.3 - 2026-12-29

- 5 小時的重置時間改放在百分比下方。
- 小工具與橫條的 Antigravity 改為顯示 Gemini 的 5 小時（含重置時間）與每週額度；滑鼠移上去會顯示 Claude+GPT 的額度。

---

## v0.5.2 - 2026-12-29

- 修正：小工具或橫條內容變寬時會自動往左靠，右邊的按鈕不再超出螢幕。

---

## v0.5.1 - 2026-12-29

- 小工具與橫條：Claude 或 Gemini 太久沒收到瀏覽器資料時，名稱會變成橘色並閃爍，點一下就用 Chrome 開啟該網頁（沒有 Chrome 時用預設瀏覽器），收到資料後自動恢復。
- 小工具與橫條：5 小時額度旁顯示重置時間；用得比進度快時，百分比改為橘黃色。
- 橫條的英文縮寫改為各服務的標誌。
- 一鍵更新：GitHub 有新版時，主面板左下角與小工具會出現更新按鈕，按一下就自動下載、核對、安裝並重新啟動。
- 支援 Antigravity 桌面版：沒有執行 IDE 時，改用官方指令 `agy usage --json` 讀取額度。
- 修正：用過 Browser Bridge 後，若 Claude Code CLI 沒有登入，分頁關閉時會顯示最後一次的數字，不再要求登入 CLI。

---

## v0.5.0 - 2026-12-29

- Claude 可以不登入 Claude Code CLI：Browser Bridge 會從已登入的 claude.ai 分頁讀取額度。有近期的網頁資料時不會查詢 Claude Code。
- 更新後需要到 `chrome://extensions` 重新載入一次 Browser Bridge，它會多出讀取 `claude.ai` 的權限。
- 安全性：登入檔格式異常時，錯誤訊息只顯示行號與欄位，不再可能帶出 token。
- 安全性：只從絕對路徑尋找 Claude Code，並固定在使用者資料夾執行，不會執行到目前資料夾裡的同名檔案。
- 安全性：瀏覽器通訊只接受隨附的 Browser Bridge，不再接受原作者的兩個商店版擴充功能。
- 安全性：加上內容安全政策（CSP），並把視窗權限縮到實際需要的範圍。
- 解除安裝時會移除瀏覽器連線設定；勾選「刪除應用程式數據」時，也會刪除額度快取與設定。

---

## v0.4.0 - 2026-12-29

- 介面、系統匣選單、錯誤訊息與安裝程式改為繁體中文。
- 新增 Muse：透過官方 Muse Code CLI 的 `muse usage --json` 顯示 5 小時與每週額度。
- 改名為「AI 額度面板」，並使用獨立的 App 識別碼、執行檔名稱、資料夾、開機啟動項目、瀏覽器通訊主機與擴充功能 ID，可與原版同時安裝。原版的設定不會自動帶入。
- 安裝檔只產生 NSIS（`-setup.exe`），不再產生 MSI。
- 新增 GitHub Actions：推送後自動測試並編譯安裝檔，推送版本標籤則自動發行。

---

## v0.3.6 - 2026-09-17

- Fixed v0.3.5's local expiry check blocking usage requests indefinitely and showing an unwarranted CLI re-login prompt. CLI `expiresAt` metadata no longer determines authentication validity; actual authentication failures still ask for sign-in.
- Added regressions for zero/past/missing expiry metadata and a zero-usage session without a reset deadline. Existing rate-limit cooldowns remain intact.

---

## v0.3.5 - 2026-09-16

- Detect expired/zero-expiry or empty Claude Code CLI credentials locally, even during HTTP cooldowns, and show an actionable terminal → `claude` → `/login` instruction. Claude Desktop sign-in is not proof of CLI authentication.
- Authentication failures now request sign-in instead of hiding behind cached usage. Repeated 429 responses suggest checking CLI login without claiming every rate limit means expired authentication.
- Changed CLI credentials release the frontend's old retry schedule; the backend remains responsible for HTTP rate limits. No credentials are modified by the new local check.

---

## v0.3.4 - 2026-09-16

- Added bounded Claude usage diagnostics for actual HTTP responses and rate-limit backoff decisions, including parsed Retry-After values and allowlisted error types. Successful HTTP responses are recorded too; raw bodies, tokens, account data, and arbitrary headers are never saved.
- Diagnostics retain the latest 64 events in `provider-cache/claude-diagnostics.json`. Polling and cooldown behavior are unchanged.

---

## v0.3.3 - 2026-09-07

- Added a persisted **Used / Remaining** quota display preference. Dashboard, Widget, and Strip now switch together, with Remaining calculated as `100% − used` to match ChatGPT Desktop's presentation.
- Kept provider data, pace detection, and warning colors based on consumed quota so changing the display direction cannot invert urgency or alter cached readings.
- Renamed the polished source picker to **AI sources & display** and added an accessible segmented choice without adding another permanent toolbar control.
- Version bumped to 0.3.3 across the app, installer, dashboard footer, and Browser Bridge.

---

## v0.3.2 - 2026-08-29

- Fixed paid Grok accounts being shown as Free when an anonymous browser snapshot coexisted with an expired or unreachable Grok Build credential.
- Made Claude's quota snapshot and persisted rate-limit circuit breaker atomic. Signing out now keeps a recent cached quota visible, then asks for sign-in after that snapshot expires instead of silently hiding Claude.
- Dashboard and companion views now update each provider as soon as it finishes. A slow Claude credential recovery no longer holds back the other cards, and failed checks no longer reset the misleading global “Last updated” age.
- Browser Bridge no longer reloads frozen Gemini or Grok tabs, protecting unsent drafts. Gemini retries immediately when the page supplies a replacement token, and both browser providers still forward live quota when Chrome storage is unavailable.
- Widget and Strip now fall back to Grok's actual Free, Daily, or Monthly windows when no weekly window exists, and use provider-supplied severity consistently with Dashboard.
- Hardened Grok Bot protobuf compatibility when advisory boolean fields are absent while a valid usage percentage is present.
- Moved Codex session-log fallback scanning off the async runtime and memoized it for five minutes. Missing future `rate_limit` objects now become a clean unavailable state rather than a parse error.
- Browser Bridge upgrades stage a complete directory before swapping it into place, Widget drag activity extends past 30 seconds, Antigravity plan labels are scoped to the current IDE session, and NSIS update mode preserves current shortcuts.
- Version bumped to 0.3.2 across the app, installer, dashboard footer, and Browser Bridge.

---

## v0.3.1 - 2026-08-28

- Added Grok Bot as a sixth, independent provider. It displays the weekly allowance reported by the signed-in Grok Bot desktop app, separately from Grok/SuperGrok usage.
- Grok Bot credentials stay under the app's ownership: AI Quota Deck unlocks only the Chromium-encrypted, short-lived access token through Windows DPAPI and never deserializes, decrypts, or uses the refresh token. Expired credentials ask the user to reopen Grok Bot.
- Added a quota-only Grok Bot snapshot for short outages. Cached values are discarded after 24 hours or as soon as their reset passes.
- Added Grok Bot to Dashboard, Widget, Strip (`GB`), and the AI sources picker, with independent polling and error handling.
- Version bumped to 0.3.1 across the app, installer, dashboard footer, and Browser Bridge.

---

## v0.3.0 - 2026-08-27

- Added Google Antigravity as a fifth provider. The deck reads the IDE's local language server (the same source the IDE's own quota panel uses) and shows the weekly and five-hour limits for the Gemini pool and the Claude + GPT pool. Antigravity IDE must be running; while it is closed the last snapshot stays visible as cached for up to 24 hours, after which the card asks you to open the IDE. Nothing is sent to Google and no Google sign-in is read or refreshed.
- Added a polished **AI sources** picker near the top of the dashboard. Color-coded provider identities, connection hints, and accessible switches make it easy to choose what appears in Dashboard, Widget, and Strip. Hidden providers are not polled at all and reappear with their previous data the moment they are re-enabled. Downgrading to an older version discards the hidden list.
- Widget and Strip now show Antigravity's two weekly limits (abbreviated `AG` in Strip) and resize when providers are hidden.
- Preference writes (`widget.json`) are now atomic, so an interrupted write can no longer reset saved positions and view modes.
- Version bumped to 0.3.0 across the app, installer, dashboard footer, and Browser Bridge.

---

## v0.2.3 - 2026-08-16

- Fixed a persistent Claude 429 loop: the deck was cutting Anthropic's observed `Retry-After` from 1,073 seconds to its 15-minute fallback ceiling, then retrying early. Server deadlines are now preserved with a five-second edge buffer; no-header failures back off for 6, 12, 24, 48, then 60 minutes.
- Migrated old 15-minute-capped cooldown files once by keeping a still-future deadline and dropping the inflated failure count. The request gate now lives in its own module and no longer reconstructs a quiet window from fields those builds never wrote.
- Moved Claude single-flight and the six-minute request floor into the Rust backend, persisted the last real attempt, and invalidated an old token's gate when Claude Code rotates its credentials. The dashboard uses `retry_after_seconds` as given.
- Updated the request identity to the current Claude Code CLI headers and User-Agent.
- Increased the post-wake Claude grace period from one to two minutes so Windows networking and Claude clients can settle before the first request.
- Synchronized every visible and package version, including the dashboard footer and Browser Bridge, at v0.2.3.
- Added an optional Taskbar overlay for Strip: it follows the nearest Windows taskbar, stays above ordinary and maximized apps without taking focus, supports secondary taskbars, and yields to auto-hide and true full-screen apps without reserving desktop work area. Overlay alignment does not overwrite the user's saved coordinates; the tray still toggles the saved view rather than HWND visibility.
- Shortened Strip provider titles to CL, CO, GE, and GR so the bar uses less width. Widget and dashboard still use the full names.

---


## v0.2.2 - 2026-08-14

- Added a 10-second timeout to the Codex and Grok network requests. A single stalled provider request could previously freeze the whole refresh cycle indefinitely.
- Hardened the Grok browser parser: a paid-usage response whose fields no longer decode is discarded instead of overwriting a real snapshot with a fabricated 0%. A genuine 0% (fresh account, new period) still lands.
- Made browser-cache writes atomic (write-aside and rename), so concurrent extension pushes and dashboard reads can no longer observe a half-written file — which could also bypass the free-tier/paid-snapshot protection.
- Fixed Grok Build credential selection: a still-usable sign-in is no longer outranked by an expired entry that happens to carry a timestamp.
- Moved Claude's first CLI version scan off the async runtime, and stopped killing a still-running `claude update` mid-replace; a failed automatic token refresh now waits an hour before the updater may run again.
- The dashboard now honors the 429 cooldown reported by the backend directly instead of keeping a duplicate backoff table.

---

## v0.2.1 - 2026-08-11

- Added automatic Claude OAuth recovery: after a rejected access token, the deck runs the official `claude update` command in the background, rereads Claude Code's credential file, and retries once.
- Fixed Widget/Strip positions being overwritten or visually reset by Windows-generated moves, sleep/display wake-up, mixed-DPI monitor checks, or content-driven resizing.
- Reasserted the saved companion position and always-on-top state while monitors settle after wake.
- Removed Strip's accidental double-click mode switch; its dashboard button remains the explicit way to leave Strip view.

---

## v0.2.0 - 2026-08-10

- Replaced Mini mode with three focused views: Dashboard, an always-on-top Widget, and a compact movable Strip.
- Added compact color-coded quota values, separately remembered Widget/Strip positions, Widget movement lock/unlock, and tray controls for both companion views.
- Kept the dashboard as the only provider poller; Widget and Strip receive quota snapshots without adding provider requests.
- Made Claude wake recovery more conservative: checks wait one minute after resume, use a six-minute active polling floor, recover from expired cooldowns through a native background tick, and show cached failure reasons with retry countdowns.

---

## v0.1.2 - 2026-08-10

- Fixed premature and duplicate desktop shortcuts. The installer now creates one **AI Quota Deck** shortcut only when the finish-page option is selected.
- Standardized the installer, install directory, Start menu, and uninstall entry on the **AI Quota Deck** product name.

---

## v0.1.1 - 2026-08-09

- Added installer handling intended to restore a missing **AI Quota Deck** desktop shortcut during reinstalls and updates.

---

## v0.1.0 - 2026-08-09

- Initial Windows release with Claude, Codex, Gemini, and Grok quota cards.
- Added full and Mini modes, light/dark themes, pace indicators, plan badges, reset times, and cached-data status.
- Added Windows tray controls, optional background launch at startup, single-instance handling, and visible launches from shortcuts or the installer.
- Added local Claude Code and Codex Desktop sign-in discovery without token refresh.
- Added Claude idle/lock suspension, persisted rate-limit cooldowns, and cached quota fallback.
- Added browser-first Gemini and Grok collection through the bundled Browser Bridge, including wake/unlock recovery.
- Added Grok Build fallback and protection against anonymous browser data replacing a valid paid snapshot.
- Added guided Browser Bridge setup for Chrome, Comet, Edge, and Brave, with registration support for Vivaldi, Opera, and Chromium.
- Prevented the Browser Bridge's Gemini token relay from colliding with Gemini Usage Monitor in the page's MAIN world.
- Added an NSIS installer and the user-facing **AI Quota Deck** shortcut name.
- Added provider, polling, Native Messaging, and Browser Bridge parser tests.

---
