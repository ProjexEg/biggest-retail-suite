-- 0248: the policy helpers answer a visitor with "nothing", not with an error.
--
-- A policy is an expression, and the helpers inside it run as the caller. 0246 closed the public execute grant, and
-- took those helpers with it: an anon read of a table reached the policy, could not execute current_app_role(), and
-- came back as «permission denied for function current_app_role» - a Postgres error, with the internals of the policy
-- in it, where the policy already means "no rows". Measured through PostgREST on the local stack: GET /rest/v1/sales
-- as anon answered 401 with that function error.
--
-- These are the helpers the policies call. Every one is read-only, SECURITY DEFINER and scoped by auth.uid(), which is
-- null for a visitor: they answer null, false or an empty set. Granting them to anon turns the error into the plain
-- denial the policy already gives (the table grant is what stops a visitor reading the row), and keeps a policy from
-- ever depending on an execute grant to something it calls.

grant execute on function public.current_company_id() to anon;
grant execute on function public.current_branch_id() to anon;
grant execute on function public.current_app_role() to anon;
grant execute on function public.my_stock_locations() to anon;
grant execute on function public.can_access_branch(uuid) to anon;
grant execute on function public.can_manage_storefront_grants(uuid, text) to anon;
grant execute on function public.can_edit_storefront_setting(uuid, text) to anon;
grant execute on function public.can_see_notification(uuid, uuid, text[], uuid) to anon;
