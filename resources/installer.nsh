!include MUI2.nsh
!include nsDialogs.nsh
!include LogicLib.nsh
!include FileFunc.nsh

!ifndef BUILD_UNINSTALLER
  Var DesktopShortcutCheckbox
  Var ShouldCreateDesktopShortcut
  Var DesktopShortcutChoiceMade

  !macro customInit
    StrCpy $ShouldCreateDesktopShortcut "1"
    ; Set to "1" only if the user actually answered the page below. A silent
    ; update (electron-updater runs the installer with /S) never shows custom
    ; pages, so this stays "0" and customInstall falls back to preserving
    ; whatever shortcut already exists.
    StrCpy $DesktopShortcutChoiceMade "0"
  !macroend

  !macro customPageAfterChangeDir
    Page custom CreateDesktopShortcutPage CreateDesktopShortcutPageLeave
  !macroend

  Function CreateDesktopShortcutPage
    !insertmacro MUI_HEADER_TEXT "Select Additional Tasks" "Which additional shortcuts should be created?"
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}

    ${NSD_CreateLabel} 0 0 100% 24u "Select the additional tasks you would like Setup to perform while installing FantasyFlix:"
    Pop $0

    ${NSD_CreateCheckbox} 10u 28u 90% 12u "Create a &desktop shortcut"
    Pop $DesktopShortcutCheckbox

    ${If} $ShouldCreateDesktopShortcut == "1"
      ${NSD_Check} $DesktopShortcutCheckbox
    ${Else}
      ${NSD_Uncheck} $DesktopShortcutCheckbox
    ${EndIf}

    nsDialogs::Show
  FunctionEnd

  Function CreateDesktopShortcutPageLeave
    ${NSD_GetState} $DesktopShortcutCheckbox $0
    ${If} $0 == 1
      StrCpy $ShouldCreateDesktopShortcut "1"
    ${Else}
      StrCpy $ShouldCreateDesktopShortcut "0"
    ${EndIf}
    StrCpy $DesktopShortcutChoiceMade "1"
  FunctionEnd

  !macro customInstall
    ${If} $DesktopShortcutChoiceMade == "1"
      ; The page ran this time, so honour the user's explicit answer.
      ${If} $ShouldCreateDesktopShortcut == "1"
        CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
        System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
      ${EndIf}
    ${Else}
      ; Silent update — the page was skipped. Recreate the shortcut only if it is
      ; still there, otherwise every update would resurrect one the user deleted.
      ${If} ${FileExists} "$newDesktopLink"
        CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
        System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
      ${EndIf}
      ; "Quit & Update" passes --force-run. The assisted (non one-click) installer has no
      ; finish page in silent mode, so it never relaunches the app on its own.
      ${GetParameters} $R0
      ClearErrors
      ${GetOptions} $R0 "--force-run" $R1
      ${IfNot} ${Errors}
        Exec '"$appExe"'
      ${EndIf}
    ${EndIf}
  !macroend
!endif

!macro customUnInstall
  ; An update runs the OLD uninstaller first (with --updated --keep-shortcuts) and
  ; electron-builder deliberately keeps the shortcuts in that pass. Deleting them
  ; here regardless is why every update used to wipe the desktop shortcut: the
  ; installer that follows only refreshes a shortcut that still exists.
  ${ifNot} ${isUpdated}
    Delete "$oldDesktopLink"
    Delete "$DESKTOP\FantasyFlix.lnk"
    System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
  ${endIf}
!macroend
