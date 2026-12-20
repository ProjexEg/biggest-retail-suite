-- 0196: the stock keeper can read the warehouse and the online store's stock.
--
-- The «المحجوز» column on the stock screen reads inventory_balances.reserved, which is correct: it counts the holds live
-- orders place on the location the store sells from. A stock keeper never saw those rows, because stock_movements
-- allowed him the locations of his own branch only and the online location has no branch. The person who adjusts stock
-- could not see the pool the shop sells from.
--
-- 0192 gave the online account read on that same location for the same reason. This gives the stock keeper the same
-- arm, as its own migration so the two widenings can be read apart. A branch login still sees its own branch only, the
-- warehouse its own, and the company-wide roles the whole company: nothing else changes.

drop policy if exists company_isolation_stock on public.stock_movements;
create policy company_isolation_stock on public.stock_movements for select using (
  company_id = public.current_company_id() and (
    public.current_app_role() in ('super_admin','admin','accountant')
    or location_id in (select l.id from public.locations l where l.branch_id = public.current_branch_id())
    or (
      public.current_app_role() = 'stock_keeper'
      and location_id in (select l.id from public.locations l where l.company_id = public.current_company_id() and l.kind in ('main_warehouse','online'))
    )
    or (
      public.current_app_role() = 'online_manager'
      and location_id in (select l.id from public.locations l where l.company_id = public.current_company_id() and l.kind = 'online')
    )
  )
);
