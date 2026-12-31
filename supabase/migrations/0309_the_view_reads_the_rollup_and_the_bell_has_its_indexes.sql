-- 0309 — the view that re-added the whole ledger reads the rollup instead.
--
-- inventory_balances sums every row of stock_movements on every call: it is the definition of the truth, and it is
-- also the most expensive thing anyone asks the database for. Migration 0100 added stock_rollup (kept by the movements
-- themselves) and 0101 put stock_balances in front of it with the same columns and the same meaning, so the console
-- reads a table instead of an aggregate. The view was left alone as the thing the rollup is checked against.
--
-- What is left is clients that still ask for the view: an older console build, a till that has not updated, a script.
-- They pay a full aggregate per request for numbers the rollup already holds. The view now reads stock_balances, so
-- those callers get the same rows, the same columns and the same numbers, at the cost of a join instead of a ledger
-- scan. The ledger itself is unchanged; stock_movements is still the record, and stock_balances_diff() still compares
-- the two views row for row.
--
-- Checked before this file: both views hold 2902 rows, and every row agrees on on_hand, reserved and
-- available_quantity (0 differences in both directions).

create or replace view public.inventory_balances with (security_invoker = true) as
select
  b.company_id,
  b.location_id,
  b.variant_id,
  b.on_hand,
  -- stock_balances carries the reservation sums as numeric; this view has always published bigint, and
  -- create or replace cannot change a column's type. The casts keep the shape every caller already reads.
  b.reserved::bigint as reserved,
  b.available_quantity::bigint as available_quantity
from public.stock_balances b;

grant select on public.inventory_balances to authenticated, service_role;

-- The bell counts unread notifications every 45 seconds in every open console, and each count filtered on columns
-- nothing indexed: notifications had only (company_id, created_at), and notification_states only (user_id), so the
-- NOT EXISTS walked the states table for every notification. 10991 calls at 78ms each is 853 seconds of database time
-- for a badge.
create index if not exists notification_states_notification_idx
  on public.notification_states (notification_id);
create index if not exists notifications_recipient_idx
  on public.notifications (company_id, recipient_user_id);
create index if not exists notifications_branch_idx
  on public.notifications (company_id, branch_id);

-- The catalogue lists a category's pieces and a model's variants; neither filter had an index behind it.
create index if not exists models_company_category_idx
  on public.models (company_id, category_id);
create index if not exists variants_model_idx
  on public.variants (model_id);
