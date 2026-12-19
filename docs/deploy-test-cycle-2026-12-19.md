# Post-deploy test cycle — 19 December 2026

Published build under test: admin `إصدار 239e993-202612192123` (footer of the console), store served the same commit.
Database: the live project, with 0271 and 0272 applied (applied 23:18 Cairo, before this cycle started).
Read-only checks only. No code was changed and nothing was written to the database.

Each row: the screen, what was done, what the screen showed, the independent number, the query behind it, verdict.

| # | Screen | Action | Screen number | Independent number | Query | Verdict |
|---|--------|--------|---------------|--------------------|-------|---------|
| 1 | Console footer | opened the console | `239e993-202612192123` | commit `239e99375` built 21:23 UTC | — | the published build is the pushed commit |
| 2 | Sign-in | expired session (expired token + invalid refresh token) then reload | login form within ~10 s | — | — | no hang; the 6 s watchdog in `dashboard.tsx` does its job |
| 3 | Overview, 30 days, all branches | compared gross to base rows | 842,661 EGP · 526 invoices | 830,871 EGP · 519 invoices in `sales` (status posted) + 11,790 EGP · 7 orders in `online_orders` (status fulfilled) | `select total_minor from sales where company_id=… and status='posted' and occurred_at in [2026-11-20, 2026-12-20)` and the same over `online_orders where status='fulfilled'` | matches exactly: the console reads `sales_unified`, which is exactly those two sets |
| 4 | Overview, 30 days | compared returns to return lines | 52,625 EGP | 52,625 EGP over 64 returns | `sum(return_lines.refund_minor)` over returns created in the window, joined to sales for the company | matches |
| 5 | Overview, 30 days | net | 790,036 EGP | 842,661 − 52,625 = 790,036 | — | matches |
| 6 | Returns and exchange | compared the refund column, first 25 documents | RET-MXTRDC63-KLCX 480 · RET-SEED-0003 1,135 · RET-SEED-0002 1,135 · RET-SEED-0001 905 · RT-0058 1,120 … | same amounts from `sum(return_lines.refund_minor)` per document | `returns?select=document_no,return_lines(refund_minor)` ordered by created_at desc | matches; 0271's per-line refund is what the screen shows |
| 7 | Attendance, December 2026 | compared worked days per employee to distinct clock-in days | green+blue+red = 8, 8, 9, 9 for the four employees with activity | 8, 8, 9, 9 distinct Cairo days with a `clock_in` | `attendance_events` in the month grouped by employee and Cairo date | matches; 0272's per-day counting is live and correct |

## Notes, not defects

- The online-orders card shows `11,790 EGP` with the caption `163 طلب · المدفوع المؤكد 70,460 EGP`. The 11,790 is the revenue of the **7 fulfilled** orders (the part inside net sales); the 163 is every order in the window regardless of status. Both numbers are right, but read together they invite the wrong conclusion (163 orders earning 72 EGP each). Worth rewording the caption; nothing is wrong with the arithmetic.
- The returns list orders documents with the same timestamp differently from `order by created_at desc` (ties), so page 1 shows a different tie order. Cosmetic.
- `المدفوع المؤكد 70,460` counts orders with `payment_status = 'paid'` in the window without excluding cancelled ones. On today's data no paid order is cancelled (0), so the number is right; on other data it could include a cancelled order that was paid and refunded.

## Batch 2 — cashier shifts (screen: ورديات الكاشير)

Recomputed the expected drawer for the five most recent closed shifts from the base tables, with the rule 0271 now
uses: opening cash + the branch's cash sales in the window + cash in - cash out (refunds, expenses, transfers out).

| Shift | Opening | Stored expected | Recomputed | Difference | Reading |
|-------|---------|-----------------|------------|------------|---------|
| Cairo 19/12 03:09-03:16 | 500 | -42,135 | -42,135 | 0 | 42,635 of expenses and refunds were booked into the Cairo cashbox inside those seven minutes and no cash sale was rung; the arithmetic is right, the negative drawer comes from the fixture data |
| Tanta 17/12 17:40-17:40 | 0 | 0 | 0 | 0 | - |
| Tanta 08/12 09:55-22:05 | 2,000 | 5,770 | 5,770 | 0 | - |
| Alexandria 08/12 09:55-22:05 | 2,000 | 8,153 | 7,303 | 850 | the stored expected leaves out 850 of movements that carry a `created_at` inside the window, and the row's variance is 0 |
| Cairo 08/12 09:55-22:05 | 2,000 | 7,495 | 6,675 | 820 | same shape, 820 |

The two 08/12 rows carry a stored expected and a stored actual that are equal, so their variance reads 0, and the
movements inside their window were never counted. Either those rows were written by the seed with a hand-computed
expected, or a movement was booked with a `created_at` inside an already-closed window. The screen cannot tell the
difference, and neither could this check; it needs the seed or the movement writer, not a change to the close.

Notes, not defects:
- The shifts screen took more than ten seconds to load and showed the slow-query notice before the rows arrived. Worth
  timing; nothing was wrong with the rows once they came.
- `close_cash_shift` in the local database `p270` still carries the old `device_id` filter, so that database predates
  0271. Local comparisons must re-apply 0271 and 0272 first.

## Batch 3 — cashbox balances (screen: الخزائن والمصروفات, the balances table)

Compared `admin_cashbox_balances` against the movements table itself, with the function's own sign rule
(opening, sale, income, transfer_in and closing_adjustment add; everything else subtracts), over all 610 movements.

| Cashbox | Balance on screen | Recomputed | Movements on screen | Movements counted | Verdict |
|---------|-------------------|------------|---------------------|-------------------|---------|
| Alexandria | 350,947 | 350,947 | 131 | 131 | matches |
| Cairo | 299,689.50 | 299,689.50 | 200 | 200 | matches |
| Online store | 24,060 | 24,060 | 117 | 117 | matches |
| Tanta | 342,217 | 342,217 | 132 | 132 | matches |
| Main (closed branch) | -43,230 | -43,230 | 30 | 30 | matches |

All five agree to the piaster, and so do the movement counts. The main cashbox's balance is negative, which is a data
state on a closed branch rather than an arithmetic problem.

## Batch 4 — stock and transfers

| Screen | Number on screen | Independent number | Query | Verdict |
|--------|------------------|--------------------|-------|---------|
| Overview, pieces in stock (all locations) | 30,580 | 30,580 | sum of `stock_balances.on_hand` over all 2,883 balance rows, paged 1,000 at a time | matches |
| Transfers and exchanges | "عرض 1-25 من 31" | 31 rows in `transfers`, 407 in `transfer_lines` | `count=exact` on both tables | matches |

The transfers list renders its rows, states and the send/receive counts per document without an error; the pieces sent
and received per document were not summed across all 31 documents, so only the count is verified.

## Batch 5 — a second role and the reports screen

Signed in as the stock keeper (`amr.gamal@biggest-eg.com`, role stock_keeper). The console scopes itself: no finance,
no settings, no branches, no staff screens in the navigation.

| Screen | Number on screen | Independent number | Verdict |
|--------|------------------|--------------------|---------|
| Reports and analytics, super admin, 30 days, all branches | net 790,036 · 526 invoices · returns 52,625 | the overview screen shows the same three, and both match the base tables (batch 1) | the two screens agree with each other and with the tables |
| Reports, profit | 372,939 with "cost recorded for 100% of lines" | net after expenses 33,574 = 372,939 - 339,365 | the subtraction is right; the profit itself was not recomputed from `sale_lines` |

## Defect found in batch 5 (copy, not arithmetic)

**Overview, stock card, for a branch-scoped role.** As the stock keeper the card reads
«قطع في المخزون (كل المواقع) · 2,383» with the caption «المخازن والفروع والمتجر، لا المتجر وحده». The same card for the
super admin reads 30,580. `admin_overview_stats` scopes the stock query to the caller's branch whenever the caller is not
an admin, so 2,383 is that one branch, not every location. The card already has a special case for `online_manager`
(«قطع متاحة أونلاين»), so the branch-scoped roles need their own wording; the number itself is right for its scope.

Suggested: a copy change in `apps/admin/src/components/overview-panel.tsx` only. No migration.

## Batch 6 — online orders, catalogue, the online role

| Screen | Number on screen | Independent number | Verdict |
|--------|------------------|--------------------|---------|
| Online orders | "عرض 1-25 من 189" | 189 rows in `online_orders` | matches |
| Overview, new customers | 566 | 566 rows in `customers` | matches |
| Models and products | "عرض 1-24 من 372" | 372 rows in `models` | matches |
| Overview as the online manager | "قطع متاحة أونلاين 6,440 · 0 نافد" | sum of `stock_balances.available_quantity` on the online location = 6,440, with 0 rows at or below zero | matches |

The online manager's navigation is scoped to selling, orders, the storefront, reports and approvals; no catalogue, no
branches, no finance. The "104 منخفض" on that card depends on the low-stock threshold setting, which this check did not
read, so only the available figure and the zero count are verified.

## Defect found in batch 6 (copy, not arithmetic)

**Overview, online orders by status.** The status list renders `returned: 1` in English among the Arabic labels. The
label map in `apps/admin/src/components/overview-panel.tsx` line 15 (`ORDER_LABELS`) has pending, confirmed, preparing,
shipped, fulfilled and cancelled, and no entry for `returned`, so the raw database value is shown. The orders screen
itself labels the same state «مرتجع» correctly.

Suggested: add `returned: 'مرتجع'` to `ORDER_LABELS`. One line in one file, no migration.

## Could not verify

The cashier role. The vault's `karim.elshazly@biggest-eg.com` login is rejected by the live sign-in
(«البريد الإلكتروني أو كلمة المرور غير صحيحة»), and no readable source maps an account email to a role, so a cashier
session was not opened. Everything the cashier screens show is unverified.

## The two copy defects are fixed

Commit `915f91dc4` (one file, `apps/admin/src/components/overview-panel.tsx`, two lines):

- the stock card's title follows the caller's scope: «قطع في المخزون (كل المواقع)» for super_admin, admin and
  accountant, «قطع في المخزون (فرعك)» for every branch-scoped role. The caption below it still names the warehouses,
  branches and the store, which is the company-wide wording; left as it was because the approved change was the title.
- `ORDER_LABELS` gains `returned: 'مرتجع'`, so the status list no longer prints a raw English key.

Checked: `tsc --noEmit` clean, `pnpm --filter @suite/admin test` 91/91, `pnpm --filter @suite/admin build` succeeds, and
a small script evaluated the two expressions out of the real source file: every label is Arabic and the title resolves
to the right scope for all seven roles. The two screens themselves were not rendered: the cloud browser cannot reach a
local dev server, so the visual check waits for the next deploy.

Not deployed. Nothing was pushed to main.
