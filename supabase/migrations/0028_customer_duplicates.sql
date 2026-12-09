-- 0028: customer duplicate detection and a NON-destructive merge.
-- Posted sales are immutable (0007), so a merge never rewrites them: the duplicate is marked merged_into the surviving
-- customer, its phone numbers become aliases of the survivor, and mutable records (online orders, offline id maps) are re-pointed.
alter table public.customers
  add column if not exists merged_into uuid references public.customers(id),
  add column if not exists merged_at timestamptz;
create index if not exists customers_active_idx on public.customers(company_id, updated_at desc) where merged_into is null;

create or replace function public.find_duplicate_customers()
returns table(group_key text, customer_id uuid, name text, phone_normalized text, phone_last4 text, governorate text, created_at timestamptz, online_orders bigint, sales bigint)
language sql stable security invoker set search_path = public as $$
  with base as (
    select c.id, c.name, c.phone_normalized, c.phone_last4, c.governorate, c.created_at,
           'phone:' || right(regexp_replace(c.phone_normalized, '\D', '', 'g'), 10) as k_phone,
           'name:' || lower(btrim(regexp_replace(c.name, '\s+', ' ', 'g'))) || ':' || c.phone_last4 as k_name
      from public.customers c
     where c.company_id = public.current_company_id() and c.merged_into is null),
  keyed as (select id, k_phone as k from base union select id, k_name from base),
  dup as (select k from keyed group by k having count(*) > 1)
  select d.k, b.id, b.name, b.phone_normalized, b.phone_last4, b.governorate, b.created_at,
         (select count(*) from public.online_orders o where o.customer_id = b.id),
         (select count(*) from public.sales s where s.customer_id = b.id)
    from dup d join keyed kd on kd.k = d.k join base b on b.id = kd.id
   order by d.k, b.created_at
$$;
grant execute on function public.find_duplicate_customers() to authenticated;

create or replace function public.merge_customers(p_keep uuid, p_drop uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare c uuid := public.current_company_id(); keep public.customers%rowtype; drop_c public.customers%rowtype; moved integer;
begin
  if public.current_app_role() is null or public.current_app_role()::text not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  if p_keep = p_drop then raise exception 'SAME_CUSTOMER'; end if;
  if coalesce(length(trim(p_reason)), 0) < 5 then raise exception 'REASON_REQUIRED'; end if;
  select * into keep from public.customers where id = p_keep and company_id = c and merged_into is null for update;
  if not found then raise exception 'KEEP_CUSTOMER_NOT_FOUND'; end if;
  select * into drop_c from public.customers where id = p_drop and company_id = c and merged_into is null for update;
  if not found then raise exception 'DROP_CUSTOMER_NOT_FOUND'; end if;
  -- the duplicate's phone becomes an alias of the survivor (so lookups by that number resolve to the survivor)
  update public.customers set phone_normalized = 'merged:' || p_drop::text, merged_into = p_keep, merged_at = now(), updated_at = now() where id = p_drop;
  insert into public.customer_phone_aliases(customer_id, phone_normalized) values (p_keep, drop_c.phone_normalized) on conflict (phone_normalized) do update set customer_id = excluded.customer_id;
  update public.customer_phone_aliases set customer_id = p_keep where customer_id = p_drop;
  update public.online_orders set customer_id = p_keep where customer_id = p_drop and company_id = c;
  get diagnostics moved = row_count;
  update public.sync_customer_id_map set canonical_customer_id = p_keep where canonical_customer_id = p_drop and company_id = c;
  update public.customers set tags = (select coalesce(array_agg(distinct t), '{}') from unnest(keep.tags || drop_c.tags) t), updated_at = now() where id = p_keep;
  perform public.write_audit('customer.merged', 'customer', p_keep::text, jsonb_build_object('merged_customer', p_drop, 'name', drop_c.name, 'phone', drop_c.phone_normalized),
    jsonb_build_object('survivor', p_keep, 'orders_moved', moved, 'reason', trim(p_reason)));
end $$;
revoke all on function public.merge_customers(uuid,uuid,text) from public, anon;
grant execute on function public.merge_customers(uuid,uuid,text) to authenticated;

notify pgrst, 'reload schema';
