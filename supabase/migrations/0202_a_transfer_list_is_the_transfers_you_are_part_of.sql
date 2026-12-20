-- 0202: the transfer list shows the transfers the account is part of, nothing else.
--
-- 0042 scoped the list to the branch a person belongs to - and then listed stock_keeper among the company-wide roles, so
-- the stock keeper, who is the person who works this screen, saw every branch's transfers. The list, its counts and its
-- search all read this table, so the scope belongs here and nothing else has to change.
--
-- A stock keeper sees the transfers into and out of his own place: his branch's location when his profile carries a
-- branch, the warehouse when it does not (my_stock_location, 0195). Super admin, admin and the accountant keep the whole
-- company.

drop policy if exists company_isolation_transfers on public.transfers;
create policy company_isolation_transfers on public.transfers for select using (
  company_id = public.current_company_id() and (
    public.current_app_role() in ('super_admin','admin','accountant')
    or (
      public.my_stock_location() is not null
      and (from_location = public.my_stock_location() or to_location = public.my_stock_location())
    )
    or (
      public.my_stock_location() is null
      and (
        from_location in (select l.id from public.locations l where l.branch_id = public.current_branch_id())
        or to_location in (select l.id from public.locations l where l.branch_id = public.current_branch_id())
      )
    )
  )
);
