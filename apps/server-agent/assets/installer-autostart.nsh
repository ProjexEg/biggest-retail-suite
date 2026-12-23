; Machine-wide autostart for the local server, written so either installer can include it.
;
; The program must be running with nobody signed in and nobody opening it, so a scheduled task is the
; mechanism: an ONSTART task starts it at boot with no window (the program's --background flag keeps it
; windowless), and a second task every two minutes starts it again if it is not running.
;
; The tasks do NOT run as SYSTEM. PostgreSQL refuses to start under an administrative token, and a SYSTEM
; task is the highest token there is - so the machine's own database never started on a real shop PC. They
; run as a dedicated standard local account instead (provision-service-account.ps1 creates it, sets a fresh
; random password and hands it to the task store, which keeps it encrypted). The account is removed on
; uninstall. A Windows service would need a service wrapper around an Electron/Express program; this needs none.
;
; Usage from an installer's nsis.include:
;   !include "installer-autostart.nsh"
;   !define AUTOSTART_EXE "BIGGEST Local Server.exe"
;   !define AUTOSTART_TASK "BIGGEST Local Server"
; and its own customInstall/customUnInstall must call AutoStartRegister / AutoStartUnregister.

!ifndef AUTOSTART_EXE
  !define AUTOSTART_EXE "BIGGEST Local Server.exe"
!endif
!ifndef AUTOSTART_TASK
  !define AUTOSTART_TASK "BIGGEST Local Server"
!endif

!macro AutoStartRegister
  ; The watchdog's own body. It is written here because it is one line of cmd, not because it holds a secret.
  FileOpen $0 "$INSTDIR\server-watchdog.cmd" w
  FileWrite $0 '@echo off$\r$\n'
  FileWrite $0 'tasklist /FI "IMAGENAME eq ${AUTOSTART_EXE}" 2>nul | find /I "${AUTOSTART_EXE}" >nul$\r$\n'
  FileWrite $0 'if errorlevel 1 start "" "$INSTDIR\${AUTOSTART_EXE}" --background$\r$\n'
  FileClose $0
  ; The account and both tasks, as a standard user so the embedded PostgreSQL is allowed to start. The script ships in
  ; resources/ (electron-builder extraResources) and the app folder is the fallback for a layout change; a path that is
  ; not found used to be a silent no-op, which is how the tasks ended up never registered.
  StrCpy $2 "$INSTDIR\resources\provision-service-account.ps1"
  IfFileExists "$2" provision_run
  StrCpy $2 "$INSTDIR\resources\app\assets\provision-service-account.ps1"
  IfFileExists "$2" provision_run provision_missing
  provision_run:
  nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -File "$2" -InstallDir "$INSTDIR" -Exe "${AUTOSTART_EXE}" -Task "${AUTOSTART_TASK}"'
  Goto provision_done
  provision_missing:
  DetailPrint "provision-service-account.ps1 is missing: the server cannot be registered to start at boot."
  provision_done:
  ; Start it now, so the machine is serving before anyone reboots.
  nsExec::ExecToLog 'schtasks /Run /TN "${AUTOSTART_TASK}"'
!macroend

!macro AutoStartUnregister
  ; Windows cannot delete a folder that is any running program's current directory. The uninstaller is
  ; started from the install folder, so it inherits that folder as its current directory and its own
  ; final RMDir fails. Step out of it first.
  SetOutPath $TEMP
  ; Order matters: the watchdog has to stop existing before anything is killed, or it can start the
  ; program again in the middle of the uninstall and leave the folder behind.
  nsExec::ExecToLog 'schtasks /End /TN "${AUTOSTART_TASK} Watchdog"'
  nsExec::ExecToLog 'schtasks /Delete /TN "${AUTOSTART_TASK} Watchdog" /F'
  nsExec::ExecToLog 'schtasks /End /TN "${AUTOSTART_TASK}"'
  nsExec::ExecToLog 'schtasks /Delete /TN "${AUTOSTART_TASK}" /F'
  ; The account exists only for this program: it goes with it. Its profile folder goes too.
  nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -Command "if (Get-LocalUser -Name ''BIGGEST-SRV'' -ErrorAction SilentlyContinue) { Remove-LocalUser -Name ''BIGGEST-SRV'' -ErrorAction SilentlyContinue }; if (Test-Path ''C:\Users\BIGGEST-SRV'') { Remove-Item ''C:\Users\BIGGEST-SRV'' -Recurse -Force -ErrorAction SilentlyContinue }"'
  nsExec::ExecToLog 'taskkill /IM "${AUTOSTART_EXE}" /T /F'
  ; Give Windows a moment to release the program's files before the uninstaller deletes them.
  nsExec::ExecToLog 'cmd /c ping -n 4 127.0.0.1 >nul'
  nsExec::ExecToLog 'taskkill /IM "${AUTOSTART_EXE}" /T /F'
  Delete "$INSTDIR\server-watchdog.cmd"
  ; A second attempt now that the process is certainly gone; the uninstaller removes the rest.
  Delete "$INSTDIR\${AUTOSTART_EXE}"
  ; Windows can hold the program's files for a few seconds after the process dies, which leaves an empty
  ; folder behind. A short-lived helper removes whatever is left once the uninstaller has finished.
  ; Windows can hold a program's files for a while after the process dies, so one attempt is not
  ; enough: the helper keeps trying for a minute, and stops as soon as the folder is gone.
  FileOpen $1 "$TEMP\biggest-uninstall-cleanup.cmd" w
  FileWrite $1 '@echo off$\r$\n'
  ; This helper inherits the uninstaller's current directory, and a folder cannot be removed while it
  ; is a process's current directory. Move out of it before touching it.
  FileWrite $1 'cd /d "%TEMP%"$\r$\n'
  FileWrite $1 'set /a tries=0$\r$\n'
  FileWrite $1 ':again$\r$\n'
  FileWrite $1 'ping -n 4 127.0.0.1 >nul$\r$\n'
  FileWrite $1 'if not exist "$INSTDIR" goto done$\r$\n'
  FileWrite $1 'taskkill /IM "${AUTOSTART_EXE}" /T /F >nul 2>nul$\r$\n'
  FileWrite $1 'rmdir /s /q "$INSTDIR" 2>nul$\r$\n'
  FileWrite $1 'if not exist "$INSTDIR" goto done$\r$\n'
  FileWrite $1 'set /a tries+=1$\r$\n'
  FileWrite $1 'if %tries% LSS 20 goto again$\r$\n'
  FileWrite $1 ':done$\r$\n'
  FileWrite $1 'del "%~f0" >nul 2>nul$\r$\n'
  FileClose $1
  ; /D so the helper does not even start inside the folder it has to delete.
  nsExec::Exec 'cmd /c start "" /D "$TEMP" /min "$TEMP\biggest-uninstall-cleanup.cmd"'
!macroend
