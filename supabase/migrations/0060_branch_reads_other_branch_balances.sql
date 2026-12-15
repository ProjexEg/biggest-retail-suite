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
