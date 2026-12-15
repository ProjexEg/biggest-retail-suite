<#
  Proves the promise on a Windows runner: the server starts by itself with nobody signed in, shows no
  window, answers on its port, comes back when killed, and leaves nothing behind on uninstall.
  Installer-agnostic: pass the installer, the task name and the exe name.

    pwsh -File scripts/verify-autostart.ps1 -Installer <setup.exe> -Task "BIGGEST Local Server" `
      -Exe "BIGGEST Local Server.exe" -Dir "$env:ProgramFiles\BIGGEST Local Server"
#>
param(
  [Parameter(Mandatory = $true)][string]$Installer,
  [Parameter(Mandatory = $true)][string]$Task,
  [Parameter(Mandatory = $true)][string]$Exe,
  [string]$Dir = "$env:ProgramFiles\BIGGEST Local Server",
  [string]$Health = 'http://127.0.0.1:4399/health',
  [int]$WatchdogWaitSeconds = 170
)
$ErrorActionPreference = 'Stop'
$script:failed = @()
function Check($name, $condition, $detail) {
  if ($condition) { Write-Host "ok    $name$(if ($detail) { ": $detail" })" }
  else { Write-Host "FAIL  $name$(if ($detail) { ": $detail" })"; $script:failed += $name }
}
function TaskExists($name) { schtasks /Query /TN $name 2>$null | Out-Null; return $LASTEXITCODE -eq 0 }
function ServerProcess { Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($Exe)) -ErrorAction SilentlyContinue }
function HealthOk { try { return (Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 $Health).StatusCode -eq 200 } catch { return $false } }

# 0. nothing left over from an earlier run
Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($Exe)) -ErrorAction SilentlyContinue | Stop-Process -Force

# 1. install silently, the way a shop PC gets it
Write-Host "installing $Installer"
Start-Process -FilePath $Installer -ArgumentList '/S' -Wait
Start-Sleep -Seconds 15
Check 'boot task registered' (TaskExists $Task)
Check 'watchdog task registered' (TaskExists "$Task Watchdog")
$bootTask = schtasks /Query /TN $Task /V /FO LIST 2>$null | Out-String
Check 'boot task runs as SYSTEM' ($bootTask -match 'SYSTEM') (($bootTask -split "`n" | Where-Object { $_ -match 'Run As User|User Name' }) -join ' ')

# 2. the task starts it, with no window
schtasks /Run /TN $Task | Out-Null
Start-Sleep -Seconds 30
$proc = @(ServerProcess)
Check 'process running after the task started it' ($proc.Count -ge 1) $(if ($proc.Count) { "pid $($proc[0].Id)" } else { 'not running' })
if ($proc.Count) {
  $visible = @($proc | Where-Object { $_.MainWindowHandle -ne 0 })
  Check 'no visible window' ($visible.Count -eq 0) "$($visible.Count) window(s) with a handle"
}
Check '/health answers' (HealthOk) $Health
$log = Join-Path $env:PROGRAMDATA 'BIGGEST\server-agent\server-agent.log'
Check 'the program wrote its log file' (Test-Path $log) $log

# 3. kill it; the watchdog brings it back
$proc | Stop-Process -Force
Write-Host "killed the server, waiting up to $WatchdogWaitSeconds s for the watchdog"
$deadline = (Get-Date).AddSeconds($WatchdogWaitSeconds)
while ((Get-Date) -lt $deadline -and -not (ServerProcess)) { Start-Sleep -Seconds 5 }
$back = @(ServerProcess)
Check 'watchdog restarted it after a kill' ($back.Count -ge 1) $(if ($back.Count) { "pid $($back[0].Id)" } else { 'did not come back' })
Check '/health answers after the restart' (HealthOk) $Health

# 4. uninstall leaves nothing behind
$uninstaller = Get-ChildItem $Dir -Filter 'Uninstall*.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($uninstaller) {
  Start-Process -FilePath $uninstaller.FullName -ArgumentList '/S' -Wait
  Start-Sleep -Seconds 20
} else { Check 'uninstaller present' $false $Dir }
Check 'boot task removed' (-not (TaskExists $Task))
Check 'watchdog task removed' (-not (TaskExists "$Task Watchdog"))
Check 'process stopped' (@(ServerProcess).Count -eq 0)
Check 'program folder removed' (-not (Test-Path $Dir)) $Dir
Check 'watchdog script removed' (-not (Test-Path (Join-Path $Dir 'server-watchdog.cmd')))

if ($script:failed.Count) { Write-Host "AUTOSTART CHECK FAILED: $($script:failed -join ', ')"; exit 1 }
Write-Host 'AUTOSTART CHECK PASSED'
