-- 0289: the write locks on a product, its sizes and its costs are stated as restrictive policies too.
--
-- 0270 already put catalog.manage on the insert, update and delete policies of models and variants (and on the categories
-- and images around them), and this database grants `authenticated` no write on those tables at all - a direct PATCH is
-- refused at the privilege layer before row-level security is asked. So this is not a hole being closed: it is the same
-- rule stated a second time, as restrictive policies that can only narrow what a permissive policy allows. A future
-- permissive policy on these tables then cannot quietly widen the write path.
--
-- variant_costs was the one table whose select is already restricted to the two office roles (0233) while its writes were
-- not, so its three locks are the one part of this file that adds a condition the table did not already carry.
--
-- The gate is the permission, not a role name: a company's own role (the social role that keeps the product pictures)
-- carries catalog.manage through role_permission_sets, and stock_keeper carries it by default because it buys the stock
-- and types its cost. The doors the console actually uses are unchanged: /v1/admin/models in the API worker
-- (authorizedStorefrontEditor, service role) and create_model_with_variants / set_model_discount as functions.

create policy models_write_needs_catalog_manage on public.models as restrictive
  for insert to public with check (public.has_permission('catalog.manage'));
create policy models_update_needs_catalog_manage on public.models as restrictive
  for update to public using (public.has_permission('catalog.manage')) with check (public.has_permission('catalog.manage'));
create policy models_delete_needs_catalog_manage on public.models as restrictive
  for delete to public using (public.has_permission('catalog.manage'));

create policy variants_write_needs_catalog_manage on public.variants as restrictive
  for insert to public with check (public.has_permission('catalog.manage'));
create policy variants_update_needs_catalog_manage on public.variants as restrictive
  for update to public using (public.has_permission('catalog.manage')) with check (public.has_permission('catalog.manage'));
create policy variants_delete_needs_catalog_manage on public.variants as restrictive
  for delete to public using (public.has_permission('catalog.manage'));

create policy variant_costs_write_needs_the_office on public.variant_costs as restrictive
  for insert to public with check (coalesce(public.current_app_role()::text, '') in ('super_admin','admin'));
create policy variant_costs_update_needs_the_office on public.variant_costs as restrictive
  for update to public using (coalesce(public.current_app_role()::text, '') in ('super_admin','admin'))
  with check (coalesce(public.current_app_role()::text, '') in ('super_admin','admin'));
create policy variant_costs_delete_needs_the_office on public.variant_costs as restrictive
  for delete to public using (coalesce(public.current_app_role()::text, '') in ('super_admin','admin'));
