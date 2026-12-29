; PRODUCTNAME comes from tauri.conf.json, so the non-ASCII name never has to be
; repeated (and re-encoded) here. Tauri's finish-page action is the only creator
; of the desktop shortcut.
;
; Tauri's /UPDATE flow preserves current shortcuts and the new installer does
; not recreate them. Only a real uninstall should remove the current names.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    Delete "$DESKTOP\${PRODUCTNAME}.lnk"
    Delete "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  ${EndIf}
!macroend

; The app registers its browser connection per user (BROWSER_KEYS and HOST_NAME
; in native_host.rs) and keeps its data in quota.rs's DATA_DIR, not in the
; ${BUNDLEID} folders Tauri cleans. The connection is useless without the app,
; so it always goes; the data goes only when the user ticked that box.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegKey HKCU "Software\Google\Chrome\NativeMessagingHosts\io.github.ktt823.ai_quota_deck"
    DeleteRegKey HKCU "Software\Microsoft\Edge\NativeMessagingHosts\io.github.ktt823.ai_quota_deck"
    DeleteRegKey HKCU "Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\io.github.ktt823.ai_quota_deck"
    DeleteRegKey HKCU "Software\Vivaldi\NativeMessagingHosts\io.github.ktt823.ai_quota_deck"
    DeleteRegKey HKCU "Software\Opera Software\Opera Stable\NativeMessagingHosts\io.github.ktt823.ai_quota_deck"
    DeleteRegKey HKCU "Software\Chromium\NativeMessagingHosts\io.github.ktt823.ai_quota_deck"
    ${If} $DeleteAppDataCheckboxState = 1
      SetShellVarContext current
      RMDir /r "$LOCALAPPDATA\ktt823-quota-deck"
    ${EndIf}
  ${EndIf}
!macroend
