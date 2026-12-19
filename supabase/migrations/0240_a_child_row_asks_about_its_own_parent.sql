-- 0241: a child row asks about its own parent, instead of hashing the parent table.
--
-- The policies on the child tables were written as `parent_id in (select id from parent where company_id = ...)`. That
-- subquery does not depend on the row being checked, so the planner answers it once by hashing every id the company
-- owns - every invoice, every order, every product - before it looks at the first child row. A sales page of 25
-- invoices therefore paid for a hash of all 12,000 invoices before it read 60 lines: 82 ms against 1.2 ms once each
-- child row asks for its own parent by primary key. The cost grew with the invoice count, not with the page.
--
-- Each policy below is the same rule written as a correlated EXISTS, so the parent lookup is one index probe per child
-- row. online_order_lines and transfer_lines were written without a company condition at all; the parent's own policy
-- filtered the subquery, so nothing was exposed, but they are written the same way as their siblings here.

alter policy "sale_lines_company" on public.sale_lines
  using (exists (select 1 from public.sales s where s.id = sale_lines.sale_id and s.company_id = (select public.current_company_id())))
  with check (exists (select 1 from public.sales s where s.id = sale_lines.sale_id and s.company_id = (select public.current_company_id())));

alter policy "sale_payments_read" on public.sale_payments
  using (
    exists (
      select 1 from public.sales s
       where s.id = sale_payments.sale_id
         and s.company_id = (select public.current_company_id())
         and (coalesce((select public.current_app_role())::text, '') <> all (array['branch','branch_manager','cashier','stock_keeper'])
              or s.branch_id = (select public.current_branch_id()))
    )
    and coalesce((select public.current_app_role())::text, '') = any (array['super_admin','admin','branch','branch_manager','accountant','cashier','stock_keeper'])
  );

alter policy "return_lines_company" on public.return_lines
  using (exists (select 1 from public.returns r join public.branches b on b.id = r.branch_id
                  where r.id = return_lines.return_id and b.company_id = (select public.current_company_id())))
  with check (exists (select 1 from public.returns r join public.branches b on b.id = r.branch_id
                  where r.id = return_lines.return_id and b.company_id = (select public.current_company_id())));

alter policy "transfer_lines_company" on public.transfer_lines
  using (exists (select 1 from public.transfers t where t.id = transfer_lines.transfer_id and t.company_id = (select public.current_company_id())))
  with check (exists (select 1 from public.transfers t where t.id = transfer_lines.transfer_id and t.company_id = (select public.current_company_id())));

alter policy "model_images_company" on public.model_images
  using (exists (select 1 from public.models m where m.id = model_images.model_id and m.company_id = (select public.current_company_id())))
  with check (exists (select 1 from public.models m where m.id = model_images.model_id and m.company_id = (select public.current_company_id())));

alter policy "variants_company" on public.variants
  using (exists (select 1 from public.models m where m.id = variants.model_id and m.company_id = (select public.current_company_id())))
  with check (exists (select 1 from public.models m where m.id = variants.model_id and m.company_id = (select public.current_company_id())));

alter policy "intake_lines_company" on public.stock_intake_lines
  using (exists (select 1 from public.stock_intakes i where i.id = stock_intake_lines.intake_id and i.company_id = (select public.current_company_id())))
  with check (exists (select 1 from public.stock_intakes i where i.id = stock_intake_lines.intake_id and i.company_id = (select public.current_company_id())));

alter policy "print_logs_company" on public.invoice_print_logs
  using (exists (select 1 from public.sales s where s.id = invoice_print_logs.sale_id and s.company_id = (select public.current_company_id())))
  with check (exists (select 1 from public.sales s where s.id = invoice_print_logs.sale_id and s.company_id = (select public.current_company_id())));

alter policy "cashbox_movements_read" on public.cashbox_movements
  using (
    exists (select 1 from public.cashboxes c where c.id = cashbox_movements.cashbox_id and c.company_id = (select public.current_company_id()))
    and (select public.current_app_role()) = any (array['super_admin','admin','accountant']::app_role[])
  );

alter policy "code_alias_company" on public.code_value_aliases
  using (exists (select 1 from public.code_templates t where t.id = code_value_aliases.template_id and t.company_id = (select public.current_company_id())))
  with check (exists (select 1 from public.code_templates t where t.id = code_value_aliases.template_id and t.company_id = (select public.current_company_id())));

alter policy "phone_alias_company" on public.customer_phone_aliases
  using (exists (select 1 from public.customers c where c.id = customer_phone_aliases.customer_id and c.company_id = (select public.current_company_id())))
  with check (exists (select 1 from public.customers c where c.id = customer_phone_aliases.customer_id and c.company_id = (select public.current_company_id())));

alter policy "weekly_schedule_company" on public.employee_weekly_schedule
  using (exists (select 1 from public.profiles p where p.id = employee_weekly_schedule.employee_id and p.company_id = (select public.current_company_id())))
  with check (exists (select 1 from public.profiles p where p.id = employee_weekly_schedule.employee_id and p.company_id = (select public.current_company_id())));

alter policy "role_sets_company_read" on public.role_permission_sets
  using (exists (select 1 from public.roles r where r.id = role_permission_sets.role_id and r.company_id = (select public.current_company_id())));

alter policy "role_sets_company_write" on public.role_permission_sets
  using (exists (select 1 from public.roles r where r.id = role_permission_sets.role_id and r.company_id = (select public.current_company_id()))
         and (select public.current_app_role()) = any (array['super_admin','admin']::app_role[]))
  with check (exists (select 1 from public.roles r where r.id = role_permission_sets.role_id and r.company_id = (select public.current_company_id()))
         and (select public.current_app_role()) = any (array['super_admin','admin']::app_role[]));

alter policy "order_lines_company" on public.online_order_lines
  using (exists (select 1 from public.online_orders o where o.id = online_order_lines.order_id and o.company_id = (select public.current_company_id())))
  with check (exists (select 1 from public.online_orders o where o.id = online_order_lines.order_id and o.company_id = (select public.current_company_id())));

alter policy "company_isolation_transfer_lines" on public.transfer_lines
  using (exists (select 1 from public.transfers t where t.id = transfer_lines.transfer_id and t.company_id = (select public.current_company_id())))
  with check (exists (select 1 from public.transfers t where t.id = transfer_lines.transfer_id and t.company_id = (select public.current_company_id())));
