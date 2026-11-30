!define LEGACY_APP_PATH "Software\mtgcollectionmanager\MTG Collection Manager"
!define LEGACY_UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\MTG Collection Manager"
!define MANATECA_SHORTCUT_ICON "manateca-shell-v2.ico"

!macro RefreshManaTecaShortcut link
  !insertmacro IsShortcutTarget "${link}" "$INSTDIR\${MAINBINARYNAME}.exe"
  Pop $R9
  ${If} $R9 = 1
    !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
    ${If} $0 P<> 0
      ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}",.r1)'
      ${If} $1 P<> 0
        ${IPersistFile::Load} $1 '("${link}", ${STGM_READWRITE})'
        ; IShellLinkW::SetIconLocation, vtable slot 17.
        System::Call '$0->17(w "$INSTDIR\${MANATECA_SHORTCUT_ICON}", i 0)i.r2'
        ${If} $2 >= 0
          ${IPersistFile::Save} $1 '("${link}",1)'
          System::Call 'shell32::SHChangeNotify(i 0x2000, i 5, w "${link}", p 0)'
        ${EndIf}
        ${IUnknown::Release} $1 ""
      ${EndIf}
      ${IUnknown::Release} $0 ""
    ${EndIf}
  ${EndIf}
!macroend

!macro MigrateManaTecaShortcut old new
  !insertmacro IsShortcutTarget "${old}" "$INSTDIR\${MAINBINARYNAME}.exe"
  Pop $R9
  ${If} $R9 = 1
    ${IfNot} ${FileExists} "${new}"
      Rename "${old}" "${new}"
    ${Else}
      !insertmacro IsShortcutTarget "${new}" "$INSTDIR\${MAINBINARYNAME}.exe"
      Pop $R9
      ${If} $R9 = 1
        Delete "${old}"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  ReadRegStr $R8 SHCTX "${LEGACY_APP_PATH}" ""
  ${If} $INSTDIR == "$LOCALAPPDATA\${PRODUCTNAME}"
  ${AndIf} $R8 != ""
  ${AndIf} ${FileExists} "$R8\${MAINBINARYNAME}.exe"
    StrCpy $INSTDIR $R8
    SetOutPath "$INSTDIR"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  SetOutPath "$INSTDIR"
  File "/oname=${MANATECA_SHORTCUT_ICON}" "${INSTALLERICON}"
  ReadRegStr $R8 SHCTX "${LEGACY_APP_PATH}" ""
  ${If} $R8 != ""
  ${AndIf} $INSTDIR == $R8
    DeleteRegKey SHCTX "${LEGACY_UNINSTALL}"
    DeleteRegKey SHCTX "${LEGACY_APP_PATH}"
  ${EndIf}
  ; A former branded installer may already have cleared the legacy registry keys.
  !insertmacro MigrateManaTecaShortcut "$DESKTOP\MTG Collection Manager.lnk" "$DESKTOP\${PRODUCTNAME}.lnk"
  !insertmacro MigrateManaTecaShortcut "$SMPROGRAMS\MTG Collection Manager.lnk" "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  !insertmacro MigrateManaTecaShortcut "$SMPROGRAMS\MTG Collection Manager\MTG Collection Manager.lnk" "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  !insertmacro RefreshManaTecaShortcut "$DESKTOP\${PRODUCTNAME}.lnk"
  !insertmacro RefreshManaTecaShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  ${If} $AppStartMenuFolder != ""
    !insertmacro RefreshManaTecaShortcut "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  Delete "$INSTDIR\${MANATECA_SHORTCUT_ICON}"
!macroend
