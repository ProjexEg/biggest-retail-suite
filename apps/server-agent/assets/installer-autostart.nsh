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
  FileWrite $0 'if not errorlevel 1 exit /b 0$\r$\n'
  FileWrite $0 'start "" /b "%~dp0server-boot.cmd"$\r$\n'
  FileClose $0

  ; The boot task points at this file rather than at the program itself. A task action with an embedded quoted path
  ; ("\"C:\Program Files\...\" --background") is the kind of command line that either registers wrongly or does not
  ; register at all, and schtasks reports neither: the install completes and the machine starts nothing. A .cmd file
  ; beside the program has a path with no quotes inside it, so the task command is one plain string.
  ; The task runs the server itself, as a plain Node process, not the program window. A scheduled task has no
  ; desktop session, and an Electron program started there never comes up - which is why a machine that booted
  ; cleanly still had nothing answering on its port. ELECTRON_RUN_AS_NODE makes the same binary a plain Node
  ; runtime, with the same files and the same settings; the window is for the person who opens it.
  ; boot.log is written here because "the task ran and nothing happened" has to say something.
  FileOpen $0 "$INSTDIR\server-boot.cmd" w
  FileWrite $0 '@echo off$\r$\n'
  FileWrite $0 'set "ELECTRON_RUN_AS_NODE=1"$\r$\n'
  FileWrite $0 'set "NODE_ENV=production"$\r$\n'
  ; The program's own files live under resources\app in an installed build, not beside the exe: the first version
  ; of this script asked for dist\index.js next to the exe and Node answered "Cannot find module", which is exactly
  ; what boot.log is for.
  FileWrite $0 'set "APP=%~dp0resources\app"$\r$\n'
  FileWrite $0 'if not exist "%APP%\dist\index.js" set "APP=%~dp0"$\r$\n'
  ; Never make the install folder the working directory: Windows will not remove a folder that is any process's
  ; current directory, and the uninstall left two empty folders behind for exactly that reason. Every path below is
  ; absolute, so nothing needs a working directory at all.
  FileWrite $0 'cd /d "%TEMP%"$\r$\n'
  FileWrite $0 'echo [%DATE% %TIME%] starting the server from %APP% >> "%~dp0boot.log"$\r$\n'
  FileWrite $0 '"%~dp0${AUTOSTART_EXE}" "%APP%\dist\index.js" >> "%~dp0boot.log" 2>&1$\r$\n'
  FileWrite $0 'echo [%DATE% %TIME%] the server exited with %ERRORLEVEL% >> "%~dp0boot.log"$\r$\n'
  FileClose $0

  ; Both tasks run as SYSTEM. The database deliberately does not: PostgreSQL refuses to start under an
  ; administrative token, so it is its own service running as NETWORK SERVICE, registered by the program on first
  ; start (electron/main.cjs) where the data folder and its permissions are in front of it.
  ;
  ; The two schtasks calls run from a file and write their own exit codes: a silent install that registers nothing
  ; is how a shop PC ends up with a screen and no server, and this is the third time that failure was invisible.
  FileOpen $0 "$INSTDIR\register-tasks.cmd" w
  FileWrite $0 '@echo off$\r$\n'
  FileWrite $0 'echo [%DATE% %TIME%] registering the boot task > "$INSTDIR\tasks.log"$\r$\n'
  ; The task action is cmd.exe, which always exists, with the script as its argument. Task Scheduler reported
  ; "file not found" (0x80070002) for a task whose action was the script itself, and a task action that cannot be
  ; executed says nothing anywhere.
  FileWrite $0 'echo --- what the task will run: >> "$INSTDIR\tasks.log"$\r$\n'
  FileWrite $0 'dir /b "$INSTDIR\*.cmd" >> "$INSTDIR\tasks.log" 2>&1$\r$\n'
  FileWrite $0 'if exist "$INSTDIR\server-boot.cmd" (echo server-boot.cmd present >> "$INSTDIR\tasks.log") else (echo server-boot.cmd MISSING >> "$INSTDIR\tasks.log")$\r$\n'
  FileWrite $0 'schtasks /Create /TN "${AUTOSTART_TASK}" /SC ONSTART /RU SYSTEM /RL HIGHEST /TR "cmd.exe /c \"$INSTDIR\server-boot.cmd\"" /F >> "$INSTDIR\tasks.log" 2>&1$\r$\n'
  FileWrite $0 'echo exit=%ERRORLEVEL% >> "$INSTDIR\tasks.log"$\r$\n'
  FileWrite $0 'schtasks /Create /TN "${AUTOSTART_TASK} Watchdog" /SC MINUTE /MO 2 /RU SYSTEM /RL HIGHEST /TR "cmd.exe /c \"$INSTDIR\server-watchdog.cmd\"" /F >> "$INSTDIR\tasks.log" 2>&1$\r$\n'
  FileWrite $0 'echo exit=%ERRORLEVEL% >> "$INSTDIR\tasks.log"$\r$\n'
  ; A machine that ran an earlier build still carries the local account that build created; nothing uses it now.
  FileWrite $0 'net user BIGGEST-SRV /delete >> "$INSTDIR\tasks.log" 2>&1$\r$\n'
  FileClose $0
  nsExec::ExecToLog '"$INSTDIR\register-tasks.cmd"'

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
  ; sc delete, not pg_ctl unregister: the service entry has to go even if the shipped binary cannot run any more,
  ; and a service whose files are gone stays in Services for good.
  nsExec::ExecToLog 'sc delete biggest-pg'
  ; The service entry is gone, but its process can outlive the request by a few seconds - and it holds the database's
  ; own programs inside this folder, so nothing under resources can be removed while it runs. That is the folder that
  ; kept surviving the uninstall.
  nsExec::ExecToLog 'taskkill /IM postgres.exe /F'
  nsExec::ExecToLog 'cmd /c ping -n 6 127.0.0.1 >nul'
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
  ; The program's own files, removed directly as well: a folder that only the cleanup helper has to remove is a
  ; folder that stays behind whenever the helper cannot start.
  ; Files the machine's own server created belong to SYSTEM, and an uninstaller that cannot take them back leaves the
  ; folder behind for good. Take ownership, grant, then remove.
  nsExec::ExecToLog 'takeown /f "$INSTDIR" /r /d Y'
  nsExec::ExecToLog 'icacls "$INSTDIR" /grant *S-1-5-32-544:(OI)(CI)F /t /c /q'
  RMDir /r "$INSTDIR\resources\app"
  RMDir /r "$INSTDIR\resources"
  FileOpen $1 "$TEMP\biggest-uninstall-cleanup.cmd" w
  FileWrite $1 '@echo off$\r$\n'
  ; This helper inherits the uninstaller's current directory, and a folder cannot be removed while it
  ; is a process's current directory. Move out of it before touching it.
  FileWrite $1 'cd /d "%TEMP%"$\r$\n'
  ; rmdir gives up on a path longer than the old 260-character limit, and the program's own files go deep enough to
  ; hit it: the folder survived every uninstall for exactly that reason. robocopy mirrors an empty folder over it
  ; first, which handles long paths, and the removal after it has almost nothing left to do.
  FileWrite $1 'if not exist "%TEMP%\biggest-empty" md "%TEMP%\biggest-empty"$\r$\n'
  FileWrite $1 'robocopy "%TEMP%\biggest-empty" "$INSTDIR\resources\app" /MIR /R:0 /W:0 /NJH /NJS /NFL /NDL /NP >nul 2>&1$\r$\n'
  FileWrite $1 'rd /s /q "%TEMP%\biggest-empty" 2>nul$\r$\n'
  FileWrite $1 'set /a tries=0$\r$\n'
  FileWrite $1 ':again$\r$\n'
  FileWrite $1 'set /a tries+=1$\r$\n'
  FileWrite $1 'rmdir /s /q "$INSTDIR" 2>nul$\r$\n'
  FileWrite $1 'if exist "$INSTDIR" if %tries% lss 50 ( ping -n 3 127.0.0.1 >nul & goto again )$\r$\n'
  FileWrite $1 'del "%~f0"$\r$\n'
  FileClose $1
  nsExec::ExecToLog 'cmd /c ""$TEMP\biggest-uninstall-cleanup.cmd""'
!macroend
