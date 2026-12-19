-- rollback for 0257: the stock-count line policy back to the shape it had (the parent's own columns compared,
-- which hid every line from every role).
-- Run this file ALONE - it carries its own begin/commit and must never be nested in another transaction.

begin;

drop policy if exists stock_count_lines_company on public.stock_count_lines;
create policy stock_count_lines_company on public.stock_count_lines
  for all to public
  using (
    exists (
      select 1 from public.stock_counts c
       where c.id = c.count_id
         and c.company_id = public.current_company_id()
    )
  );

commit;
