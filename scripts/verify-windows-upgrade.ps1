param(
  [Parameter(Mandatory)][ValidateSet('branch', 'server')][string]$App,
  [Parameter(Mandatory)][string]$Installer
)
$ErrorActionPreference = 'Stop'
$root = (Get-Location).Path
if ($App -eq 'branch') {
  $name = 'Retail Suite Branch'
  $tagPrefix = 'branch-agent-v'
} else {
  $name = 'BIGGEST Local Server'
  $tagPrefix = 'server-agent-v'
}
# The previous installer is whatever the newest release for this program actually carries, not a tag written here by
# hand: a hardcoded tag breaks the check the moment that release is deleted, and the failure then looks like a broken
# installer rather than a missing download.
$previousTag = $null
# The tag this build will publish as, derived from the installer it was given: "previous" must be a different version,
# or the check installs the new build over itself and proves a reinstall instead of an upgrade.
$builtVersion = ([regex]::Match((Split-Path $Installer -Leaf), 'Setup\.(\d+\.\d+\.\d+)\.exe')).Groups[1].Value
$currentTag = if ($builtVersion) { "$tagPrefix$builtVersion" } else { '' }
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
  $candidates = @(gh release list --limit 60 --json tagName --jq '.[].tagName' | Where-Object { $_ -like "$tagPrefix*" })
  foreach ($candidate in $candidates) {
    if ($currentTag -and $candidate -like "$currentTag*") { continue }
    gh release download $candidate --pattern '*Setup*.exe' --dir $prevDir --clobber 2>$null
    if ($LASTEXITCODE -eq 0) { $previousTag = $candidate; break }
  }
  if (-not $previousTag) { throw "Cannot download previous installer: no release matching $tagPrefix carries a Setup exe" }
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
    # USB printing runs this script through powershell.exe, which cannot read inside app.asar: it has to be a real file
    # beside the executable. Without it every print on an installed copy fails with SPOOLER_FAILED. The check used to sit
    # in the server branch below, so the branch installer - the one that actually prints - was never checked at all.
    $rawPrint = Join-Path $dir 'resources\scripts\raw-print.ps1'
    if (-not (Test-Path $rawPrint -PathType Leaf)) { throw "Print script missing from the installed copy: $rawPrint" }
    Write-Host 'Print script shipped beside the executable'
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
    # A silent uninstall must keep the branch's data: that is the default answer to the uninstaller's question, and the
    # path an upgrade takes. A marker file in the data folder proves the folder was not deleted.
    $dataDir = Join-Path $env:ProgramData 'RetailSuite\Branch'
    $marker = Join-Path $dataDir 'uninstall-marker.txt'
    if ($App -eq 'branch') {
      New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
      Set-Content -Path $marker -Value 'kept across uninstall' -NoNewline
    }
    Invoke-Setup $uninstaller.FullName
    $deadline = (Get-Date).AddSeconds(75)
    while ((Test-Path $dir) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 2 }
    if (Test-Path $dir) { throw "Uninstall left behind $dir" }
    Write-Host 'Uninstall removed the install directory'
    if ($App -eq 'branch') {
      if (-not (Test-Path $marker -PathType Leaf)) { throw "Uninstall deleted the branch data folder: $dataDir" }
      Write-Host 'Uninstall kept the branch data folder'
      Remove-Item $marker -Force -ErrorAction SilentlyContinue
    }
  }
}
