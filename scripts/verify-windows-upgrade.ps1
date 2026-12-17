param(
  [Parameter(Mandatory)][ValidateSet('branch', 'server')][string]$App,
  [Parameter(Mandatory)][string]$Installer
)
$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
if ($App -eq 'branch') {
  $name = 'Retail Suite Branch'
  $previousTag = 'branch-agent-v2.9.2'
} else {
  $name = 'BIGGEST Local Server'
  $previousTag = 'server-agent-v2.5.7'
}
$dir = Join-Path $env:ProgramFiles $name
$installerPath = (Resolve-Path $Installer).Path
function Invoke-Setup([string]$File) {
  $p = Start-Process -FilePath $File -ArgumentList '/S' -WorkingDirectory $env:RUNNER_TEMP -PassThru
  if (-not $p.WaitForExit(120000)) { try { $p.Kill() } catch {}; throw "Setup timed out: $File" }
  if ($p.ExitCode -ne 0) { throw "Setup failed ($($p.ExitCode)): $File" }
}

try {
  $prevDir = Join-Path $env:RUNNER_TEMP "$App-previous-installer"
  New-Item -ItemType Directory -Force -Path $prevDir | Out-Null
  gh release download $previousTag --pattern '*Setup*.exe' --dir $prevDir --clobber
  if ($LASTEXITCODE -ne 0) { throw "Cannot download previous installer: $previousTag" }
  $previous = @(Get-ChildItem $prevDir -File -Filter '*.exe')
  if ($previous.Count -ne 1) { throw "Expected one previous installer: $previousTag" }
  Invoke-Setup $previous[0].FullName
  if (-not (Test-Path (Join-Path $dir "$name.exe"))) { throw "Previous executable missing: $dir" }
  Invoke-Setup $installerPath
  $exe = Join-Path $dir "$name.exe"
  if (-not (Test-Path $exe)) { throw "Executable missing: $exe" }
  Add-Type -AssemblyName System.Drawing
  $icon = [System.Drawing.Icon]::ExtractAssociatedIcon($exe)
  if (-not $icon) { throw "Executable icon missing: $exe" }
  Write-Host "Executable and embedded icon OK ($($icon.Width)x$($icon.Height))"
  $icon.Dispose()

  if ($App -eq 'branch') {
    if (-not (Test-Path (Join-Path $dir 'resources\app.asar'))) { throw 'Packaged app.asar missing' }
  } else {
    $migrations = Join-Path $dir 'resources\supabase\migrations'
    $sourceMigrations = @(Get-ChildItem (Join-Path $root 'supabase\migrations') -File -Filter '*.sql')
    if (-not $sourceMigrations.Count) { throw 'Source migrations missing' }
    foreach ($source in $sourceMigrations) {
      $file = Join-Path $migrations $source.Name
      if (-not (Test-Path $file -PathType Leaf)) { throw "Packaged migration missing: $($source.Name)" }
      if ((Get-FileHash $file).Hash -ne (Get-FileHash $source.FullName).Hash) { throw "Packaged migration differs: $($source.Name)" }
    }
    Write-Host "All $($sourceMigrations.Count) source migrations match the installed files"
  }
} finally {
  if (Test-Path $dir) {
    $uninstaller = Get-ChildItem $dir -File -Filter 'Uninstall*.exe' | Select-Object -First 1
    if (-not $uninstaller) { throw "Uninstaller missing: $dir" }
    if ($App -eq 'branch') { Get-Process -Name $name -ErrorAction SilentlyContinue | Stop-Process -Force }
    Invoke-Setup $uninstaller.FullName
    $deadline = (Get-Date).AddSeconds(75)
    while ((Test-Path $dir) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 2 }
    if (Test-Path $dir) { throw "Uninstall left behind $dir" }
    Write-Host 'Uninstall removed the install directory'
  }
}
