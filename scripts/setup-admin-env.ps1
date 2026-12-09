$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$AdminDir = Join-Path $Root 'apps\admin'
$Template = Join-Path $AdminDir '.env.local.example'
$Target = Join-Path $AdminDir '.env.local'

Write-Host 'BIGGEST · Supabase Admin Setup' -ForegroundColor Cyan
Write-Host 'Get these values from Supabase Dashboard > Project Settings > API.'
Write-Host 'Use a Publishable key (sb_publishable_...) or legacy anon public key.'
Write-Host 'Never paste a service_role or secret key here.' -ForegroundColor Yellow

$ProjectUrl = Read-Host 'Supabase Project URL (https://xxxx.supabase.co)'
$PublicKey = Read-Host 'Supabase Publishable key (or legacy anon public key)'
$ApiUrl = Read-Host 'Cloudflare Worker API URL [http://localhost:8787]'
if ([string]::IsNullOrWhiteSpace($ProjectUrl) -or [string]::IsNullOrWhiteSpace($PublicKey)) {
  throw 'Project URL and public key are required.'
}
try { $parsed = [uri]$ProjectUrl } catch { throw 'The Supabase Project URL is not valid.' }
if ($parsed.Scheme -notin @('https','http') -or $parsed.Host -notmatch 'supabase\.co$') {
  throw 'Use the full Supabase project URL ending with supabase.co.'
}
if ($PublicKey -match 'service_role|sb_secret_') { throw 'Do not use a service_role or secret key in the Admin app.' }
if ([string]::IsNullOrWhiteSpace($ApiUrl)) { $ApiUrl = 'http://localhost:8787' }
$KeyName = if ($PublicKey.StartsWith('sb_publishable_')) { 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY' } else { 'NEXT_PUBLIC_SUPABASE_ANON_KEY' }
$content = @"
NEXT_PUBLIC_SUPABASE_URL=$ProjectUrl
$KeyName=$PublicKey
NEXT_PUBLIC_API_URL=$ApiUrl
"@
Set-Content -Path $Target -Value $content -Encoding utf8
Write-Host "Created: $Target" -ForegroundColor Green
Write-Host 'Next: apply SQL migrations 0001 through 0014, enable Email auth, then restart pnpm dev:admin.' -ForegroundColor Cyan
