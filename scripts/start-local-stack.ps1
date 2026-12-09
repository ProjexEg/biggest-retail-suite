$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
if (!(Test-Path '.env')) { Copy-Item '.env.example' '.env'; Write-Warning 'The root .env is only for Branch Agent and Server Agent. It does not configure Admin, Store or the Worker.' }
Write-Host 'Configure these app-specific files before starting:' -ForegroundColor Cyan
Write-Host '  apps/admin/.env.local  (Supabase URL + Publishable/anon public key)'
Write-Host '  apps/store/.env.local  (API URL + real public store domain/social profiles)'
Write-Host '  apps/api/.dev.vars     (server-only Supabase service key + API settings)'
Write-Host '  .env                   (Branch Agent and Server Agent local settings)'
Write-Host ''
Write-Host 'Start each service in a separate terminal:'
Write-Host 'pnpm dev:api'
Write-Host 'pnpm dev:admin'
Write-Host 'pnpm dev:store'
Write-Host 'pnpm dev:branch'
Write-Host 'pnpm dev:server'
