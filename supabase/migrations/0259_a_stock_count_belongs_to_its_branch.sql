-- 0259: a stock count and its lines belong to the branch that counted.
--
-- stock_counts was guarded by company_id alone, so a branch account read every branch's counts - reason, date,
-- cashier and, since 0257 made the lines visible again, every line of them. The counts screen is a branch screen;
-- a branch counts its own shelf.
--
-- Office roles keep the whole company: super_admin, admin, stock_keeper (the console's count door) and accountant.
--
-- Safe to run more than once.

begin;

drop policy if exists stock_counts_company on public.stock_counts;
create policy stock_counts_company on public.stock_counts
  for all to public
  using (
    company_id = public.current_company_id()
    and (
      coalesce(public.current_app_role()::text, '') in ('super_admin', 'admin', 'stock_keeper', 'accountant')
      or branch_id = public.current_branch_id()
    )
  )
  with check (
    company_id = public.current_company_id()
    and (
      coalesce(public.current_app_role()::text, '') in ('super_admin', 'admin', 'stock_keeper', 'accountant')
      or branch_id = public.current_branch_id()
    )
  );

drop policy if exists stock_count_lines_company on public.stock_count_lines;
create policy stock_count_lines_company on public.stock_count_lines
  for all to public
  using (
    exists (
      select 1 from public.stock_counts c
       where c.id = public.stock_count_lines.count_id
         and c.company_id = public.current_company_id()
         and (
           coalesce(public.current_app_role()::text, '') in ('super_admin', 'admin', 'stock_keeper', 'accountant')
           or c.branch_id = public.current_branch_id()
         )
    )
  );

commit;
