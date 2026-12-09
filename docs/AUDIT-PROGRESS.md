# Audit & repair progress (work in progress on top of v2.9.0)

## Done and verified (lint clean, 27 automated tests pass, admin production build passes)
- Workspace type errors fixed (API auth narrowing, store, admin); API tests wired (`pnpm test`).
- Branch bootstrap: `/v1/sync/bootstrap/start|page|complete` (keyset pages, snapshot cursor first, server-side count verification);
  legacy single-shot endpoint returns 426. Agent: `apps/branch-agent/src/bootstrap.ts` (resumable, transactional, idempotent). 5 tests incl. 21,000 variants.
- Pull drains the whole backlog each cycle.
- `ServerTable`: error handling, CSV formula-injection protection, uncapped chunked export with mismatch warning, selection reset, bulk confirm,
  Africa/Cairo day bounds, stable ORDER BY tie-breakers, relation search, custom filter `apply`.
- Server-side tables: offline quotas, attendance events, permission grants (+ inbox history), settings history, sync devices, staff.
- `VariantPicker` (database search by SKU/barcode/model, scanner Enter) replaces 1000-row dropdowns (5 forms + labels).
- Complete paged reads (`fetchAllPages`) for pending grants, role matrix, point rules, schedules, employees.

## Not done yet
Printing system (printer profiles, ESC/POS/TSPL/ZPL, invoice designer, raster Arabic, calibration, labels), scanner hardening,
UI/UX browser review (globals.css is minified; 8-10px fonts), Supabase integration/RLS tests, Playwright E2E, load tests, docs update.

## Needs real infrastructure to verify
New bootstrap endpoints against real Supabase; attendance table inner join vs RLS on `profiles`; all hardware printing.
