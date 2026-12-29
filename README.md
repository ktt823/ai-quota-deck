# 📊 AI 額度面板

> A personal fork of [JoshuaWang2211/ai-quota-deck](https://github.com/JoshuaWang2211/ai-quota-deck) (AI Quota Deck) by Joshua Wang, MIT licensed.
> It adds a Traditional Chinese interface and Muse Code, and uses its own name and identifiers so both apps can be installed together.

A Windows tray dashboard for Claude Code, Codex, Antigravity, Muse Code, Gemini, Grok, and Grok Bot usage limits.

📘 [繁體中文](./README.zh-TW.md)

---

## Screenshots

### Dashboard
<p align="center">
  <img src="./assets/screenshot.png" alt="AI 額度面板 full dashboard in dark mode" width="500">
</p>

### Widget
<p align="center">
  <img src="./assets/screenshot2.png" alt="AI 額度面板 widget view" width="320">
</p>

### Strip
<p align="center">
  <img src="./assets/screenshot3.png" alt="AI 額度面板 strip view" width="500">
</p>

<p align="center"><sub>Figures shown are sample data.</sub></p>

The dashboard includes reset times, pace indicators, plan badges, and cached-data status. Widget and Strip views keep the essential color-coded percentages in sight. Choose whether every view shows allowance used or allowance remaining.

---

## What it shows

| Provider | Usage windows | Setup |
|---|---|---|
| **Claude** | 5-hour, weekly, and model-specific limits when available | Open claude.ai (needs the [Browser Bridge](#advanced-claude-web-gemini-and-grok)), or sign in to Claude Code |
| **Codex** | Monthly (Free) or weekly (Plus), depending on the account | Sign in to Codex Desktop |
| **Antigravity** | Weekly and 5-hour limits for the Gemini pool and the Claude + GPT pool | Install the Antigravity CLI (`agy`) and sign in, or keep Antigravity IDE open |
| **Muse** | 5-hour and weekly (Muse Code subscription only) | Install Muse Code 1.4.13+ and sign in |
| **Gemini** | 5-hour and weekly | [Advanced Browser Bridge setup](#advanced-claude-web-gemini-and-grok) |
| **Grok** | Weekly and product breakdown; free query limits when applicable | Browser Bridge, or Grok Build fallback |
| **Grok Bot** | Independent weekly allowance | Sign in to the Grok Bot desktop app |

Providers that are not configured stay hidden. Each provider refreshes independently, so one failure does not block the others.

Other features:

- Dashboard, Widget, and Strip views
- Choose which providers appear; hidden providers are not polled at all
- Show quota percentages as either used or remaining allowance across every view
- Always-on-top widget with a remembered, lockable position
- Compact horizontal strip that can float anywhere or pin above the Windows taskbar without reserving work area
- Light, dark, and system themes
- Windows tray controls and optional launch at startup
- Cached readings when a provider or browser is temporarily unavailable
- Claude Code polling pauses while Windows is idle or locked, recovers expired OAuth sessions through the official CLI, and backs off safely after rate limits
In Strip view, click the pin-shaped taskbar button, then drag the Strip to any free part of the taskbar. It yields while the taskbar is auto-hidden or another app is full-screen.


---

## Installation

**Requires Windows 10 or 11.**

1. Download an installer from [Releases](https://github.com/ktt823/ai-quota-deck/releases), or build one with `npm ci` and `npm run tauri -- build` if none is published yet.
2. Run it, then launch **AI 額度面板**.
3. Close the window to return it to the system tray; left-click the tray icon to reopen it.

**Codex:** sign in to Codex Desktop.

**Claude:** use either source, or both:

- **Without the CLI:** install the [Browser Bridge](#advanced-claude-web-gemini-and-grok) and keep one signed-in [claude.ai](https://claude.ai) tab open.
- **With the CLI:** install Claude Code, run `claude` once in a terminal, and complete sign-in. It does not need to remain open.

A claude.ai reading less than 15 minutes old is used as is, without querying Claude Code; otherwise Claude Code is asked. If the two are signed in to different accounts, the card shows whichever was used.

**Antigravity desktop app:** install the Antigravity CLI and run `agy login` once. The deck runs the official `agy usage --json`; the app does not need to be open.

**Antigravity IDE:** sign in to Antigravity IDE once and keep it open while you want live numbers. The deck reads the IDE's local language server on `127.0.0.1`; while the IDE is closed the last reading stays visible as `cached` for up to 24 hours, then the card asks you to open the IDE.

**Grok Bot:** install the [Grok Bot desktop app](https://docs.x.ai/grok-bot/get-started) and sign in once. Its weekly allowance is separate from Grok/SuperGrok usage. The deck reuses only Grok Bot's short-lived access token and asks you to reopen the app when that token expires.

---

## Widget and Strip

Use the two buttons at the top of the dashboard:

- **Widget** opens a small always-on-top view. Drag its header to place it; the lock button locks or unlocks that position.
- **Strip** arranges the same values in a compact horizontal bar. Drag anywhere outside its buttons to place it freely; it does not reserve or reduce the Windows work area.

Widget and Strip remember separate positions. Open the dashboard or hide either view with its controls or the tray menu. Both reuse the dashboard's readings and make no additional provider requests.

---

## Advanced: Claude web, Gemini and Grok

> This setup is more involved. It requires Chromium Developer mode, a manually loaded unpacked extension, and a signed-in Claude, Gemini or Grok tab.

Claude web, Gemini and Grok usage is read from a browser tab through the bundled **AI 額度面板 Browser Bridge**. Skip this section if you only use Claude Code, Codex, Antigravity, or Grok Bot.

- Claude works with either the bridge or the Claude Code CLI.
- Gemini requires the bridge.
- Grok prefers the bridge but can fall back to a signed-in Grok Build CLI.
- Verified browsers: Chrome, Comet, Edge, and Brave. Vivaldi, Opera, and Chromium are registered but not yet verified.

### Setup

1. Launch AI 額度面板 once and open **AI 來源與顯示** near the top of the dashboard.
2. Copy or open the bridge folder shown by the app:

   ```text
   %LOCALAPPDATA%\ktt823-quota-deck\browser-bridge
   ```

3. Open `chrome://extensions`, enable **Developer mode**, and choose **Load unpacked**.
4. Select the bridge folder.
5. Click the bridge toolbar icon once to grant desktop communication permission.
6. Keep a signed-in [Claude](https://claude.ai), [Gemini](https://gemini.google.com) or [Grok](https://grok.com) tab open.

The card normally appears within about three minutes or when the deck is brought to the front.

### Keep it installed

The bridge and a matching signed-in tab must remain available for fresh readings. Background tabs are fine, but the bridge cannot update while the browser or tab is closed, the account is signed out, or the computer is asleep. The deck keeps the last reading as `cached` and requests a new one after wake or unlock.

Uninstalling the app removes its connection to the browser but not the extension; remove the bridge in `chrome://extensions` yourself. Cached quota and settings are deleted only if you tick the delete-app-data box.

After updating AI 額度面板, launch it once, then press the reload button of the bridge in `chrome://extensions` and refresh the open tabs.

---

## Standalone Browser Extensions

If you only need to check Gemini or Grok usage without running the desktop app, you can use these standalone Chrome extensions:

- **[Gemini Usage Monitor](https://chromewebstore.google.com/detail/cdepnbhodggenlkdeelnocfckdendhad?utm_source=item-share-cb)**
- **[Grok Usage Watch](https://chromewebstore.google.com/detail/bmpboaihdkpkjehbceegdmndkonlpdge?utm_source=item-share-cb)**

---

## Troubleshooting

**Gemini or Grok is missing:** confirm the bridge is enabled, click its toolbar icon once, and open a signed-in provider tab.

**Browser data is stale:** open the matching tab and allow up to three minutes. The browser, bridge, tab, and tray app must all be running.

**Claude is rate limited:** the cached card shows the countdown. The deck honors the full server cooldown across restarts; new Claude Code credentials clear a deadline tied to the old sign-in.

**Claude did not update while idle or locked:** this is intentional. After you return, the app waits about two minutes before checking so it does not race Claude Desktop or Claude Code during wake-up. An existing rate-limit cooldown still takes priority.

**Claude reports a rejected token:** the deck asks the installed Claude Code CLI to refresh it in the background, then retries automatically. If that fails, open Claude Code once.

**Antigravity asks you to open the IDE:** the deck can only read Antigravity while the IDE is running. Start it and allow one refresh cycle.

**Grok Bot asks you to sign in again:** open Grok Bot once. The deck never refreshes the account itself; it will pick up the renewed short-lived access token on the next check.

**Windows reports an unknown publisher:** current releases are not code-signed. Download them only from this project's GitHub Releases page.

---

## Privacy

AI 額度面板 has no telemetry and uploads nothing, except that quota figures go to your own Mac if you set up the optional [quota hub](./mac-hub/README.md). At startup and every six hours it asks GitHub for the latest release; an update is installed only when you press the button.

- It uses sign-ins already stored by the supported desktop or CLI clients.
- It never reads or uses provider refresh tokens. After a Claude `401`, it runs the official `claude update` command in the background and rereads Claude Code's access token; this command may also update Claude Code itself.
- Antigravity is read from the IDE's local language server on `127.0.0.1`, or by running the official `agy usage --json`. The deck never reads, stores, or refreshes a Google sign-in.
- Muse is read only by running the official `muse usage --json`; the deck never opens Muse's credentials.
- Grok Bot's Chromium-encrypted local access token is unlocked with Windows DPAPI only for the live usage request. Its refresh token is never deserialized, decrypted, used, cached, or sent anywhere by the deck.
- The bridge can read only `claude.ai`, `gemini.google.com` and `grok.com`.
- On `claude.ai` it requests only the account's organization list and usage, and reads which organization the page is using. It never reads conversations, and organization IDs, names and email addresses never leave the tab.
- Only quota values, reset times, provider/account slots, and observation times reach the app. Cookies and page tokens stay in the browser.

---

## Limitations

These providers expose usage through undocumented internal endpoints. A provider card may stop working when its response format changes; the other providers continue independently.

If the same browser provider is signed in with multiple accounts, the most recently reported account is shown. Account pinning is not implemented yet.

---

## Project

- [Changelog](./docs/CHANGELOG.md)
- [Architecture notes](./docs/ARCHITECTURE.md)
- [Report an issue](https://github.com/ktt823/ai-quota-deck/issues)
- Upstream: [AI Quota Deck](https://github.com/JoshuaWang2211/ai-quota-deck)
- Original author: [Joshua Wang](https://www.threads.com/@joshuawang2211)

## License

Licensed under the [MIT License](./LICENSE).
