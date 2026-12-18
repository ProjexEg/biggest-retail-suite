; An upgrade must not leave a second, stale icon behind. Older versions installed their shortcut under
; the previous product name; those are removed here so the only shortcut is the new one, with the new
; exe and its own icon resource. Windows also caches shortcut icons by path, so a renamed shortcut is
; what makes the change visible straight away.
!macro customInstall
  Delete "$DESKTOP\Retail Suite Branch.lnk"
  Delete "$SMPROGRAMS\Retail Suite Branch.lnk"
  RMDir /r "$SMPROGRAMS\Retail Suite Branch"

  ; One program, not two. The branch service used to ship as its own installer
  ; (Retail.Suite.Branch.Service.Setup). It is part of this program now - the till starts the service itself - so a
  ; machine that still has the old separate service would end up with two entries in Add/Remove Programs and two
  ; copies of one service. Windows is asked for its own uninstall command; no path is guessed.
  Push $0
  Push $1
  Push $2
  StrCpy $0 0
  EnumRegKey $1 HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall" $0
  ${DoWhile} $1 != ""
    ReadRegStr $2 HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\$1" "DisplayName"
    ${If} $2 == "BIGGEST Branch Service"
      ReadRegStr $2 HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\$1" "QuietUninstallString"
      ${If} $2 == ""
        ReadRegStr $2 HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\$1" "UninstallString"
      ${EndIf}
      ${If} $2 != ""
        DetailPrint "Removing the old separate branch service: $2"
        ExecWait '$2 /S _?=$INSTDIR'
      ${EndIf}
    ${EndIf}
    IntOp $0 $0 + 1
    EnumRegKey $1 HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall" $0
  ${EndWhile}
  Pop $2
  Pop $1
  Pop $0
!macroend

!macro customUnInstall
  Delete "$DESKTOP\BIGGEST.lnk"
  Delete "$SMPROGRAMS\BIGGEST.lnk"
  RMDir /r "$SMPROGRAMS\BIGGEST"
  Delete "$DESKTOP\Retail Suite Branch.lnk"
  Delete "$SMPROGRAMS\Retail Suite Branch.lnk"
  RMDir /r "$SMPROGRAMS\Retail Suite Branch"
!macroend
