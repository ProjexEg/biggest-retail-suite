-- 0257: the lines of a stock count are visible to whoever reads the count.
--
-- The policy compared the parent's own two columns. Inside `select 1 from stock_counts c`, the bare `count_id`
-- resolved to stock_counts.count_id - the id the till gave the count - so the test read `c.id = c.count_id`, which
-- holds only when a count's primary key happens to equal the id the till sent. It never does, and every line was
-- hidden from every role: the console's «الأسطر / رف مختلف عن النظام» column read «0 سطر · 0 تعديل» and «مطابق»
-- for all 57 counts, while those counts had applied real differences to the shelf. A screen that says "matches"
-- when it cannot see the lines is worse than an empty one.
--
-- The line's own count_id is named in full, the way 0245 fixed purchase_receipt_lines. Nothing else changes: the
-- same company scope, the same roles, the same command.
--
-- Safe to run more than once.

begin;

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
