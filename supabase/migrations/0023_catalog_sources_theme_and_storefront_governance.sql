-- 0023: imported-product provenance, theme/marketing storefront groups, and storefront editing that follows the
-- central governance registry (admins edit freely unless the super admin turns a group into "grant required").

-- ---------------------------------------------------------------------------------------------
-- New storefront setting groups: visual theme and marketing/tracking identifiers
-- ---------------------------------------------------------------------------------------------
alter table public.storefront_settings drop constraint if exists storefront_settings_setting_key_check;
alter table public.storefront_settings add constraint storefront_settings_setting_key_check
  check (setting_key in ('brand','homepage','contact','policies','seo','size_guide','navigation','branches','catalog','theme','marketing'));
alter table public.storefront_edit_grants drop constraint if exists storefront_edit_grants_setting_key_check;
alter table public.storefront_edit_grants add constraint storefront_edit_grants_setting_key_check
  check (setting_key in ('brand','homepage','contact','policies','seo','size_guide','navigation','branches','catalog','theme','marketing'));

-- ---------------------------------------------------------------------------------------------
-- Storefront edit authorisation = super admin | admin with permission + level 'free' | explicit time-boxed grant
-- ---------------------------------------------------------------------------------------------
create or replace function public.can_edit_storefront_setting_for(p_user uuid, p_company uuid, p_key text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = p_user and p.company_id = p_company and p.active
      and (
        p.role = 'super_admin'
        or (p.role = 'admin'
            and coalesce((select rp.allowed from public.role_permissions rp where rp.company_id = p_company and rp.role = 'admin' and rp.permission = 'storefront.manage'), false)
            and coalesce((select sa.level from public.sensitive_actions sa where sa.company_id = p_company and sa.action_key = 'storefront.' || p_key), 'grant_required') = 'free')
        or exists (select 1 from public.storefront_edit_grants g
                   where g.company_id = p_company and g.profile_id = p.id and g.setting_key = p_key
                     and g.revoked_at is null and g.expires_at > now())
      )
  )
$$;
revoke all on function public.can_edit_storefront_setting_for(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.can_edit_storefront_setting_for(uuid,uuid,text) to service_role;

create or replace function public.can_edit_storefront_setting(p_company uuid, p_key text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.can_edit_storefront_setting_for(auth.uid(), p_company, p_key)
$$;
grant execute on function public.can_edit_storefront_setting(uuid,text) to authenticated;

insert into public.sensitive_actions(company_id, action_key, level, description)
select c.id, 'storefront.' || k.key, k.level, k.descr
  from public.companies c
  cross join (values
    ('catalog','free','إدارة المنتجات والتصنيفات والصور'),
    ('brand','free','الاسم والشعار والوصف'),
    ('homepage','free','محتوى الصفحة الرئيسية'),
    ('contact','free','الهاتف وواتساب والسوشيال ميديا'),
    ('navigation','free','روابط التنقل والفوتر'),
    ('branches','free','عناوين الفروع وساعات العمل'),
    ('size_guide','free','دليل المقاسات'),
    ('seo','free','بيانات SEO وصورة المشاركة'),
    ('theme','free','ألوان وخطوط المتجر'),
    ('marketing','free','Meta Pixel ومعرفات التتبع'),
    ('policies','grant_required','سياسات الشحن والاستبدال والاسترجاع')
  ) as k(key, level, descr)
on conflict do nothing;

-- seed_company_governance() is extended so brand-new companies get the same storefront defaults.
create or replace function public.seed_company_storefront_governance(p_company uuid)
returns void language sql security definer set search_path = public as $$
  insert into public.sensitive_actions(company_id, action_key, level, description) values
    (p_company, 'storefront.catalog', 'free', 'إدارة المنتجات والتصنيفات والصور'),
    (p_company, 'storefront.brand', 'free', 'الاسم والشعار والوصف'),
    (p_company, 'storefront.homepage', 'free', 'محتوى الصفحة الرئيسية'),
    (p_company, 'storefront.contact', 'free', 'الهاتف وواتساب والسوشيال ميديا'),
    (p_company, 'storefront.navigation', 'free', 'روابط التنقل والفوتر'),
    (p_company, 'storefront.branches', 'free', 'عناوين الفروع وساعات العمل'),
    (p_company, 'storefront.size_guide', 'free', 'دليل المقاسات'),
    (p_company, 'storefront.seo', 'free', 'بيانات SEO وصورة المشاركة'),
    (p_company, 'storefront.theme', 'free', 'ألوان وخطوط المتجر'),
    (p_company, 'storefront.marketing', 'free', 'Meta Pixel ومعرفات التتبع'),
    (p_company, 'storefront.policies', 'grant_required', 'سياسات الشحن والاستبدال والاسترجاع')
  on conflict do nothing
$$;
revoke all on function public.seed_company_storefront_governance(uuid) from public, anon, authenticated;

-- RPCs that were hard-wired to "super admin or temporary grant" now use the same helper through auth.uid().
-- create_model_with_variants already calls can_edit_storefront_setting(c,'catalog'), so it inherits the new rule.

-- ---------------------------------------------------------------------------------------------
-- Provenance of imported products and their images (legal traceability; imports are always drafts)
-- ---------------------------------------------------------------------------------------------
create table if not exists public.product_sources (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  model_id uuid not null references public.models(id) on delete cascade,
  source_url text not null check (source_url ~ '^https://'),
  source_host text not null,
  source_title text,
  rights_basis text not null check (rights_basis in ('own_product','supplier_permission','licensed','public_domain')),
  rights_note text,
  rights_confirmed_by uuid not null references public.profiles(id),
  imported_at timestamptz not null default now(),
  images_mode text not null check (images_mode in ('none','copied_to_storage','linked_external')),
  raw jsonb not null default '{}'::jsonb,
  unique (model_id)
);
create index if not exists product_sources_company_idx on public.product_sources(company_id, imported_at desc);
alter table public.product_sources enable row level security;
drop policy if exists product_sources_company_read on public.product_sources;
create policy product_sources_company_read on public.product_sources for select using (company_id = public.current_company_id());
grant select on public.product_sources to authenticated;

alter table public.model_images
  add column if not exists origin text not null default 'upload' check (origin in ('upload','imported_copy','external_link','demo')),
  add column if not exists source_url text;

-- storage_key may be (a) an R2 object key, (b) an https URL (external link), or (c) a store-relative /demo-media/ path.
alter table public.model_images drop constraint if exists model_images_storage_key_shape;
alter table public.model_images add constraint model_images_storage_key_shape
  check (length(storage_key) <= 1000
         and (storage_key ~ '^[A-Za-z0-9][A-Za-z0-9/_.-]{2,200}$' or storage_key ~ '^https://[^[:space:]]+$' or storage_key ~ '^/demo-media/[A-Za-z0-9/_.-]{3,200}$'));
