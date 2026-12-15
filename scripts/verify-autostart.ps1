<#
  Proves the "runs by itself, no window, comes back when it dies" promise on a Windows runner.
  Installer-agnostic: pass the installer and the task name, and it does the rest.

    pwsh -File scripts/verify-autostart.ps1 -Installer "apps/server-agent/release/Retail.Suite.Local.Server.Setup.1.0.0.exe" -Task "BIGGEST Local Server" -Exe "BIGGEST Local Server.exe" -Health "http://127.0.0.1:4399/health"
#>
param(
  [Parameter(Mandatory = $true)][string]$Installer,
  [Parameter(Mandatory = $true)][string]$Task,
  [Parameter(Mandatory = $true)][string]$Exe,
  [string]$Health = 'http://127.0.0.1:4399/health'
)
$ErrorActionPreference = 'Stop'
$failed = @()
function Check($name, $condition, $detail) {
  if ($condition) { Write-Host "ok    $name$($detail ? ": $detail" : '')" }
  else { Write-Host "FAIL  $name$($detail ? ": $detail" : '')"; $script:failed += $name }
}
function TaskExists($name) { return [bool](schtasks /Query /TN $name 2>$null) }
function ServerProcess { return Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($Exe)) -ErrorAction SilentlyContinue }
function HealthOk { try { return (Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 $Health).StatusCode -eq 200 } catch { return $false } }

# 1. install silently, the way a shop PC gets it
Start-Process -FilePath $Installer -ArgumentList '/S' -Wait
Start-Sleep -Seconds 15
Check 'boot task registered' (TaskExists $Task)
Check 'watchdog task registered' (TaskExists "$Task Watchdog")

# 2. the boot task starts it, with no window and nobody signed in
schtasks /Run /TN $Task | Out-Null
Start-Sleep -Seconds 25
$proc = ServerProcess
Check 'process running after the task started it' ([bool]$proc) ($proc ? "pid $($proc.Id)" : 'not running')
if ($proc) {
  $visible = @($proc | Where-Object { $_.MainWindowHandle -ne 0 })
  Check 'no visible window' ($visible.Count -eq 0) "$($visible.Count) window(s)"
}
Check '/health answers' (HealthOk)

# 3. kill it and let the watchdog bring it back
if ($proc) { $proc | Stop-Process -Force }
Start-Sleep -Seconds 150
$back = ServerProcess
Check 'watchdog restarted it after a kill' ([bool]$back) ($back ? "pid $($back.Id)" : 'did not come back')
Check '/health answers after the restart' (HealthOk)

# 4. uninstall leaves nothing behind
$dir = Join-Path $env:ProgramFiles ((Get-Item $Installer).VersionInfo.ProductName)
$uninstaller = Get-ChildItem (Join-Path $env:ProgramFiles '*') -Directory -ErrorAction SilentlyContinue |
  ForEach-Object { Get-ChildItem $_.FullName -Filter 'Uninstall*.exe' -ErrorAction SilentlyContinue } | Select-Object -First 1
if ($uninstaller) {
  Start-Process -FilePath $uninstaller.FullName -ArgumentList '/S' -Wait
  Start-Sleep -Seconds 15
} else { Check 'uninstaller found' $false }
Check 'boot task removed' (-not (TaskExists $Task))
Check 'watchdog task removed' (-not (TaskExists "$Task Watchdog"))
Check 'process stopped' (-not (ServerProcess))
Check 'program folder removed' (-not (Get-ChildItem $env:ProgramFiles -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'BIGGEST Local Server*' }))

if ($failed.Count) { Write-Host "AUTOSTART CHECK FAILED: $($failed -join ', ')"; exit 1 }
Write-Host 'AUTOSTART CHECK PASSED'
