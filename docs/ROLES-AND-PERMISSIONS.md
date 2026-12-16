# Roles, permissions, and what a screen is worth

Eight roles: `super_admin`, `admin`, `branch_manager`, `stock_keeper`, `accountant`, `cashier`, `server_operator`,
`online_manager`. Permissions are rows in `role_permissions` (per company, per role) and are read by
`has_permission(text)`. A role can also carry a custom role (`role_permission_sets`).

## The two layers

1. **The database.** Table grants and RLS policies decide what rows a role can read; `security definer` functions decide
   what it can do, and each one checks the role or the permission before it reads the row it is about.
2. **The console.** The navigation is a table of role strings in `apps/admin/src/components/dashboard.tsx`. It is a
   convenience, not a protection: a screen hidden there is still reachable through the function it calls, and a screen
   shown there can still be refused by the server.

Measured on the live database, one role at a time, with that role's own session:

| | sales rows | customers | expenses | audit | shifts |
|---|---|---|---|---|---|
| super_admin / admin | 1296 | 195 | 88 | 1125 | 136 |
| branch_manager (Cairo) | 323 | 131 | 0 | 0 | 45 |
| stock_keeper (Alexandria) | 333 (was 1296 before the narrowing) | 134 (was 195) | 0 | 0 | 45 |
| accountant | all | all | 88 | 1125 | 136 |
| online_manager | 0 | 195 | 0 | 0 | 0 |

Writes are refused at the table for every role tested — `profiles`, `sales`, `cash_shifts`, `role_permissions`,
`expenses`, `audit_logs`, `supplier_returns`, `stock_movements` all answer `403 permission denied` to a direct update,
including an attempt by a branch manager to promote their own profile. The one writable table is `customers`, which RLS
then narrows to the rows the role can see.

## What each role can open in the console

| Role | Screens |
|---|---|
| super_admin, admin | everything |
| branch_manager | stock and balances, transfers, sales, returns, attendance, reports, security |
| stock_keeper | overview, models, labels, intake, stock, transfers, purchasing, attendance, security |
| accountant | sales, online orders, cashier shifts, cashboxes and expenses, reports, activity log |
| online_manager | overview, online orders, storefront, security |
| cashier | none — the console says so and points at the till |
| server_operator | none — their five `server.*` permissions belong to the local server program, not this console |

A role with no screens is told so in Arabic rather than being shown a dashboard. That matters: before the fix, a server
operator saw «قطع في المخزون 0» — zeroes for stock their account is forbidden to read, which reads as fact.

## Known mismatches to settle

- `sales.return` and `customers.manage` on the cashier reach no screen in this console; the till is where a cashier
  works. Confirm the till's returns path enforces the same guards as `post_sale_return` (the till already refuses a
  return on a voided invoice with its own message).
- `reports.view` is granted to the branch manager and the online manager; the branch manager now has the reports screen,
  the online manager does not.
- `orders.manage` is granted to the branch manager, who has no orders screen. The visibility of online orders by branch
  is deliberately unchanged and is the owner's decision, not a bug to fix quietly.

## Test accounts

QA accounts exist for admin, branch manager (three branches), stock keeper, online manager, accountant, cashier and
server operator, all named with a `TESTDATA-12` or `اختبار —` marker so they can be told apart from staff. Their
passwords are not stored in this repository and must not be written into any document, report or ticket.
