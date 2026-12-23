; Machine-wide autostart for the local server, written so either installer can include it.
;
; The program must be running with nobody signed in and nobody opening it, so a scheduled task is the
; mechanism: an ONSTART task starts it at boot with no window (the program's --background flag keeps it
; windowless), and a second task every two minutes starts it again if it is not running.
;
; The tasks DO run as SYSTEM, and the database deliberately does not run under them. PostgreSQL refuses to start
; under an administrative token, and a SYSTEM task is the highest token there is - that is why the machine's own
; database never started on a real shop PC. The database is its own Windows service running as NETWORK SERVICE,
; registered by the program itself on first start (electron/main.cjs), where the data folder and its permissions
; are in front of it. The program is an Electron app and is perfectly happy as a SYSTEM task; PostgreSQL is not.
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
  ; The watchdog's own body: one line of cmd, run every two minutes by the second task.
  FileOpen $0 "$INSTDIR\server-watchdog.cmd" w
  FileWrite $0 '@echo off$\r$\n'
  FileWrite $0 'tasklist /FI "IMAGENAME eq ${AUTOSTART_EXE}" 2>nul | find /I "${AUTOSTART_EXE}" >nul$\r$\n'
  FileWrite $0 'if errorlevel 1 start "" "$INSTDIR\${AUTOSTART_EXE}" --background$\r$\n'
  FileClose $0

  ; Both tasks run as SYSTEM, registered with schtasks: a plain program that behaves the same whichever bitness the
  ; installer is built as. The database is deliberately not one of them. It is a Windows service of its own running
  ; as NETWORK SERVICE, because PostgreSQL refuses to start under an administrative token and SYSTEM is the highest
  ; token there is. The program registers that service itself, on first start, where it can see the data folder.
  nsExec::ExecToLog 'schtasks /Create /TN "${AUTOSTART_TASK}" /SC ONSTART /RU SYSTEM /RL HIGHEST /TR "$\"$INSTDIR\${AUTOSTART_EXE}$\" --background" /F'
  nsExec::ExecToLog 'schtasks /Create /TN "${AUTOSTART_TASK} Watchdog" /SC MINUTE /MO 2 /RU SYSTEM /RL HIGHEST /TR "$\"$INSTDIR\server-watchdog.cmd$\"" /F'

  ; A machine that ran an earlier build still carries the local account that build created; nothing uses it now.
  nsExec::ExecToLog 'net user BIGGEST-SRV /delete'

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
  ; The database service goes before the files do: a service whose binary has been deleted keeps Windows from
  ; removing the folder, and leaves a broken entry in Services on the shop PC.
  nsExec::ExecToLog 'sc stop biggest-pg'
  nsExec::ExecToLog 'cmd /c ping -n 4 127.0.0.1 >nul'
  nsExec::ExecToLog '"$INSTDIR\resources\pgsql\bin\pg_ctl.exe" unregister -N biggest-pg'
  ; A machine that ran an earlier build still carries the local account that build created.
  nsExec::ExecToLog 'net user BIGGEST-SRV /delete'
  nsExec::ExecToLog 'taskkill /IM "${AUTOSTART_EXE}" /T /F'
  ; Give Windows a moment to release the program's files before the uninstaller deletes them.
  nsExec::ExecToLog 'cmd /c ping -n 4 127.0.0.1 >nul'
  nsExec::ExecToLog 'taskkill /IM "${AUTOSTART_EXE}" /T /F'
  Delete "$INSTDIR\server-watchdog.cmd"
  ; A second attempt now that the process is certainly gone; the uninstaller removes the rest.
  Delete "$INSTDIR\${AUTOSTART_EXE}"
  ; Windows can hold a program's files for a few seconds after the process dies, which leaves an empty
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
  FileWrite $1 'set /a tries+=1$\r$\n'
  FileWrite $1 'rmdir /s /q "$INSTDIR" 2>nul$\r$\n'
  FileWrite $1 'if exist "$INSTDIR" if %tries% lss 20 ( ping -n 3 127.0.0.1 >nul & goto again )$\r$\n'
  FileWrite $1 'del "%~f0"$\r$\n'
  FileClose $1
  nsExec::ExecToLog 'cmd /c ""$TEMP\biggest-uninstall-cleanup.cmd""'
!macroend
