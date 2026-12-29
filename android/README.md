# AI 額度（Android）

手機版：主畫面小工具顯示 Claude、Codex、Antigravity、Gemini 的剩餘額度，點開是 [Mac 額度中心](../mac-hub/README.md)的完整頁面。需要 Android 12 以上，手機要連上與 Mac 相同的 Tailscale。

- 小工具約每 15 分鐘更新一次（Android 的下限），按右上角的圖示可以立即更新。
- Antigravity 顯示 Gemini 的額度；Claude+GPT 的額度在完整頁面裡。
- 超過 30 分鐘沒有新資料的服務會變淡。
- App 只連你填的 Mac 位址，手機上只存這個位址與最後一次的額度數字。

## 編譯

需要 JDK 17 以上、Gradle 8.13 以上與 Android SDK 35：

```sh
cd android
gradle testDebugUnitTest lintDebug assembleDebug
```

測試會把小工具畫成圖片，放在 `app/build/pictures`。
