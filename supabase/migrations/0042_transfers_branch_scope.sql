-- 0042_transfers_branch_scope.sql
-- A branch sees only the transfers it is part of: ones leaving its own location and ones
-- arriving at it. Company-wide roles keep seeing everything. The list, its counts and the
-- search all read this table, so scoping here covers all three at once.
alter policy company_isolation_transfers on public.transfers using (
  company_id = public.current_company_id()
  and (
    public.current_app_role() in ('super_admin','admin','accountant','stock_keeper')
    or from_location in (select id from public.locations where branch_id = (select branch_id from public.profiles where id = auth.uid()))
    or to_location in (select id from public.locations where branch_id = (select branch_id from public.profiles where id = auth.uid()))
  )
);
drop policy if exists transfers_company_insert on public.transfers;
create policy transfers_company_insert on public.transfers for insert
  with check (company_id = public.current_company_id());

-- Transfer lines follow their transfer.
drop policy if exists company_isolation_transfer_lines on public.transfer_lines;
create policy company_isolation_transfer_lines on public.transfer_lines using (
  transfer_id in (select id from public.transfers)
);
