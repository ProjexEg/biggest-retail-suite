-- BIGGEST catalog management permissions and safe publishing defaults.
-- Existing models are unpublished once so the brand team can verify each SKU,
-- imagery, sizes, price, and inventory before it becomes public.
alter table public.models alter column published set default false;
update public.models set published = false;

alter table public.storefront_settings drop constraint if exists storefront_settings_setting_key_check;
alter table public.storefront_settings add constraint storefront_settings_setting_key_check
  check (setting_key in ('brand','homepage','contact','policies','seo','size_guide','navigation','branches','catalog'));

alter table public.storefront_edit_grants drop constraint if exists storefront_edit_grants_setting_key_check;
alter table public.storefront_edit_grants add constraint storefront_edit_grants_setting_key_check
  check (setting_key in ('brand','homepage','contact','policies','seo','size_guide','navigation','branches','catalog'));

notify pgrst, 'reload schema';
