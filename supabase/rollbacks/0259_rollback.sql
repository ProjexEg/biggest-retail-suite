-- rollback for 0259: stock_counts and stock_count_lines back to company-only scope.
-- Run this file ALONE - it carries its own begin/commit and must never be nested in another transaction.

begin;

drop policy if exists stock_counts_company on public.stock_counts;
create policy stock_counts_company on public.stock_counts
  for all to public
  using (company_id = public.current_company_id());

drop policy if exists stock_count_lines_company on public.stock_count_lines;
create policy stock_count_lines_company on public.stock_count_lines
  for all to public
  using (
    exists (
      select 1 from public.stock_counts c
       where c.id = public.stock_count_lines.count_id
         and c.company_id = public.current_company_id()
    )
  );

commit;
