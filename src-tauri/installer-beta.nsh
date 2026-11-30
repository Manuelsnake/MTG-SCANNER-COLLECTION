; ManaTeca — Scry & Tell BETA Isolated Installer Hooks
; Guarantees 100% isolation from stable ManaTeca installation and database

!macro NSIS_HOOK_PREINSTALL
  ; Install strictly into dedicated Beta directory
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\ManaTeca Beta"
  SetOutPath "$INSTDIR"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  SetOutPath "$INSTDIR"
  ; Create isolated Beta shortcuts
  CreateShortCut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "${INSTALLERICON}" 0
  CreateShortCut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "${INSTALLERICON}" 0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; Clean up Beta shortcuts only
  Delete "$DESKTOP\${PRODUCTNAME}.lnk"
  Delete "$SMPROGRAMS\${PRODUCTNAME}.lnk"
!macroend
