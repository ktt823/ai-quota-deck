# 📊 AI 額度面板

> 這是 [JoshuaWang2211/ai-quota-deck](https://github.com/JoshuaWang2211/ai-quota-deck)（AI Quota Deck）的個人化 fork，原作者為 Joshua Wang，採 MIT 授權。
> 主要差異：介面繁體中文化、新增 Muse Code、使用獨立的名稱與識別碼，可與原版同時安裝。

集中查看 Claude Code、Codex、Antigravity、Muse Code、Gemini、Grok 與 Grok Bot 使用額度的 Windows 系統匣工具。

📘 [English](./README.md)

---

## 畫面預覽

### Dashboard
<p align="center">
  <img src="./assets/screenshot.png" alt="AI 額度面板 深色 Dashboard" width="500">
</p>

### Widget
<p align="center">
  <img src="./assets/screenshot2.png" alt="AI 額度面板 Widget" width="320">
</p>

### Strip
<p align="center">
  <img src="./assets/screenshot3.png" alt="AI 額度面板 Strip" width="500">
</p>

<p align="center"><sub>畫面中的數字為示範資料。</sub></p>

Dashboard 會顯示重置時間、使用速度、方案與快取狀態；Widget 與 Strip 則保留最重要的百分比，並依用量顯示綠、黃、紅色。三種畫面都能自行選擇顯示已使用或剩餘額度。

---

## 顯示內容

| 服務 | 額度週期 | 設定方式 |
|---|---|---|
| **Claude** | 5 小時、每週，以及可用的模型專屬額度 | 開啟 claude.ai（需 [Browser Bridge](#進階claude-網頁版gemini-與-grok)），或登入 Claude Code |
| **Codex** | Free 顯示每月；Plus 顯示每週 | 登入 Codex Desktop |
| **Antigravity** | Gemini 池與 Claude + GPT 池各自的每週與 5 小時額度 | 安裝 Antigravity CLI（`agy`）並登入，或保持 Antigravity IDE 開啟 |
| **Muse** | 5 小時、每週 | 安裝 Muse Code 1.4.13 以上並登入 |
| **Gemini** | 5 小時、每週 | [進階 Browser Bridge 設定](#進階claude-網頁版gemini-與-grok) |
| **Grok** | 每週與各產品細目；免費帳號則顯示查詢額度 | Browser Bridge，或 Grok Build 備援 |
| **Grok Bot** | 獨立計算的每週額度 | 登入 Grok Bot 桌面 App |

未設定的服務會自動隱藏；各家獨立更新，單一服務發生問題不會拖累其他卡片。

其他功能：

- Dashboard、Widget 與 Strip 三種顯示方式
- 可從 Dashboard 上方快速切換要顯示哪些服務；隱藏的服務完全不會被查詢
- 可在所有畫面中選擇以「已使用」或「剩餘」百分比顯示額度
- 可置頂、記住位置並鎖定移動的 Widget
- 可放在螢幕任意位置，或釘在 Windows 工作列上方且不占用工作區的精簡橫向 Strip
- 淺色、深色與跟隨系統主題
- 系統匣操作與選用的開機啟動
- 服務或瀏覽器暫時無法使用時保留快取資料
- Windows 閒置／鎖定時暫停 Claude Code 查詢，並透過官方 CLI 恢復過期 OAuth 連線；遇到 rate limit 時自動退避

在 Strip 中點擊圖釘形狀的工作列按鈕，再將 Strip 拖到工作列的空白處即可。工作列自動隱藏或其他 App 進入全螢幕時，Strip 會暫時讓位。

---

## 安裝方式

**系統需求：Windows 10 或 11。**

1. 到 [Releases](https://github.com/ktt823/ai-quota-deck/releases) 下載安裝檔；若還沒有發行版本，請依[自行編譯](#自行編譯)產生。
2. 執行安裝檔，再啟動 **AI 額度面板**。
3. 關閉視窗會回到系統匣；左鍵點擊系統匣圖示即可重新開啟。

**Codex：** 只需在 Codex Desktop 登入即可。

**Claude：** 兩種方式擇一，也可以同時使用：

- **不用 CLI：** 安裝 [Browser Bridge](#進階claude-網頁版gemini-與-grok)，並在瀏覽器保留一個已登入的 [claude.ai](https://claude.ai) 分頁。
- **用 CLI：** 安裝 Claude Code，在終端機執行一次 `claude` 並完成登入；之後不必讓 CLI 持續執行。

有 15 分鐘內的 claude.ai 資料時，App 直接使用它，不會查詢 Claude Code；否則才改用 Claude Code。兩邊若登入不同帳號，卡片會顯示當時採用的那一個。

**Antigravity 桌面版：** 安裝 Antigravity CLI，執行一次 `agy login`。面板用官方指令 `agy usage --json` 讀取額度，桌面版不必開著。

**Antigravity IDE：** 在 Antigravity IDE 登入一次，想看即時數字時保持 IDE 開啟。App 只讀取 IDE 在 `127.0.0.1` 的本機 language server；IDE 關閉時會保留最後一次結果並標示「快取」，最多 24 小時，之後卡片會提示開啟 IDE。

**Muse：** 安裝 Muse Code CLI 1.4.13 以上，在終端機執行 `muse` 並登入。App 每 6 分鐘執行一次官方的 `muse usage --json`，不會消耗模型額度，也不讀取 Muse 的登入憑證。只支援 Muse Code 訂閱額度；muse.ai 個人助理方案（Power／Maximum）是分開計算的，此指令不會回報。只裝在 WSL 裡的 CLI 偵測不到。

**Grok Bot：** 安裝 [Grok Bot 桌面 App](https://docs.x.ai/grok-bot/get-started) 並登入一次。它的每週額度與 Grok／SuperGrok 分開計算；App 只重用 Grok Bot 的短效 access token，token 過期時會提示重新開啟 Grok Bot。

---

## Widget 與 Strip

主面板上方有兩個按鈕：

- **小工具**（Widget）：開啟置頂小工具。拖曳標題列調整位置；鎖頭按鈕可鎖定或解鎖位置。
- **橫條**（Strip）：把相同資料排成精簡橫條；按鈕以外的區域都能拖曳，而且不會保留或縮小 Windows 工作區。

Widget 與 Strip 會各自記住位置。兩種畫面都可從自身按鈕或系統匣開啟主面板、隱藏，並共用主面板資料，不會增加查詢次數。

---

## 進階：Claude 網頁版、Gemini 與 Grok

> 這段設定比較麻煩，需要開啟 Chromium 開發人員模式、手動載入未封裝擴充功能，並保留已登入的 Claude、Gemini 或 Grok 分頁。

Claude 網頁版、Gemini 與 Grok 透過隨附的 **AI 額度面板 Browser Bridge** 從瀏覽器讀取用量。若只使用 Claude Code、Codex、Antigravity、Muse 或 Grok Bot，可以跳過本節。

- Claude 可用 Bridge 或 Claude Code CLI，只需其中一種。
- Gemini 必須安裝 Bridge。
- Grok 優先使用 Bridge，也可退回讀取已登入的 Grok Build CLI。
- 已驗證 Chrome、Comet、Edge 與 Brave；Vivaldi、Opera、Chromium 已支援註冊，但尚未實測。

### 設定步驟

1. 先啟動一次 AI 額度面板，再開啟 Dashboard 上方的「AI 來源與顯示」。
2. 複製或開啟 App 顯示的 Bridge 資料夾：

   ```text
   %LOCALAPPDATA%\ktt823-quota-deck\browser-bridge
   ```

3. 開啟 `chrome://extensions`，啟用**開發人員模式**，再按**載入未封裝項目**。
4. 選擇 Bridge 資料夾。
5. 點擊一次 Bridge 工具列圖示，授權它與桌面 App 通訊。
6. 保留已登入的 [Claude](https://claude.ai)、[Gemini](https://gemini.google.com) 或 [Grok](https://grok.com) 分頁。

卡片通常會在約三分鐘內出現；重新打開面板時也會主動檢查。

### 必須保留 Bridge

要持續更新，Bridge 與對應的登入分頁都必須保留；背景分頁即可。瀏覽器／分頁關閉、帳號登出或電腦睡眠期間無法產生新資料，面板會保留最後一次結果並標示「快取」，喚醒或解鎖後再補抓。

解除安裝 App 時會移除它與瀏覽器的連線，但不會移除擴充功能；請自行到 `chrome://extensions` 移除 Bridge。勾選「刪除應用程式數據」才會一併刪除額度快取與設定。

更新 AI 額度面板後，請先啟動一次 App，再到 `chrome://extensions` 按 Bridge 的重新載入按鈕，並重新整理已開啟的分頁。

---

## 獨立瀏覽器擴充功能

若您只需要查看 Gemini 或 Grok 的用量，不需要執行桌面 App，可以使用原作者製作的 Chrome 擴充功能：

- **[Gemini Usage Monitor](https://chromewebstore.google.com/detail/cdepnbhodggenlkdeelnocfckdendhad?utm_source=item-share-cb)**
- **[Grok Usage Watch](https://chromewebstore.google.com/detail/bmpboaihdkpkjehbceegdmndkonlpdge?utm_source=item-share-cb)**

---

## 疑難排解

**看不到 Claude 網頁版、Gemini 或 Grok：** 確認 Bridge 已啟用、曾點擊一次工具列圖示，且已開啟登入中的服務分頁。

**瀏覽器資料過期：** 打開對應分頁並等待最多約三分鐘；瀏覽器、Bridge、分頁與系統匣 App 都必須正在執行。

**Claude 顯示 rate limit：** 快取的卡片會顯示倒數。App 會完整遵守伺服器的冷卻時間；重開 App 不會提早重試，而 Claude Code 換新登入憑證後也不會沿用舊憑證的期限。

**Claude 在閒置或鎖定時沒有更新：** 這是刻意的節流。回來操作後會先等待約兩分鐘再查詢，避免與剛恢復的 Claude Desktop 或 Claude Code 搶在同一時間連線；既有的 rate-limit 冷卻仍優先。

**Claude 顯示 token rejected：** App 會在背景請已安裝的 Claude Code CLI 更新 token，然後自動重試。若仍失敗，再手動開啟一次 Claude Code。

**Antigravity 提示開啟 IDE：** App 只能在 Antigravity IDE 執行中讀取額度。開啟 IDE 後等待一個更新週期即可。

**Grok Bot 提示重新登入：** 開啟一次 Grok Bot。AI 額度面板不會自行更新帳號憑證，下一次檢查時會自動讀到 Grok Bot 更新後的短效 access token。

**Windows 顯示未知發行者：** 目前版本尚未加入程式碼簽章，請只從本專案的 GitHub Releases 頁面下載。

---

## 自行編譯

### 用 GitHub Actions（不必安裝 Rust）

- **試用版：** 推送程式後會自動測試並編譯。到 [Actions](https://github.com/ktt823/ai-quota-deck/actions) 點進該次執行，從 Artifacts 下載 `windows-installer`（保留 30 天）。
- **正式版：** 更新各檔案的版本號並推送到 `main`。測試與編譯都通過後，會自動建立該版本的標籤與公開 Release，並附上安裝檔。版本號沒有變更時不會發行。

### 在自己的電腦編譯

需要 Windows、[Rust](https://rustup.rs)（MSVC 工具鏈）、Visual Studio Build Tools 的「使用 C++ 的桌面開發」，以及 Node.js：

```bash
npm ci
```

```bash
npm run tauri -- build
```

安裝檔會產生在 `src-tauri/target/release/bundle/nsis/`。

### 同步原作更新

Rust 端刻意保留英文訊息，由 `src/i18n.js` 集中翻譯，以減少合併衝突。合併原作更新後執行測試；若有新增訊息尚未翻譯，測試會直接列出：

```bash
node --test tests/*.test.js browser-bridge/tests/*.test.js
```

---

## 隱私

AI 額度面板沒有遙測，也不會上傳資料；只有自行設定 [Mac 額度中心](./mac-hub/README.md)後，才會把額度數字傳給你自己的 Mac。啟動時與每 6 小時會向 GitHub 查詢最新版本，只有按下更新按鈕才會安裝。

- 使用支援的桌面 App 或 CLI 已儲存的登入資料。
- 不會讀取或使用各服務的 refresh token。Claude 回傳 `401` 時，只會在背景執行官方 `claude update` 並重讀 access token；此指令也可能同時更新 Claude Code。
- Antigravity 從 IDE 在 `127.0.0.1` 的本機 language server 讀取，或執行官方指令 `agy usage --json`；不會讀取、儲存或更新任何 Google 登入。
- Muse 只透過官方 CLI 的 `muse usage --json` 取得；不會開啟或讀取 Muse 的登入憑證。
- Grok Bot 的短效 access token 只會在本機透過 Windows DPAPI 解開並用於即時額度請求；AI 額度面板不會解析、解密、使用、快取或傳送它的 refresh token。
- Bridge 只能讀取 `claude.ai`、`gemini.google.com` 與 `grok.com`。
- 在 `claude.ai` 只會查詢帳號的組織清單與用量，並讀取頁面目前使用哪個組織；不會讀取對話內容，組織代號、名稱與 Email 也不會傳出分頁。
- 只有額度、重置時間、服務／帳號代號與觀測時間會傳到 App；Cookie 與頁面 token 留在瀏覽器中。

---

## 已知限制

各家用量來自未公開的內部端點；若供應商改變格式，單一卡片可能暫時失效，但不會影響其他服務。

同一瀏覽器服務若同時登入多個帳號，會顯示最後回報的帳號；目前尚未支援固定帳號。

---

## 專案資訊

- [更新紀錄](./docs/CHANGELOG.md)
- [架構說明](./docs/ARCHITECTURE.md)
- [回報問題](https://github.com/ktt823/ai-quota-deck/issues)
- 原作專案：[AI Quota Deck](https://github.com/JoshuaWang2211/ai-quota-deck)
- 原作者：[Joshua Wang](https://www.threads.com/@joshuawang2211)

## 授權

本專案採用 [MIT License](./LICENSE)。
