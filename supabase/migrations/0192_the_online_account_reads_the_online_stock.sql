-- 0192: the online account can read the stock it actually sells.
--
-- The overview's «قطع في المخزون» card reads 0 for the social account, and the storefront sells from a location that
-- holds 5,596 available pieces. The card was not scoped wrongly and the store's stock was not missing: the read never
-- reached the stock at all. stock_movements allows SELECT to super_admin, admin, accountant and stock_keeper, or to
-- the locations of the caller's own branch - and the online account has no branch, so the subquery matched nothing and
-- inventory_balances (a security_invoker view) returned no rows. Every number built on it, the card included, was zero.
--
-- The online account runs the website and the online orders, and the store's fulfilment pool is the location of kind
-- 'online' (inventory_policy mode 4 points the store at it). So that is what this role may read: the online location's
-- movements, and nothing else. Branch accounts and the warehouse keep exactly the scope they had - their own branch and
-- their own location - and the company-wide roles keep the company.

drop policy if exists company_isolation_stock on public.stock_movements;
create policy company_isolation_stock on public.stock_movements for select using (
  company_id = public.current_company_id() and (
    public.current_app_role() in ('super_admin','admin','accountant','stock_keeper')
    or location_id in (select l.id from public.locations l where l.branch_id = public.current_branch_id())
    or (
      public.current_app_role() = 'online_manager'
      and location_id in (select l.id from public.locations l where l.company_id = public.current_company_id() and l.kind = 'online')
    )
  )
);
