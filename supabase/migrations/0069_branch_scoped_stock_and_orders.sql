-- 0069 — keep a branch account inside its own branch on the stock and order tables.
--
-- Before this, stock_movements let a branch_manager/cashier read every active branch location,
-- and stock_reservations, stock_intakes, online_orders and online_order_lines were scoped by company
-- only. The screens filtered in the browser, so the exposure was only through the API.
--
-- Cross-branch reads that the transfer flow genuinely needs are not lost: branch_availability(),
-- create_stock_transfer(), approve_stock_transfer(), dispatch_stock_transfer() and
-- receive_stock_transfer() are all SECURITY DEFINER and keep seeing every location, which is how the
-- transfers screen already looks up the destination branch's stock.

drop policy if exists company_isolation_stock on public.stock_movements;
create policy company_isolation_stock on public.stock_movements for select using (
  company_id = public.current_company_id() and (
    public.current_app_role() in ('super_admin','admin','accountant','stock_keeper')
    or location_id in (select l.id from public.locations l where l.branch_id = public.current_branch_id())
  )
);

drop policy if exists reservations_company on public.stock_reservations;
create policy reservations_company on public.stock_reservations for all
using (
  company_id = public.current_company_id() and (
    public.current_app_role() in ('super_admin','admin','accountant','stock_keeper','online_manager')
    or location_id in (select l.id from public.locations l where l.branch_id = public.current_branch_id())
  )
)
with check (
  company_id = public.current_company_id() and (
    public.current_app_role() in ('super_admin','admin','accountant','stock_keeper','online_manager')
    or location_id in (select l.id from public.locations l where l.branch_id = public.current_branch_id())
  )
);

drop policy if exists company_isolation_intakes on public.stock_intakes;
create policy company_isolation_intakes on public.stock_intakes for all
using (
  company_id = public.current_company_id() and (
    public.current_app_role() in ('super_admin','admin','accountant','stock_keeper')
    or location_id in (select l.id from public.locations l where l.branch_id = public.current_branch_id())
  )
)
with check (
  company_id = public.current_company_id() and (
    public.current_app_role() in ('super_admin','admin','accountant','stock_keeper')
    or location_id in (select l.id from public.locations l where l.branch_id = public.current_branch_id())
  )
);

drop policy if exists company_isolation_orders on public.online_orders;
create policy company_isolation_orders on public.online_orders for all
using (company_id = public.current_company_id() and public.current_app_role() in ('super_admin','admin','accountant','online_manager'))
with check (company_id = public.current_company_id() and public.current_app_role() in ('super_admin','admin','accountant','online_manager'));

drop policy if exists order_lines_company on public.online_order_lines;
create policy order_lines_company on public.online_order_lines for all
using (order_id in (select o.id from public.online_orders o))
with check (order_id in (select o.id from public.online_orders o));
