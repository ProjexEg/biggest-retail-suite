-- Rollback for 0289: the three tables go back to a company check on writes, as 0001/0007/0239 left them.
--
-- This reopens the write 0289 closed: any signed-in account of the company can change a product's price, its variants'
-- prices and its cost through PostgREST with the publishable key.

drop policy if exists models_write_needs_catalog_manage on public.models;
drop policy if exists models_update_needs_catalog_manage on public.models;
drop policy if exists models_delete_needs_catalog_manage on public.models;
drop policy if exists variants_write_needs_catalog_manage on public.variants;
drop policy if exists variants_update_needs_catalog_manage on public.variants;
drop policy if exists variants_delete_needs_catalog_manage on public.variants;
drop policy if exists variant_costs_write_needs_the_office on public.variant_costs;
drop policy if exists variant_costs_update_needs_the_office on public.variant_costs;
drop policy if exists variant_costs_delete_needs_the_office on public.variant_costs;
