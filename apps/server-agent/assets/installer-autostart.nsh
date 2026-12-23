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
  ; The account and both tasks, as a standard user so the embedded PostgreSQL is allowed to start.
  ;
  ; The provisioning script is written out here, line by line, instead of shipped as a file: the install step that
  ; called a shipped copy could not find it (the install log said only "The system cannot find the file specified"),
  ; and an install that silently registers nothing is how a shop PC ends up with a screen and no database. A file the
  ; installer writes itself is a file it cannot fail to find.
  FileOpen $0 "$INSTDIR\provision-service-account.ps1" w
  FileWrite $0 '<#$\r$\n'
  FileWrite $0 '  The account the local server runs as, and the two scheduled tasks that start it.$\r$\n'
  FileWrite $0 '$\r$\n'
  FileWrite $0 '  PostgreSQL refuses to start under an administrator token - it exits in about forty milliseconds with$\r$\n'
  FileWrite $0 '  $\"execution of PostgreSQL by a user with administrative permissions is not permitted$\" - and a scheduled task registered$\r$\n'
  FileWrite $0 '  as SYSTEM runs with the highest token there is. So the machine$\'s own database could never have started on a shop PC:$\r$\n'
  FileWrite $0 '  the program came up, served its screen, and had no database behind it.$\r$\n'
  FileWrite $0 '$\r$\n'
  FileWrite $0 '  The fix is a dedicated standard local account: the tasks run as that account, the program runs unelevated, and$\r$\n'
  FileWrite $0 '  PostgreSQL starts. The password is generated here, handed to Windows$\' own task store (which keeps it encrypted with$\r$\n'
  FileWrite $0 '  the machine key), and never written to a file or a log.$\r$\n'
  FileWrite $0 '$\r$\n'
  FileWrite $0 '    powershell -NoProfile -ExecutionPolicy Bypass -File provision-service-account.ps1 `$\r$\n'
  FileWrite $0 '      -InstallDir $\'C:\Program Files\BIGGEST Local Server$\' -Exe $\'BIGGEST Local Server.exe$\' -Task $\'BIGGEST Local Server$\'$\r$\n'
  FileWrite $0 '#>$\r$\n'
  FileWrite $0 'param($\r$\n'
  FileWrite $0 '  [Parameter(Mandatory = $$true)][string]$$InstallDir,$\r$\n'
  FileWrite $0 '  [Parameter(Mandatory = $$true)][string]$$Exe,$\r$\n'
  FileWrite $0 '  [Parameter(Mandatory = $$true)][string]$$Task,$\r$\n'
  FileWrite $0 '  [string]$$Account = $\'BIGGEST-SRV$\'$\r$\n'
  FileWrite $0 ')$\r$\n'
  FileWrite $0 '$$ErrorActionPreference = $\'Stop$\'$\r$\n'
  FileWrite $0 '$\r$\n'
  FileWrite $0 'function New-ServicePassword {$\r$\n'
  FileWrite $0 '  # No quotes, no backslash, no space: the password travels through schtasks and through the task store, and an$\r$\n'
  FileWrite $0 '  # escaping bug there would show up as $\"the machine stopped starting$\" months later.$\r$\n'
  FileWrite $0 '  $$alphabet = $\'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#%*-_=+$\'$\r$\n'
  FileWrite $0 '  $$bytes = New-Object $\'byte[]$\' 28$\r$\n'
  FileWrite $0 '  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($$bytes)$\r$\n'
  FileWrite $0 '  -join ($$bytes | ForEach-Object { $$alphabet[$$_ % $$alphabet.Length] })$\r$\n'
  FileWrite $0 '}$\r$\n'
  FileWrite $0 '$\r$\n'
  FileWrite $0 '$$exePath = Join-Path $$InstallDir $$Exe$\r$\n'
  FileWrite $0 'if (-not (Test-Path $$exePath)) { throw $\"the program is not where the installer says: $$exePath$\" }$\r$\n'
  FileWrite $0 '$\r$\n'
  FileWrite $0 '# A fresh password every install: an upgrade has no way to know the old one, and resetting it is cheaper than a$\r$\n'
  FileWrite $0 '# credential the installer has to keep somewhere.$\r$\n'
  FileWrite $0 '$$password = New-ServicePassword$\r$\n'
  FileWrite $0 '$$secure = ConvertTo-SecureString $$password -AsPlainText -Force$\r$\n'
  FileWrite $0 '$\r$\n'
  FileWrite $0 '$$existing = Get-LocalUser -Name $$Account -ErrorAction SilentlyContinue$\r$\n'
  FileWrite $0 'if ($$existing) {$\r$\n'
  FileWrite $0 '  Set-LocalUser -Name $$Account -Password $$secure -PasswordNeverExpires $$true$\r$\n'
  FileWrite $0 '} else {$\r$\n'
  FileWrite $0 '  New-LocalUser -Name $$Account -Password $$secure -PasswordNeverExpires -AccountNeverExpires -UserMayNotChangePassword `$\r$\n'
  FileWrite $0 '    -Description $\'BIGGEST local server: runs the shop database and the sync. Standard user on purpose.$\' | Out-Null$\r$\n'
  FileWrite $0 '}$\r$\n'
  FileWrite $0 '# Standard, never an administrator: an administrator token is exactly what PostgreSQL refuses.$\r$\n'
  FileWrite $0 'try {$\r$\n'
  FileWrite $0 '  $$adminGroup = Get-LocalGroup -SID $\'S-1-5-32-544$\' -ErrorAction Stop$\r$\n'
  FileWrite $0 '  Remove-LocalGroupMember -Group $$adminGroup -Member $$Account -ErrorAction SilentlyContinue$\r$\n'
  FileWrite $0 '} catch { }$\r$\n'
  FileWrite $0 'try { Add-LocalGroupMember -Group (Get-LocalGroup -SID $\'S-1-5-32-545$\') -Member $$Account -ErrorAction SilentlyContinue } catch { }$\r$\n'
  FileWrite $0 '$\r$\n'
  FileWrite $0 '# $\"Log on as a batch job$\", which is what a scheduled task with a stored password needs. Written through secedit$\r$\n'
  FileWrite $0 '# because there is no PowerShell cmdlet for a user right, and the existing list has to be kept, not replaced.$\r$\n'
  FileWrite $0 '$$sid = (Get-LocalUser -Name $$Account).SID.Value$\r$\n'
  FileWrite $0 '$$inf = Join-Path $$env:TEMP $\'biggest-secpol.inf$\'$\r$\n'
  FileWrite $0 '$$db = Join-Path $$env:TEMP $\'biggest-secpol.sdb$\'$\r$\n'
  FileWrite $0 'secedit /export /cfg $$inf /quiet | Out-Null$\r$\n'
  FileWrite $0 '$$lines = Get-Content $$inf$\r$\n'
  FileWrite $0 '$$right = $$lines | Where-Object { $$_ -match $\'^SeBatchLogonRight$\' }$\r$\n'
  FileWrite $0 'if ($$right) {$\r$\n'
  FileWrite $0 '  if ($$right -notmatch [regex]::Escape($$sid)) {$\r$\n'
  FileWrite $0 '    $$lines = $$lines | ForEach-Object {$\r$\n'
  FileWrite $0 '      if ($$_ -match $\'^SeBatchLogonRight$\') { $\"$$_,$$sid$\" } else { $$_ }$\r$\n'
  FileWrite $0 '    }$\r$\n'
  FileWrite $0 '  }$\r$\n'
  FileWrite $0 '} else {$\r$\n'
  FileWrite $0 '  $$lines = $$lines + $\"SeBatchLogonRight = *$$sid$\"$\r$\n'
  FileWrite $0 '}$\r$\n'
  FileWrite $0 'Set-Content -Path $$inf -Value $$lines -Encoding Unicode$\r$\n'
  FileWrite $0 'secedit /configure /db $$db /cfg $$inf /areas USER_RIGHTS /quiet | Out-Null$\r$\n'
  FileWrite $0 'Remove-Item $$inf, $$db -ErrorAction SilentlyContinue$\r$\n'
  FileWrite $0 '$\r$\n'
  FileWrite $0 '$$principal = New-ScheduledTaskPrincipal -UserId $$Account -LogonType Password -RunLevel Limited$\r$\n'
  FileWrite $0 '$$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `$\r$\n'
  FileWrite $0 '  -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero)$\r$\n'
  FileWrite $0 '$\r$\n'
  FileWrite $0 '# The boot task: at startup, no window, no user signed in.$\r$\n'
  FileWrite $0 '$$boot = New-ScheduledTask -Action (New-ScheduledTaskAction -Execute $$exePath -Argument $\'--background$\' -WorkingDirectory $$InstallDir) `$\r$\n'
  FileWrite $0 '  -Trigger (New-ScheduledTaskTrigger -AtStartup) -Principal $$principal -Settings $$settings `$\r$\n'
  FileWrite $0 '  -Description $\'Starts the BIGGEST local server at boot.$\'$\r$\n'
  FileWrite $0 'Register-ScheduledTask -TaskName $$Task -InputObject $$boot -User $$Account -Password $$password -Force | Out-Null$\r$\n'
  FileWrite $0 '$\r$\n'
  FileWrite $0 '# The watchdog: every two minutes, start it only if it is not running.$\r$\n'
  FileWrite $0 '$$watchdog = Join-Path $$InstallDir $\'server-watchdog.cmd$\'$\r$\n'
  FileWrite $0 '$$watchAction = New-ScheduledTaskAction -Execute $\'cmd.exe$\' -Argument $\"/c `$\"$$watchdog`$\"$\" -WorkingDirectory $$InstallDir$\r$\n'
  FileWrite $0 '$$repeat = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 2) `$\r$\n'
  FileWrite $0 '  -RepetitionDuration ([TimeSpan]::MaxValue)$\r$\n'
  FileWrite $0 'Register-ScheduledTask -TaskName $\"$$Task Watchdog$\" -Action $$watchAction -Trigger $$repeat -Principal $$principal `$\r$\n'
  FileWrite $0 '  -Settings $$settings -User $$Account -Password $$password -Force -Description $\'Starts the BIGGEST local server again if it is not running.$\' | Out-Null$\r$\n'
  FileWrite $0 '$\r$\n'
  FileWrite $0 '# The password exists in the task store from here on. It is not written anywhere else.$\r$\n'
  FileWrite $0 'Remove-Variable password -ErrorAction SilentlyContinue$\r$\n'
  FileWrite $0 'Write-Host $\"provisioned: $$Account runs $\'$$Task$\' and $\'$$Task Watchdog$\' (limited token)$\"$\r$\n'
  FileClose $0
  ; The call itself goes through a small .cmd file the installer writes, for two reasons: a silent installer leaves
  ; nothing behind when this step fails (two acceptance runs could only say "the account was never created"), and
  ; nested quoting inside nsExec is exactly the kind of thing that fails quietly. The wrapper takes its exit code with
  ; it, and both are written beside the program so the acceptance run can print them.
  FileOpen $0 "$INSTDIR\provision.cmd" w
  FileWrite $0 '@echo off$\r$\n'
  ; The installer inherits its environment from whatever started it. When that is PowerShell 7, PSModulePath points at
  ; the 7 modules and Windows PowerShell 5.1 cannot load its own: "ConvertTo-SecureString ... the module could not be
  ; loaded", and every account cmdlet after it fails the same way. The 5.1 default path is set here so the script runs
  ; the same way whether a person double-clicked the installer or CI ran it silently.
  FileWrite $0 'set "PSModulePath=%ProgramFiles%\WindowsPowerShell\Modules;%SystemRoot%\System32\WindowsPowerShell\v1.0\Modules"$\r$\n'
  FileWrite $0 '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\provision-service-account.ps1" -InstallDir "$INSTDIR" -Exe "${AUTOSTART_EXE}" -Task "${AUTOSTART_TASK}" > "$INSTDIR\provision.log" 2>&1$\r$\n'
  FileWrite $0 'exit /b %ERRORLEVEL%$\r$\n'
  FileClose $0
  nsExec::ExecToStack '"$INSTDIR\provision.cmd"'
  Pop $2
  Pop $3
  FileOpen $0 "$INSTDIR\provision-exit.txt" w
  FileWrite $0 "exit=$2$\r$\n"
  FileWrite $0 "$3"
  FileClose $0

  Delete "$INSTDIR\provision-service-account.ps1"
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
