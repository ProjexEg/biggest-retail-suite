-- Private company setting. Permission to edit the catalogue does not grant access to this setting.
create table public.catalog_image_upload_limits (
  company_id uuid primary key references public.companies(id) on delete cascade,
  limit_mib smallint not null check (limit_mib between 1 and 10)
);
alter table public.catalog_image_upload_limits enable row level security;
revoke all on public.catalog_image_upload_limits from public, anon, authenticated;
grant select on public.catalog_image_upload_limits to service_role;

create function public.get_catalog_upload_limit_internal(p_company uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select coalesce((select limit_mib::integer from public.catalog_image_upload_limits where company_id = p_company), 6);
$$;
revoke all on function public.get_catalog_upload_limit_internal(uuid) from public, anon, authenticated;
grant execute on function public.get_catalog_upload_limit_internal(uuid) to service_role;

create function public.catalog_upload_limit_for_super_admin(p_limit integer default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  company uuid := public.current_company_id();
  old_limit integer;
begin
  if company is null or public.current_app_role()::text is distinct from 'super_admin' then
    raise exception 'SUPER_ADMIN_REQUIRED';
  end if;
  old_limit := public.get_catalog_upload_limit_internal(company);
  if p_limit is null then return old_limit; end if;
  if p_limit not between 1 and 10 then raise exception 'INVALID_IMAGE_LIMIT'; end if;
  -- Serializes edits for the company and keeps the audit line paired to its old value.
  perform 1 from public.companies where id = company for update;
  old_limit := public.get_catalog_upload_limit_internal(company);
  if old_limit <> p_limit then
    insert into public.catalog_image_upload_limits(company_id, limit_mib) values(company, p_limit)
      on conflict(company_id) do update set limit_mib=excluded.limit_mib;
    insert into public.audit_logs(company_id,actor_id,action,entity,entity_id)
      values(company,auth.uid(),'storefront.image_limit_updated','catalog_settings',company::text);
  end if;
  return p_limit;
end;
$$;
revoke all on function public.catalog_upload_limit_for_super_admin(integer) from public, anon;
grant execute on function public.catalog_upload_limit_for_super_admin(integer) to authenticated;
