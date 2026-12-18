; An upgrade must not leave a second, stale icon behind. Older versions installed their shortcut under
; the previous product name; those are removed here so the only shortcut is the new one, with the new
; exe and its own icon resource. Windows also caches shortcut icons by path, so a renamed shortcut is
; what makes the change visible straight away.
!macro customInstall
  Delete "$DESKTOP\Retail Suite Branch.lnk"
  Delete "$SMPROGRAMS\Retail Suite Branch.lnk"
  RMDir /r "$SMPROGRAMS\Retail Suite Branch"
!macroend

!macro customUnInstall
  Delete "$DESKTOP\BIGGEST.lnk"
  Delete "$SMPROGRAMS\BIGGEST.lnk"
  RMDir /r "$SMPROGRAMS\BIGGEST"
  Delete "$DESKTOP\Retail Suite Branch.lnk"
  Delete "$SMPROGRAMS\Retail Suite Branch.lnk"
  RMDir /r "$SMPROGRAMS\Retail Suite Branch"
!macroend
