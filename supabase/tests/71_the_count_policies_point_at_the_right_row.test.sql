-- 71: the policies over a stock count and a supplier return point at the row they mean (0239, 0257, 0258, 0259).
--
-- 0239's count-lines policy compared the parent's own two columns (`c.id = c.count_id`), which never holds, so every
-- line was hidden from every role while the screen read the missing lines as «مطابق». Its supplier-returns policy was
-- scoped by company alone, so a branch read every branch's returns - supplier, cost, receipt, reason. 0257 and 0258
-- fixed the live database; this pins the tree, so a fresh install cannot quietly go back.

select t.logout();

-- The line's own count_id is named in full; the parent's columns are never compared to each other.
select t.ok((select coalesce(qual, '') from pg_policies
              where schemaname = 'public' and tablename = 'stock_count_lines' and policyname = 'stock_count_lines_company')
            not like '%c.id = c.count_id%',
  'the count-lines policy does not compare the parent row to itself');

select t.ok((select coalesce(qual, '') from pg_policies
              where schemaname = 'public' and tablename = 'stock_count_lines' and policyname = 'stock_count_lines_company')
            like '%stock_count_lines.count_id%',
  'and it names the line''s own count_id in full');

-- A supplier return is the branch's own paper: the office roles keep the company, a branch keeps its own.
select t.ok((select coalesce(qual, '') from pg_policies
              where schemaname = 'public' and tablename = 'supplier_returns' and policyname = 'supplier_returns_company')
            like '%current_branch_id%',
  'the supplier-returns policy is narrowed to the branch');

select t.ok((select coalesce(with_check, '') from pg_policies
              where schemaname = 'public' and tablename = 'supplier_returns' and policyname = 'supplier_returns_company')
            like '%current_branch_id%',
  'and so is what a branch may write');

-- A count belongs to the branch that counted it, lines included.
select t.ok((select coalesce(qual, '') from pg_policies
              where schemaname = 'public' and tablename = 'stock_counts' and policyname = 'stock_counts_company')
            like '%current_branch_id%',
  'the count itself is the branch''s');

select t.ok((select coalesce(qual, '') from pg_policies
              where schemaname = 'public' and tablename = 'stock_count_lines' and policyname = 'stock_count_lines_company')
            like '%current_branch_id%',
  'and its lines follow the count''s branch');
