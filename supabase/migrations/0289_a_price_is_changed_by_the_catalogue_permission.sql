-- 0289: a price, a size or a cost is changed by the catalogue permission, not by anyone signed in.
--
-- models and variants carried one permissive policy each - `company_isolation_models` (0001) and `variants_company`
-- (0007) - both `for all` with a company check and no role. variant_costs was the same for writes (0239), while its
-- select is already restricted to the two office roles (0233). So any signed-in account could send
-- `PATCH /rest/v1/models?id=eq.…` with the publishable key the console ships in its own bundle and change cost_minor
-- (which the estimated profit is computed from) or base_price_minor / variants.price_minor (which the shop charges).
--
-- Every write this console actually makes to these three tables already goes through a door that checks a permission:
--   models      - PATCH/DELETE /v1/admin/models/:id in the API worker (authorizedStorefrontEditor, 'catalog'), and
--                 create_model_with_variants / set_model_discount as functions.
--   variants    - create_model_with_variants, and the API worker's variant replace inside the same model route.
--   variant_costs - the purchasing functions (0233/0250).
-- Nothing in the console writes these tables through PostgREST directly, and the worker talks to the database with the
-- service role, which row-level security does not touch. So these policies close the direct path and change no working
-- path.
--
-- The gate is the permission, not a role name: `catalog.manage` is what the catalogue functions already ask for, and a
-- company's own role (a custom role such as the social one that keeps the product pictures) carries it through
-- role_permission_sets. Costs stay with the two office roles, the same two that may already read them.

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
