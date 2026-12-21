-- Rollback for 0296: a barcode is unique across the system again, and the denormalised company goes away.
drop index if exists public.variants_company_barcode_key;
alter table public.variants add constraint variants_barcode_key unique (barcode);
drop trigger if exists variants_carry_their_model_company on public.variants;
drop function if exists public.a_variant_carries_its_model_company();
drop index if exists public.variants_company_idx;
alter table public.variants drop column if exists company_id;
