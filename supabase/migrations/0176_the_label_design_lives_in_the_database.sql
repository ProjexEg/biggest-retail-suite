-- The label design is a setting, not code: a super admin sets the logo, the fields that show, the font size and the label
-- size once, and every print afterwards follows it. One row per company.
create table if not exists public.label_templates (
  company_id uuid primary key references public.companies(id) on delete cascade,
  width_mm numeric(5,1) not null default 50 check (width_mm between 20 and 120),
  height_mm numeric(5,1) not null default 30 check (height_mm between 15 and 120),
  font_size int not null default 8 check (font_size between 5 and 16),
  logo_url text,
  show jsonb not null default '{"name":true,"code":true,"size":true,"color":true,"price":false,"qr":true,"barcode":true}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
alter table public.label_templates enable row level security;

drop policy if exists label_templates_read on public.label_templates;
create policy label_templates_read on public.label_templates for select
  using (company_id = public.current_company_id());

-- Only a super admin changes the design, and the audit trail says who.
drop policy if exists label_templates_write on public.label_templates;
create policy label_templates_write on public.label_templates for all
  using (company_id = public.current_company_id() and public.current_app_role() = 'super_admin')
  with check (company_id = public.current_company_id() and public.current_app_role() = 'super_admin');

revoke all on public.label_templates from anon;
grant select, insert, update on public.label_templates to authenticated;

insert into public.label_templates(company_id) select id from public.companies
on conflict (company_id) do nothing;
