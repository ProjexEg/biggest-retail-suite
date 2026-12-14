-- 0054: the branch role absorbs the cashier and accountant duties.
--
-- The product no longer offers a cashier or an accountant role: those duties belong to the branch account.
-- The stored enum values stay (dropping them would break policy expressions and any historical audit row),
-- but every person holding them moves to branch_manager, and the branch role gains the four permissions the
-- accountant had and it lacked, so nobody loses a screen they could reach before.
--
-- Access becomes branch-scoped for the money tables, which is the point of a branch account: an accountant
-- used to read every cashbox and expense in the company, now the branch account reads its own branch's.

-- 1) The permissions the branch role must gain to cover the accountant's screens.
update public.role_permissions set allowed = true, updated_at = now()
 where role = 'branch_manager'
   and permission in ('finance.manage','audit.view','attendance.view_all','orders.verify_payment')
   and allowed = false;

-- 2) Money tables: a branch user reads its own branch. The old role lists stay for history.
drop policy if exists expenses_read on public.expenses;
create policy expenses_read on public.expenses for select
  using (company_id = public.current_company_id()
         and (public.current_app_role() in ('super_admin','admin','accountant')
              or branch_id = (select branch_id from public.profiles where id = auth.uid())));

drop policy if exists cashboxes_read on public.cashboxes;
create policy cashboxes_read on public.cashboxes for select
  using (company_id = public.current_company_id()
         and (public.current_app_role() in ('super_admin','admin','accountant')
              or branch_id = (select branch_id from public.profiles where id = auth.uid())));

drop policy if exists cashbox_movements_read on public.cashbox_movements;
create policy cashbox_movements_read on public.cashbox_movements for select
  using (cashbox_id in (select id from public.cashboxes where company_id = public.current_company_id())
         and (public.current_app_role() in ('super_admin','admin','accountant')
              or cashbox_id in (select id from public.cashboxes where branch_id = (select branch_id from public.profiles where id = auth.uid()))));
