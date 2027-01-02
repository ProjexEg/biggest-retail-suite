-- 0319 rollback: the plain SQL function as it stood before, which failed for every signed-in role.
-- Generated from the snapshot taken 2026-12-31 04:05 UTC.

CREATE OR REPLACE FUNCTION public.find_duplicate_customers()
 RETURNS TABLE(group_key text, customer_id uuid, name text, phone_normalized text, phone_last4 text, governorate text, created_at timestamp with time zone, online_orders bigint, sales bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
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
$function$

revoke all on function public.find_duplicate_customers() from public, anon;
grant execute on function public.find_duplicate_customers() to authenticated;
