-- 0254: a branch carries the address and the phone its paper prints.
--
-- Until now those two values lived only in the storefront's own branch list (storefront_settings, setting_key
-- 'branches'), which is page content for customers: a shop could fill the store page and still print a receipt with no
-- address on it, and the console could fill neither. The receipt and the A4 invoice name the branch of the sale, so the
-- branch row is where the two lines belong.
--
-- Both columns are nullable on purpose: a branch the office has not filled in prints its name alone, with no empty
-- line where the address would be. The storefront list is copied across once, by code, so nothing already typed there
-- is lost.
--
-- Safe to run more than once.

begin;

alter table public.branches add column if not exists address text;
alter table public.branches add column if not exists phone text;

update public.branches b
   set address = coalesce(b.address, nullif(btrim(item.value ->> 'address'), '')),
       phone   = coalesce(b.phone,   nullif(btrim(item.value ->> 'phone'), ''))
  from public.storefront_settings s,
       lateral jsonb_array_elements(
         case when jsonb_typeof(s.value -> 'items') = 'array' then s.value -> 'items' else '[]'::jsonb end
       ) as item(value)
 where s.company_id = b.company_id
   and s.setting_key = 'branches'
   and upper(btrim(coalesce(item.value ->> 'code', ''))) = upper(btrim(b.code));

commit;
