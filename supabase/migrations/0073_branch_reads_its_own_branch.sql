-- 0073 — a branch account reads its own branch, not the company.
--
-- Four read policies were scoped to the company while the rows they expose belong to a branch. Measured
-- with a live branch token (فرع القاهرة) before this migration:
--   sale_payments         372 rows visible, none of them his own (every payment in the company)
--   online_order_events   314 rows — the order events of every online order, while online_orders itself is hidden from him
--   stock_adjustments     10 rows, 2 of which belong to his location
--   stock_adjustment_lines 40 rows, following the adjustments
--
-- Each policy is narrowed for 'branch_manager' only: every other role keeps exactly the access it had,
-- so the warehouse keeper, the accountant, the cashier and the admins are untouched. Revert is the
-- original USING clause for the same four policies (kept in the migration note at the bottom).

drop policy if exists sale_payments_read on public.sale_payments;
create policy sale_payments_read on public.sale_payments for select using (
  sale_id in (
    select s.id from public.sales s
     where s.company_id = public.current_company_id()
       and (public.current_app_role() <> 'branch_manager'
            or s.branch_id = (select p.branch_id from public.profiles p where p.id = auth.uid()))
  )
  and public.current_app_role() in ('super_admin','admin','branch_manager','accountant','cashier')
);

drop policy if exists online_order_events_company_read on public.online_order_events;
create policy online_order_events_company_read on public.online_order_events for select using (
  company_id = public.current_company_id()
  and public.current_app_role() <> 'branch_manager'
);

drop policy if exists stock_adjustments_company_select on public.stock_adjustments;
create policy stock_adjustments_company_select on public.stock_adjustments for select to authenticated using (
  company_id = public.current_company_id()
  and (public.current_app_role() <> 'branch_manager'
       or location_id in (select l.id from public.locations l
                           where l.branch_id = (select p.branch_id from public.profiles p where p.id = auth.uid())))
);

drop policy if exists stock_adjustment_lines_company_select on public.stock_adjustment_lines;
create policy stock_adjustment_lines_company_select on public.stock_adjustment_lines for select to authenticated using (
  exists (
    select 1 from public.stock_adjustments a
     where a.id = stock_adjustment_lines.adjustment_id
       and a.company_id = public.current_company_id()
       and (public.current_app_role() <> 'branch_manager'
            or a.location_id in (select l.id from public.locations l
                                  where l.branch_id = (select p.branch_id from public.profiles p where p.id = auth.uid())))
  )
);

-- Revert (original clauses):
--   sale_payments_read:          sale_id in (select id from sales where company_id = current_company_id())
--                                and current_app_role() in ('super_admin','admin','branch_manager','accountant','cashier')
--   online_order_events_read:    company_id = current_company_id()
--   stock_adjustments_select:    company_id = current_company_id()
--   stock_adjustment_lines_sel:  exists (select 1 from stock_adjustments a where a.id = adjustment_id and a.company_id = current_company_id())
