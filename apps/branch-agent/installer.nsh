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

  ; The data folder is this branch's own records: its invoices, its settings, and the movements that have not reached
  ; the website yet. Uninstall used to keep it silently, so a reinstall landed back on the old branch and nobody could
  ; start clean. Now it asks, and "No" is the default - an upgrade or a repair must never cost a day's trading.
  ; A silent uninstall (the one an upgrade runs) keeps the data and shows no box, which is the same default.
  ; The NSIS that electron-builder ships has no $PROGRAMDATA constant. Written that way the path stayed a literal
  ; string - the uninstaller looked for a folder literally named with the constant - and makensis reported
  ; the unknown constant, which this build treats as an error. Read the variable the system actually sets instead.
  ReadEnvStr $R9 PROGRAMDATA
  StrCmp $R9 "" 0 pdHave
    StrCpy $R9 "$WINDIR\..\ProgramData"
  pdHave:

  IfSilent dataKept

  StrCpy $0 "0"
  IfFileExists "$R9\RetailSuite\Branch\pending-count.txt" 0 countDone
    FileOpen $1 "$R9\RetailSuite\Branch\pending-count.txt" r
    FileRead $1 $0
    FileClose $1
  countDone:
  ; FileRead keeps the newline the file ends with, and "0" followed by a newline is not "0", so the comparison below
  ; used to fall through to the scary box on a clean machine. IntOp turns whatever came back into a plain number, which
  ; makes the comparison exact and keeps the count clean when it is shown.
  IntOp $0 $0 + 0
  StrCmp $0 "0" askPlain
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "فيه $0 حركة لسه ما اترفعتش للسحابة. هل تحب تمسح بيانات البرنامج على الجهاز كمان؟$\r$\nلو مسحت، الحركات دي بتضيع ومش هتوصل للموقع." IDNO dataKept
  askPlain:
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "هل تحب تمسح بيانات البرنامج على الجهاز كمان؟$\r$\nتشمل فواتير الجهاز وإعدادات الفرع والطابعة." IDNO dataKept

  ; Both folders: the data, and the settings that carry the branch id, the device token and the PIN. Leaving the
  ; second one behind put a "fresh" install straight back on the old branch identity.
  RMDir /r "$R9\RetailSuite\Branch"
  RMDir "$R9\RetailSuite"
  RMDir /r "$R9\BIGGEST\Branch"
  RMDir "$R9\BIGGEST"
  dataKept:
!macroend
