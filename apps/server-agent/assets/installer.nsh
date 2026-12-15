; What the server program's own installer does beyond copying files: register the machine autostart,
; and remove it on uninstall. The macro pair itself lives in installer-autostart.nsh so the branch
; program's installer can call the same step if it is ever asked to.
!include "installer-autostart.nsh"

!macro customInstall
  !insertmacro AutoStartRegister
!macroend

!macro customUnInstall
  !insertmacro AutoStartUnregister
!macroend
