-- 0317 - the till's numbers are closed to the stock keeper, not only hidden from his screen.
--
-- 0056 answers the money tables - expenses, cashboxes, cashbox_movements - only to the money roles. The branch-scoped
-- money tables kept the wider shape: the money roles, or anyone whose profile carries a branch. The stock keeper
-- carries a branch, so the database handed him the whole till while his console showed him none of it. Read on the
-- live database with his own session on 31 Dec: 499 invoices, 87 shifts, 20 returns, 982 sale lines, 548 payments,
-- 46 print logs, 194 online orders of the company and their events - against a sidebar of catalogue, stock,
-- transfers, intake and permission requests.
--
-- The branch arm now names the branch role instead of "anyone with a branch", the two policies that asked only the
-- company (sale_lines, invoice_print_logs) and the online-order pair lose him the same way, and sale_payments drops
-- 'stock_keeper' from its two lists. What his work needs is untouched: the catalogue, the stock rollup, the
-- reservations, the transfers, the intake and the adjustments still answer him, and the till (branch) keeps every
-- number it had - 499 / 87 / 20 / 982 / 548 before and after.

alter policy company_isolation_sales on public.sales
  using (
    company_id = (select current_company_id())
    and (
      current_app_role() = any (array['super_admin'::app_role, 'admin'::app_role, 'accountant'::app_role])
      or (current_app_role() = 'branch'::app_role and branch_id = (select current_branch_id()))
    )
  );

alter policy company_isolation_shifts on public.cash_shifts
  using (
    branch_id in (select b.id from public.branches b where b.company_id = (select current_company_id()))
    and (
      current_app_role() = any (array['super_admin'::app_role, 'admin'::app_role, 'accountant'::app_role])
      or (current_app_role() = 'branch'::app_role and branch_id = (select current_branch_id()))
    )
  );

alter policy returns_company on public.returns
  using (
    branch_id in (select b.id from public.branches b where b.company_id = (select current_company_id()))
    and (
      current_app_role() = any (array['super_admin'::app_role, 'admin'::app_role, 'accountant'::app_role])
      or (current_app_role() = 'branch'::app_role and branch_id = (select current_branch_id()))
    )
  )
  with check (
    branch_id in (select b.id from public.branches b where b.company_id = (select current_company_id()))
    and (
      current_app_role() = any (array['super_admin'::app_role, 'admin'::app_role, 'accountant'::app_role])
      or (current_app_role() = 'branch'::app_role and branch_id = (select current_branch_id()))
    )
  );

alter policy sale_payments_read on public.sale_payments
  using (
    exists (
      select 1 from public.sales s
       where s.id = sale_payments.sale_id
         and s.company_id = (select current_company_id())
         and (coalesce(current_app_role()::text, '') <> all (array['branch', 'branch_manager', 'cashier'])
              or s.branch_id = (select current_branch_id()))
    )
    and coalesce(current_app_role()::text, '') = any (array['super_admin', 'admin', 'branch', 'branch_manager', 'accountant', 'cashier'])
  );

alter policy sale_lines_select on public.sale_lines
  using (
    exists (select 1 from public.sales s where s.id = sale_lines.sale_id and s.company_id = (select current_company_id()))
    and current_app_role() <> 'stock_keeper'::app_role
  );

alter policy invoice_print_logs_select on public.invoice_print_logs
  using (
    exists (select 1 from public.sales s where s.id = invoice_print_logs.sale_id and s.company_id = (select current_company_id()))
    and current_app_role() <> 'stock_keeper'::app_role
  );

alter policy company_isolation_orders on public.online_orders
  using (
    company_id = (select current_company_id())
    and current_app_role() = any (array['super_admin'::app_role, 'admin'::app_role, 'accountant'::app_role, 'online_manager'::app_role])
  );

alter policy online_order_events_company_read on public.online_order_events
  using (
    company_id = (select current_company_id())
    and current_app_role() not in ('branch'::app_role, 'stock_keeper'::app_role)
  );
