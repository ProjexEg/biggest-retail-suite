-- 69: a branch carries the address and the phone its receipt and invoice print (0254).
--
-- The two lines used to live only in the storefront's branch list, which is customer-facing page content. The paper
-- names the branch of the sale, so the branch row is where they belong. A branch the office has not filled in keeps
-- both columns empty, and the paper leaves the lines off instead of printing blanks.

select t.logout();

select t.ok(exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'branches' and column_name = 'address' and data_type = 'text'),
  'branches.address exists and holds text');

select t.ok(exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'branches' and column_name = 'phone' and data_type = 'text'),
  'branches.phone exists and holds text');

-- Both are optional by design: a shop that has not filled them in must still be able to save its branch, and the
-- paper prints the branch name alone.
select t.ok((select count(*) = 2 from information_schema.columns
              where table_schema = 'public' and table_name = 'branches'
                and column_name in ('address','phone') and is_nullable = 'YES'),
  'both columns are optional');

-- The office types them on the branch row, and they read back unchanged.
update public.branches set address = '٢٧ شارع الجلاء، القاهرة', phone = '0223456789'
 where id = (select id from public.branches order by code limit 1);

select t.ok((select address = '٢٧ شارع الجلاء، القاهرة' and phone = '0223456789'
               from public.branches order by code limit 1),
  'a branch keeps the address and the phone the office typed');

-- Clearing them leaves null, never an empty string the paper would print as a blank line.
update public.branches set address = null, phone = null
 where id = (select id from public.branches order by code limit 1);

select t.ok((select address is null and phone is null
               from public.branches order by code limit 1),
  'clearing the two columns leaves no empty string behind');
