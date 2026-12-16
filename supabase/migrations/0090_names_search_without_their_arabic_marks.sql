-- A shop types a product name the way it is written on the shelf, not the way it is stored: «بليزر», «بَلِيزر»,
-- «بلـيزر», «إيشارب» or «ايشارب». Until now only the exact stored spelling matched, so a name carrying harakat,
-- a tatweel, or a different alef returned an empty list and the product looked absent.
--
-- fold_arabic() reduces a name to the shape people search with: harakat and tatweel dropped, أ إ آ folded to ا,
-- ى to ي, ة to ه. It is immutable so a generated column can hold it, and each searched name column gets one plus a
-- trigram index, so `ilike '%term%'` on the folded column is fast rather than a scan.
create or replace function public.fold_arabic(value text) returns text
language sql immutable parallel safe as $$
  select translate(
           regexp_replace(coalesce(value, ''), '[\u064B-\u065F\u0670\u0640]', '', 'g'),
           'أإآٱىة',
           'اااايه'
         )
$$;

alter table public.models    add column if not exists name_normalized text generated always as (public.fold_arabic(name)) stored;
alter table public.customers add column if not exists name_normalized text generated always as (public.fold_arabic(name)) stored;
alter table public.profiles  add column if not exists full_name_normalized text generated always as (public.fold_arabic(full_name)) stored;

create index if not exists models_name_normalized_trgm    on public.models    using gin (name_normalized gin_trgm_ops);
create index if not exists customers_name_normalized_trgm on public.customers using gin (name_normalized gin_trgm_ops);
create index if not exists profiles_name_normalized_trgm  on public.profiles  using gin (full_name_normalized gin_trgm_ops);
