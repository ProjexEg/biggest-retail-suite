<#
  The account the local server runs as, and the two scheduled tasks that start it.

  PostgreSQL refuses to start under an administrator token - it exits in about forty milliseconds with
  "execution of PostgreSQL by a user with administrative permissions is not permitted" - and a scheduled task registered
  as SYSTEM runs with the highest token there is. So the machine's own database could never have started on a shop PC:
  the program came up, served its screen, and had no database behind it.

  The fix is a dedicated standard local account: the tasks run as that account, the program runs unelevated, and
  PostgreSQL starts. The password is generated here, handed to Windows' own task store (which keeps it encrypted with
  the machine key), and never written to a file or a log.

    powershell -NoProfile -ExecutionPolicy Bypass -File provision-service-account.ps1 `
      -InstallDir 'C:\Program Files\BIGGEST Local Server' -Exe 'BIGGEST Local Server.exe' -Task 'BIGGEST Local Server'
#>
param(
  [Parameter(Mandatory = $true)][string]$InstallDir,
  [Parameter(Mandatory = $true)][string]$Exe,
  [Parameter(Mandatory = $true)][string]$Task,
  [string]$Account = 'BIGGEST-SRV'
)
$ErrorActionPreference = 'Stop'

function New-ServicePassword {
  # No quotes, no backslash, no space: the password travels through schtasks and through the task store, and an
  # escaping bug there would show up as "the machine stopped starting" months later.
  $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#%*-_=+'
  $bytes = New-Object 'byte[]' 28
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  -join ($bytes | ForEach-Object { $alphabet[$_ % $alphabet.Length] })
}

$exePath = Join-Path $InstallDir $Exe
if (-not (Test-Path $exePath)) { throw "the program is not where the installer says: $exePath" }

# A fresh password every install: an upgrade has no way to know the old one, and resetting it is cheaper than a
# credential the installer has to keep somewhere.
$password = New-ServicePassword
$secure = ConvertTo-SecureString $password -AsPlainText -Force

$existing = Get-LocalUser -Name $Account -ErrorAction SilentlyContinue
if ($existing) {
  Set-LocalUser -Name $Account -Password $secure -PasswordNeverExpires $true
} else {
  New-LocalUser -Name $Account -Password $secure -PasswordNeverExpires -AccountNeverExpires -UserMayNotChangePassword `
    -Description 'BIGGEST local server: runs the shop database and the sync. Standard user on purpose.' | Out-Null
}
# Standard, never an administrator: an administrator token is exactly what PostgreSQL refuses.
try {
  $adminGroup = Get-LocalGroup -SID 'S-1-5-32-544' -ErrorAction Stop
  Remove-LocalGroupMember -Group $adminGroup -Member $Account -ErrorAction SilentlyContinue
} catch { }
try { Add-LocalGroupMember -Group (Get-LocalGroup -SID 'S-1-5-32-545') -Member $Account -ErrorAction SilentlyContinue } catch { }

# "Log on as a batch job", which is what a scheduled task with a stored password needs. Written through secedit
# because there is no PowerShell cmdlet for a user right, and the existing list has to be kept, not replaced.
$sid = (Get-LocalUser -Name $Account).SID.Value
$inf = Join-Path $env:TEMP 'biggest-secpol.inf'
$db = Join-Path $env:TEMP 'biggest-secpol.sdb'
secedit /export /cfg $inf /quiet | Out-Null
$lines = Get-Content $inf
$right = $lines | Where-Object { $_ -match '^SeBatchLogonRight' }
if ($right) {
  if ($right -notmatch [regex]::Escape($sid)) {
    $lines = $lines | ForEach-Object {
      if ($_ -match '^SeBatchLogonRight') { "$_,$sid" } else { $_ }
    }
  }
} else {
  $lines = $lines + "SeBatchLogonRight = *$sid"
}
Set-Content -Path $inf -Value $lines -Encoding Unicode
secedit /configure /db $db /cfg $inf /areas USER_RIGHTS /quiet | Out-Null
Remove-Item $inf, $db -ErrorAction SilentlyContinue

$principal = New-ScheduledTaskPrincipal -UserId $Account -LogonType Password -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero)

# The boot task: at startup, no window, no user signed in.
$boot = New-ScheduledTask -Action (New-ScheduledTaskAction -Execute $exePath -Argument '--background' -WorkingDirectory $InstallDir) `
  -Trigger (New-ScheduledTaskTrigger -AtStartup) -Principal $principal -Settings $settings `
  -Description 'Starts the BIGGEST local server at boot.'
Register-ScheduledTask -TaskName $Task -InputObject $boot -User $Account -Password $password -Force | Out-Null

# The watchdog: every two minutes, start it only if it is not running.
$watchdog = Join-Path $InstallDir 'server-watchdog.cmd'
$watchAction = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$watchdog`"" -WorkingDirectory $InstallDir
$repeat = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 2) `
  -RepetitionDuration ([TimeSpan]::MaxValue)
Register-ScheduledTask -TaskName "$Task Watchdog" -Action $watchAction -Trigger $repeat -Principal $principal `
  -Settings $settings -User $Account -Password $password -Force -Description 'Starts the BIGGEST local server again if it is not running.' | Out-Null

# The password exists in the task store from here on. It is not written anywhere else.
Remove-Variable password -ErrorAction SilentlyContinue
Write-Host "provisioned: $Account runs '$Task' and '$Task Watchdog' (limited token)"
