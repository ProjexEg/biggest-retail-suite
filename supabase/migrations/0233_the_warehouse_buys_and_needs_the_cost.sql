-- 0233: the stock keeper buys from the suppliers and needs the supplier list (server-panels.tsx:1222 picks a supplier on a
-- receipt and on a return). suppliers is back for the warehouse; variant_costs stays admin/super only - no screen reads it,
-- and the warehouse's own cost figures live on purchase_receipts/purchase_receipt_lines and models.cost_minor.
begin;
drop policy if exists variant_costs_cost_roles on public.variant_costs;
create policy variant_costs_cost_roles on public.variant_costs as restrictive for select to public
  using (coalesce(public.current_app_role()::text, '') in ('super_admin','admin'));

drop policy if exists suppliers_supply_roles on public.suppliers;
create policy suppliers_supply_roles on public.suppliers as restrictive for select to public
  using (coalesce(public.current_app_role()::text, '') in ('super_admin','admin','stock_keeper'));
commit;
