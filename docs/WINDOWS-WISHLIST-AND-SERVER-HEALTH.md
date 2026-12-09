# Windows: Wishlist build and Server Agent health

## Wishlist route build error

The wishlist page is a Client Component because it uses the store context and hooks. It must start with `'use client';` and must not export `metadata`. Route metadata is defined in `apps/store/src/app/wishlist/layout.tsx`, which remains a Server Component.

After updating the project, run from the repository root in PowerShell:

```powershell
Remove-Item apps/store/.next -Recurse -Force -ErrorAction SilentlyContinue
pnpm --filter @suite/store build
```

## Server Agent startup

This output means the HTTP service started successfully:

```text
Server Agent listening on 127.0.0.1:4399 (Africa/Cairo)
```

It does not prove that PostgreSQL is configured or that `pg_dump` backups work. Check health in a second PowerShell window:

```powershell
Invoke-RestMethod http://127.0.0.1:4399/health | ConvertTo-Json -Depth 6
```

Check `databaseConfigured`, `databaseOk`, and `backupTool.available` separately. If `backupTool.available` is false, install PostgreSQL Client Tools or set `PG_DUMP_PATH` in the root `.env`, then restart the Server Agent. A successful health response with `databaseConfigured: false` means the HTTP process is alive but no local PostgreSQL database is configured.

The backup endpoint is authenticated. Do not expose `SERVER_API_TOKEN` in browser code or commit `.env` files.
