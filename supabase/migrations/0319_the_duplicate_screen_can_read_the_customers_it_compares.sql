-- 0319 - the duplicate-customer screen can read the customers it is asked to compare.
--
-- find_duplicate_customers has been a plain SQL function since 0028: it reads customers, online_orders and sales, and
-- none of those tables answer a signed-in user directly - the console reaches customers only through definer
-- functions. So the call failed with "permission denied for table customers" for every role, super admin included,
-- and the panel that shows duplicate customers opened on an error. Read on a local copy of the database with the
-- 31 Dec tree, as the super admin.
--
-- It is now definer, like merge_customers beside it, and asks the same permission that merging asks before it reads
-- anything: whoever may merge customers is who the duplicates are shown to.

create or replace function public.find_duplicate_customers()
returns table(group_key text, customer_id uuid, name text, phone_normalized text, phone_last4 text, governorate text, created_at timestamp with time zone, online_orders bigint, sales bigint)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
begin
  if public.current_app_role() is null or not public.has_permission('customers.merge') then raise exception 'FORBIDDEN'; end if;
  return query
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
     order by d.k, b.created_at;
end $function$;
revoke all on function public.find_duplicate_customers() from public, anon;
grant execute on function public.find_duplicate_customers() to authenticated;
