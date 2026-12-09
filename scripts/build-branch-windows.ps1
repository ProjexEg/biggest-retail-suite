$ErrorActionPreference = 'Stop'
if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) { throw 'Install Node.js 22 and enable Corepack first.' }
Set-Location (Join-Path $PSScriptRoot '..')
pnpm install --filter @suite/branch-agent...
pnpm --filter @suite/branch-agent package:win
Write-Host 'Installer output is under apps/branch-agent/release. Sign the installer before production deployment.'
