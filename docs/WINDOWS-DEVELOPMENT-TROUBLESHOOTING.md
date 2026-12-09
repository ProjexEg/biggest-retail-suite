# Windows development troubleshooting

This guide uses PowerShell commands one per line. It does not rely on PowerShell's `&&` operator.

## 1. Store `/account` route

`apps/store/src/app/account/page.tsx` is a Client Component. Its first line must be `'use client';`. Route metadata is defined in the Server Component at `apps/store/src/app/account/layout.tsx`.

After changing these files, from the repository root run:

```powershell
Remove-Item apps/store/.next -Recurse -Force -ErrorAction SilentlyContinue
pnpm --filter @suite/store lint
pnpm --filter @suite/store build
pnpm --filter @suite/store dev
```

The store listens on `http://localhost:3001/account`.

## 2. Repair Electron on Windows

The workspace explicitly allows the `electron` and `better-sqlite3` install scripts through `pnpm.onlyBuiltDependencies`. If Electron's downloaded binary or `dist` folder is incomplete, run these commands from the repository root:

```powershell
Remove-Item apps/branch-agent/node_modules/electron -Recurse -Force -ErrorAction SilentlyContinue
pnpm install --force
pnpm --filter @suite/branch-agent run repair:electron
pnpm --filter @suite/branch-agent run rebuild:native
pnpm --filter @suite/branch-agent exec electron --version
Test-Path apps/branch-agent/node_modules/electron/dist/electron.exe
pnpm --filter @suite/branch-agent run build
pnpm dev:branch
```

The `Test-Path` command should return `True`. If Electron still downloads a damaged archive, close all Node/Electron processes and clear only the Electron download cache, then run the repair command again:

```powershell
$electronCache = Join-Path $env:LOCALAPPDATA 'electron\Cache'
if (Test-Path $electronCache) { Remove-Item $electronCache -Recurse -Force }
pnpm --filter @suite/branch-agent run repair:electron
```

`pnpm dev:branch` now invokes `scripts/dev.cjs`, which builds TypeScript first and starts Electron only after a successful build. The Windows packaging command uses `scripts/package-win.cjs` and does not depend on shell command chaining.

## 3. Install PostgreSQL Client Tools (`pg_dump`)

Install PostgreSQL Command Line Tools for Windows (they are included with the official PostgreSQL Windows installer when that component is selected). Find the installed version's `bin` folder, commonly:

`C:\Program Files\PostgreSQL\17\bin`

Test the executable directly:

```powershell
$pgBin = 'C:\Program Files\PostgreSQL\17\bin'
Test-Path (Join-Path $pgBin 'pg_dump.exe')
& (Join-Path $pgBin 'pg_dump.exe') --version
```

To add the folder to the current PowerShell session and persist it for the current Windows user:

```powershell
$pgBin = 'C:\Program Files\PostgreSQL\17\bin'
$env:Path = "$pgBin;$env:Path"
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
if (($userPath -split ';') -notcontains $pgBin) {
  [Environment]::SetEnvironmentVariable('Path', "$userPath;$pgBin", 'User')
}
Get-Command pg_dump
pg_dump --version
```

Alternatively, set the exact executable path in the repository-root `.env` file. Quote paths containing spaces and prefer forward slashes:

```dotenv
PG_DUMP_PATH="C:/Program Files/PostgreSQL/17/bin/pg_dump.exe"
```

`apps/server-agent` searches `PATH` and common PostgreSQL installation directories on Windows. It reports an actionable error if it cannot find `pg_dump`; scheduled backup failures are logged and do not crash the HTTP server. After changing `.env` or `PATH`, restart Server Agent:

```powershell
pnpm --filter @suite/server-agent run build
pnpm dev:server
```

Once the service is running, request a test backup from an authenticated local PowerShell session (replace the token with the configured `SERVER_API_TOKEN`):

```powershell
$headers = @{ 'x-server-token' = 'YOUR_SERVER_API_TOKEN' }
Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:4399/admin/backup' -Headers $headers -ContentType 'application/json' -Body '{"label":"daily"}'
```

A successful response includes `ok: true`, the backup file name, size, and `encrypted: true`.

## 4. Admin dashboard modules

The dashboard imports all operational panels from `apps/admin/src/components/dashboard-panels.tsx`. This includes `Intake`, `Stock`, `Customers`, `Transfers`, `Sales`, `Returns`, `Orders`, `Branches`, `Quotas`, `Attendance`, `Shifts`, `Finance`, `Reports`, `Permissions`, and `Audit`. Attendance receives the loaded employee list rather than an empty array.

Run these checks from the repository root:

```powershell
pnpm --filter @suite/admin lint
pnpm --filter @suite/admin build
```

## 5. Full workspace verification

```powershell
pnpm install
pnpm --filter @suite/store lint
pnpm --filter @suite/admin lint
pnpm --filter @suite/branch-agent run build
pnpm --filter @suite/server-agent run build
pnpm verify:release
```

A successful TypeScript check confirms source-level type consistency. It does not replace a live Supabase/RLS test, an actual Windows Electron launch, or a successful PostgreSQL backup-and-restore drill.
