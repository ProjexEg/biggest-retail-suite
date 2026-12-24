-- SHARED NUMBER: this file and 0060_order_holds_until_confirmed_or_cancelled.sql both carry 0060. They are applied in filename order, and the
-- ledger records each file by its full name, so 0060_branch_reads_other_branch_balances.sql runs first — 0060_order_holds_until_confirmed_or_cancelled.sql runs the other side of that
-- order. Nothing here depends on the intent of a number; the order is the alphabet. A new migration takes a
-- number nobody has used (see supabase/migrations/README.md).
-- 0060_branch_reads_other_branch_balances.sql
-- A branch may see the balances of the other branches so it can ask them for stock, and still may not
-- see the main warehouse, the online store location, or anything outside its company. Read only: every
-- write policy on stock_movements is unchanged, and so is every other table.
drop policy if exists company_isolation_stock on public.stock_movements;
create policy company_isolation_stock on public.stock_movements
  for select using (
    company_id = (select public.current_company_id())
    and (
      (select public.current_app_role()) in ('super_admin','admin','accountant','stock_keeper')
      or location_id in (
        select l.id from public.locations l
        where l.branch_id = (select public.current_branch_id())
      )
      or (
        (select public.current_app_role()) in ('branch_manager','cashier')
        and location_id in (
          select l.id from public.locations l where l.kind = 'branch' and l.active
        )
      )
    )
  );
