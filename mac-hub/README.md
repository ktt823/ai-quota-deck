# AI 額度中心（Mac）

讓一台常開的 Mac 代替其他電腦開 claude.ai 與 Gemini。Windows 面板與手機都透過 Tailscale 向它拿數字。

- **Claude、Gemini**：由 Mac 的 Chrome 分頁讀取，Windows 不用開網頁。
- **Codex、Antigravity**：由 Windows 面板讀到後分享過來，給手機頁面看；Windows 都沒開時，手機會顯示上次的數字與時間。

## 安裝

Mac、Windows、手機都要先安裝 [Tailscale](https://tailscale.com/download) 並登入同一個帳號。然後在 Mac 的「終端機」執行：

```sh
curl -fsSL https://github.com/ktt823/ai-quota-deck/archive/refs/heads/main.tar.gz | tar xz -C /tmp
python3 /tmp/ai-quota-deck-main/mac-hub/quota_hub.py install
```

Mac 若詢問要不要安裝「命令列開發者工具」，請同意，裝完再執行一次。之後照畫面上的步驟設定 Chrome。更新時重新執行同樣兩行即可。

- **Windows**（v0.6.0 以上）：「AI 來源與顯示」→「Mac 額度中心」填入畫面顯示的位址，按「儲存」。
- **手機**：用瀏覽器開啟畫面顯示的網址，再加入主畫面。

## 需要保持的狀態

Mac 不能睡眠；Chrome 要開著，並留著已登入的 claude.ai 與 Gemini 分頁。建議把 Chrome 設為「登入時打開」，並在 Chrome 設定選「從上次中斷的地方繼續」。

查看狀態：`python3 ~/ai-quota-hub/quota_hub.py status`　移除：把 `status` 換成 `uninstall`

## 隱私

只存放與傳送額度百分比、方案名稱與重置時間，登入資料留在 Chrome。服務只回應這台 Mac 與同一個 Tailscale 網路的裝置，其他來源（包含家裡的區域網路）一律拒絕。
