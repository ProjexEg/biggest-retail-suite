# Operations, guards, and the rules the database enforces

Everything here is enforced in the database, not in a form. The console and the till both call the same functions, so a
screen that hides a button is not the protection — the function is.

## The branch event pipeline

The shop server writes events into `outbox` (one row per event, keyed by device). `process_branch_outbox(branch,
device)` drains them and dispatches on `event_type`.

| Event | What it does |
|---|---|
| `sale.posted` | writes the sale, its lines, its payments, consumes the branch's offline quota; links any return held by that invoice number |
| `sale.voided` | voids the sale: status, stock back, cash correction, audit |
| `sale.returned` / `return.posted` | a customer return |
| `stock.received` | a delivery into the branch |
| `stock.supplier_returned` | goods going back to a supplier |
| `stock.counted` | a physical count and its adjustment |
| `shift.opened` / `shift.closed` | the cash drawer |
| `attendance.recorded` | clock in/out |
| `customer.upsert` | a customer identity, normalised on phone |
| `sync.conflict`, `sync.event_failed` | conflict and failure records |

An event whose type is not in this list raises `UNSUPPORTED_BRANCH_EVENT:<type>` and the row is quarantined, not
dropped. That is how `stock.received`, `stock.supplier_returned`, `stock.counted` and later `sale.voided` were found
missing: the branch was doing the work and the cloud was quarantining it. **When a new branch event is added, it needs a
case here in the same release**, otherwise the work is silently held.

Quarantined and failed events are visible through `admin_failed_outbox` and replayed with
`retry_quarantined_outbox`; conflicts through `admin_sync_conflicts` / `resolve_sync_conflict`.

## Guards on the money and stock paths

**A customer return — `post_sale_return`**
- Role gate: `super_admin`, `admin`, `branch_manager`, `cashier`.
- Refused if the sale does not exist or is a training invoice (`SALE_NOT_RETURNABLE`).
- Refused if the sale is voided (`SALE_VOIDED`) — the void already returned the goods and corrected the drawer.
- Refused if the sale is older than `returns.window_days` (`RETURN_WINDOW_EXPIRED`).
- Branch-scoped callers may only return against their own branch (`FORBIDDEN_BRANCH`).
- Idempotent on (branch, document number): the same number with the same sale returns the existing row; the same number
  against a different sale is refused (`RETURN_DOCUMENT_NO_EXISTS`).
- The branch needs a `kind='branch'` location (`BRANCH_LOCATION_MISSING`).
- Quantity may not exceed what was sold (`RETURN_QUANTITY_EXCEEDED`); the refund is the share the customer actually
  paid, applying the invoice's own ratio, and never exceeds the money still held on that sale.
- Stock comes back as a `return_in` movement; the refund is a cashbox `refund`.

**A void — `void_sale`**
- Role gate: `super_admin`, `admin`, `branch_manager`, or anyone holding `sales.return`.
- Idempotent: a second void answers `applied:false, reason:already_void`.
- Writes: `sales.status = 'void'` (constraint `sales_status_valid`), a `sale_void` stock movement per line, a `refund`
  cashbox movement for the cash paid, one `audit_logs` row (`sale.voided`).
- Every report, tile and export that reads `admin_overview_stats` or `sales_unified` counts `status = 'posted'` only, so
  a void drops out of revenue and profit by itself.

**A delivery — `console_post_delivery`**
- Role: `stock.intake`. Document number optional (generated when blank); cost per unit required, blank is not zero.
- A blank cost is refused rather than treated as 0, because a 0 would rewrite the weighted cost from a field nobody
  filled in.

**A supplier return — `console_post_supplier_return`**
- Role: `stock.adjust`. Document number and a reason of at least 4 characters are required.
- Quantity may not exceed the branch balance (`RETURN_EXCEEDS_ON_HAND`), nor the unreturned part of a named delivery
  (`RETURN_EXCEEDS_DELIVERY`).
- Carries the supplier: typed on the form, or inherited from the linked delivery when the field is blank.
- On a refusal the console re-reads the branch balance and names it, so a clerk is never told to check a stale number.

**A count — `console_post_count`**
- Role: `stock.adjust`; a reason is required (`REASON_REQUIRED`); the difference is posted as an adjustment, not an
  overwrite.

**Unmatched returns — `post_unmatched_return`**
- A return whose sale has not reached the cloud is accepted with `original_sale_id` null and the paper's invoice number
  in `original_invoice_no`. Stock moves as usual.
- When `sale.posted` writes that invoice, `link_unmatched_returns` points the held return at the sale. Both numbers are
  searchable.

## The drawer rules

- `open_cash_shift` / `close_cash_shift` belong to the till; the office closes with `force_close_cash_shift` (reason
  required) or reviews with `review_cash_shift`.
- Expected cash = opening + cash sales during the shift − refunds and expenses recorded on that branch's cashboxes
  between open and close. Variance is stored, not recomputed.
- A shift closes once: a second close answers `SHIFT_ALREADY_CLOSED`.
- A cash refund after the shift has closed must not leave the drawer negative — the cashier opens a new shift and takes
  the return in it. (Rule agreed with the owner; the refusal itself is not yet written into the cloud functions.)

## Ordering

Events are applied in the order the outbox received them per device. A sale that references a customer arrives after the
customer event; a return that references an unsynced sale is held by its invoice number rather than refused. The cloud
never rewrites an append-only row (sales, returns, movements, attendance) to fix ordering — it records the fact and
reconciles.

## Bootstrap and backup

- The first super admin is created by hand (`docs/CREATE-FIRST-SUPER-ADMIN.sql`); there is no self sign-up.
- The local server agent takes encrypted backups and checks counts before and after a restore; a restore that does not
  match the counts is refused.
- `attendance_events` is append-only by trigger. Corrections go through the attendance correction functions, never an
  update of the raw event.
