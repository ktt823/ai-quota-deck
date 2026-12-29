# AI 額度中心（Mac）

由一台常開的 Mac 統一讀取四個服務的額度。Windows 面板與手機都透過 Tailscale 向它拿數字，不管在哪台電腦使用，看到的都一樣。

- **Claude、Gemini**：由 Mac 的 Chrome 分頁讀取。
- **Codex、Antigravity**：由 Mac 上的官方指令（`codex`、`agy`）每 5 分鐘讀取一次。

額度跟著帳號走，所以 Mac 要登入跟其他電腦相同的帳號。Mac 超過 15 分鐘沒有某個服務的新資料時，Windows 面板會改用自己讀到的。

## 安裝

Mac、Windows、手機都要先安裝 [Tailscale](https://tailscale.com/download) 並登入同一個帳號。然後在 Mac 的「終端機」執行：

```sh
curl -fsSL https://github.com/ktt823/ai-quota-deck/archive/refs/heads/main.tar.gz | tar xz -C /tmp
python3 /tmp/ai-quota-deck-main/mac-hub/quota_hub.py install
```

Mac 若詢問要不要安裝「命令列開發者工具」，請同意，裝完再執行一次。之後照畫面上的步驟設定 Chrome。更新時重新執行同樣兩行即可。

- **Codex**：在 Mac 安裝 Codex App 並登入一次。
- **Antigravity**：在 Mac 終端機執行 `curl -fsSL https://antigravity.google/cli/install.sh | bash`，重開終端機後執行 `agy login`。
- **Windows**（v0.6.0 以上）：「AI 來源與顯示」→「Mac 額度中心」填入畫面顯示的位址，按「儲存」。
- **手機**：用瀏覽器開啟畫面顯示的網址，再加入主畫面。Android 也可以安裝有主畫面小工具的 [App](../android/README.md)。

## 需要保持的狀態

Mac 不能睡眠；Chrome 要開著，並留著已登入的 claude.ai 與 Gemini 分頁。建議把 Chrome 設為「登入時打開」，並在 Chrome 設定選「從上次中斷的地方繼續」。

查看狀態：`python3 ~/ai-quota-hub/quota_hub.py status`　移除：把 `status` 換成 `uninstall`

## 隱私

只存放與傳送額度百分比、方案名稱與重置時間，登入資料留在 Mac 的 Chrome 與官方工具裡。服務只回應這台 Mac 與同一個 Tailscale 網路的裝置，其他來源（包含家裡的區域網路）一律拒絕。
