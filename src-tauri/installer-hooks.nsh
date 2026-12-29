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
