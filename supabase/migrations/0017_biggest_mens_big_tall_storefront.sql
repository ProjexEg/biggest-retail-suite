-- BIGGEST storefront: men's big & tall only, cloud-managed brand content and scoped editing.
-- Run through Supabase CLI; do not disable RLS.

alter table public.models
  add column if not exists audience text not null default 'men',
  add column if not exists fit_segment text not null default 'big_tall',
  add column if not exists published boolean not null default false,
  add column if not exists featured boolean not null default false,
  add column if not exists is_new_arrival boolean not null default false,
  add column if not exists compare_at_minor bigint,
  add column if not exists slug text,
  add column if not exists seo_title text,
  add column if not exists seo_description text;

update public.models
set published = false, slug = lower(regexp_replace(coalesce(nullif(code, ''), 'model'), '[^a-zA-Z0-9]+', '-', 'g')) || '-' || left(id::text, 8)
where slug is null or btrim(slug) = '';

alter table public.models drop constraint if exists models_audience_check;
alter table public.models add constraint models_audience_check check (audience = 'men');
alter table public.models drop constraint if exists models_fit_segment_check;
alter table public.models add constraint models_fit_segment_check check (fit_segment = 'big_tall');
alter table public.models drop constraint if exists models_compare_at_minor_check;
alter table public.models add constraint models_compare_at_minor_check check (compare_at_minor is null or compare_at_minor >= base_price_minor);
create unique index if not exists models_company_slug_unique on public.models(company_id, slug);
create index if not exists models_storefront_published_idx on public.models(company_id, published, active, fit_segment, created_at desc);

create or replace function public.ensure_model_storefront_slug()
returns trigger language plpgsql set search_path=public as $$
begin
  if new.slug is null or btrim(new.slug) = '' then
    new.slug := lower(regexp_replace(coalesce(nullif(new.code, ''), 'model'), '[^a-zA-Z0-9]+', '-', 'g')) || '-' || left(coalesce(new.id, gen_random_uuid())::text, 8);
  end if;
  new.audience := 'men';
  new.fit_segment := 'big_tall';
  return new;
end;
$$;
drop trigger if exists models_storefront_defaults on public.models;
create trigger models_storefront_defaults before insert or update of audience,fit_segment,slug,code on public.models
for each row execute function public.ensure_model_storefront_slug();

alter table public.categories
  add column if not exists description text,
  add column if not exists cover_image_url text,
  add column if not exists storefront_visible boolean not null default true,
  add column if not exists sort_order integer not null default 100;

create table if not exists public.storefront_settings (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  setting_key text not null check (setting_key in ('brand','homepage','contact','policies','seo','size_guide','navigation','branches')),
  value jsonb not null default '{}'::jsonb,
  published boolean not null default true,
  version integer not null default 1 check (version > 0),
  created_by uuid references public.profiles(id),
  updated_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(company_id, setting_key)
);

create table if not exists public.storefront_edit_grants (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  setting_key text not null check (setting_key in ('brand','homepage','contact','policies','seo','size_guide','navigation','branches')),
  granted_by uuid not null references public.profiles(id),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  unique(company_id, profile_id, setting_key)
);

create index if not exists storefront_settings_public_idx on public.storefront_settings(company_id, published, setting_key);
create index if not exists storefront_grants_active_idx on public.storefront_edit_grants(company_id, profile_id, setting_key, expires_at) where revoked_at is null;

create or replace function public.can_edit_storefront_setting(p_company uuid, p_key text)
returns boolean language sql stable security definer set search_path=public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.company_id = p_company and p.active = true
      and (
        p.role = 'super_admin'
        or exists (
          select 1 from public.storefront_edit_grants g
          where g.company_id = p_company and g.profile_id = p.id
            and g.setting_key = p_key and g.revoked_at is null and g.expires_at > now()
        )
      )
  );
$$;

create or replace function public.can_manage_storefront_grants(p_company uuid, p_key text)
returns boolean language sql stable security definer set search_path=public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.company_id = p_company and p.active = true
      and (p.role = 'super_admin' or (p.role = 'admin' and public.can_edit_storefront_setting(p_company, p_key)))
  );
$$;

alter table public.storefront_settings enable row level security;
alter table public.storefront_edit_grants enable row level security;

grant select, insert, update on public.storefront_settings to authenticated;
grant select, insert, update, delete on public.storefront_edit_grants to authenticated;

 drop policy if exists storefront_settings_read on public.storefront_settings;
create policy storefront_settings_read on public.storefront_settings
for select to authenticated
using (company_id = public.current_company_id());

drop policy if exists storefront_settings_insert on public.storefront_settings;
create policy storefront_settings_insert on public.storefront_settings
for insert to authenticated
with check (company_id = public.current_company_id() and public.can_edit_storefront_setting(company_id, setting_key));

drop policy if exists storefront_settings_update on public.storefront_settings;
create policy storefront_settings_update on public.storefront_settings
for update to authenticated
using (company_id = public.current_company_id() and public.can_edit_storefront_setting(company_id, setting_key))
with check (company_id = public.current_company_id() and public.can_edit_storefront_setting(company_id, setting_key));

drop policy if exists storefront_grants_read on public.storefront_edit_grants;
create policy storefront_grants_read on public.storefront_edit_grants
for select to authenticated
using (company_id = public.current_company_id());

drop policy if exists storefront_grants_insert on public.storefront_edit_grants;
create policy storefront_grants_insert on public.storefront_edit_grants
for insert to authenticated
with check (
  company_id = public.current_company_id()
  and granted_by = auth.uid()
  and public.can_manage_storefront_grants(company_id, setting_key)
  and exists (select 1 from public.profiles target where target.id = profile_id and target.company_id = company_id and target.active = true)
  and expires_at <= now() + interval '24 hours'
);

drop policy if exists storefront_grants_update on public.storefront_edit_grants;
create policy storefront_grants_update on public.storefront_edit_grants
for update to authenticated
using (company_id = public.current_company_id() and public.can_manage_storefront_grants(company_id, setting_key))
with check (company_id = public.current_company_id() and public.can_manage_storefront_grants(company_id, setting_key));

drop policy if exists storefront_grants_delete on public.storefront_edit_grants;
create policy storefront_grants_delete on public.storefront_edit_grants
for delete to authenticated
using (company_id = public.current_company_id() and public.can_manage_storefront_grants(company_id, setting_key));

-- Version the configuration and add an immutable audit entry for every change.
create or replace function public.audit_storefront_setting_change()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  insert into public.audit_logs(company_id, actor_id, action, entity, entity_id, before_data, after_data)
  values (
    coalesce(new.company_id, old.company_id), auth.uid(),
    case when tg_op = 'INSERT' then 'storefront.setting.created' else 'storefront.setting.updated' end,
    'storefront_setting', coalesce(new.setting_key, old.setting_key),
    case when tg_op = 'INSERT' then null else old.value end,
    case when tg_op = 'DELETE' then null else new.value end
  );
  if tg_op = 'DELETE' then return old; end if;
  new.version := case when tg_op = 'INSERT' then greatest(new.version, 1) else old.version + 1 end;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;
drop trigger if exists storefront_settings_audit on public.storefront_settings;
create trigger storefront_settings_audit before insert or update on public.storefront_settings
for each row execute function public.audit_storefront_setting_change();

-- Safe, editable defaults. These are brand defaults, not sample product/stock records.
insert into public.storefront_settings(company_id, setting_key, value, published)
select c.id, seed.setting_key, seed.value, seed.setting_key <> 'policies'
from public.companies c
cross join (values
 ('brand', '{"name":"BIGGEST","tagline":"ملابس رجالي بمقاسات كبيرة","description":"أزياء رجالية بمقاسات كبيرة تجمع بين الراحة والقصّة المتوازنة والتفاصيل العملية.","logoUrl":"/brand/logo-black.png","country":"مصر","currency":"EGP"}'::jsonb),
 ('homepage', '{"announcement":"ملابس رجالي بمقاسات كبيرة — مقاسات متوفرة بوضوح لكل موديل","heroEyebrow":"BIG & TALL MENSWEAR","heroTitle":"مقاسك الحقيقي. أسلوبك الكامل.","heroDescription":"اكتشف ملابس رجالي مصممة للمقاسات الكبيرة، مع تفاصيل المقاس والتوفر لكل قطعة.","heroImageUrl":"","featuredTitle":"اختيارات BIGGEST","newArrivalsTitle":"أحدث الموديلات","trustLine":"مقاسات كبيرة · تفاصيل واضحة · خدمة عملاء محلية"}'::jsonb),
 ('contact', '{"phone":"","whatsapp":"","email":"","facebookUrl":"","instagramUrl":"","tiktokUrl":"","youtubeUrl":"","mapsUrl":""}'::jsonb),
 ('policies', '{"shipping":"","exchange":"","returns":"","payment":"","lastUpdated":""}'::jsonb),
 ('seo', '{"siteTitle":"BIGGEST | ملابس رجالي مقاسات كبيرة","description":"تسوق ملابس رجالي بمقاسات كبيرة من BIGGEST. اكتشف التيشيرتات والقمصان والبناطيل والجاكيتات بمقاسات كبيرة، مع معرفة المقاسات والتوفر قبل الطلب.","ogImageUrl":"","twitterHandle":""}'::jsonb),
 ('size_guide', '{"unit":"cm","note":"يُرجى إدخال قياسات القطع الفعلية بعد قياس عينات كل موديل؛ لا تعتمد على قياسات تقديرية غير مؤكدة.","sizes":["2XL","3XL","4XL","5XL","6XL","7XL","8XL"]}'::jsonb),
 ('navigation', '{"links":[{"label":"الرئيسية","href":"/"},{"label":"كل المنتجات","href":"/shop"},{"label":"وصل حديثًا","href":"/new-arrivals"},{"label":"المجموعات","href":"/collections"},{"label":"دليل المقاسات","href":"/size-guide"}]}'::jsonb),
 ('branches', '{"showBranches":true,"intro":"زوروا BIGGEST في أقرب فرع إليكم.","items":[]}'::jsonb)
) as seed(setting_key, value)
on conflict (company_id, setting_key) do nothing;

-- Restrict anonymous/authenticated access to business stock and employee records remains unchanged.
-- Public visitors access this content only through the server-side Worker, which uses its secret key.
notify pgrst, 'reload schema';
