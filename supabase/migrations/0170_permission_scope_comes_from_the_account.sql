-- SHARED NUMBER: this file and 0170_branches_view_permission.sql both carry 0170. They are applied in filename order, and the
-- ledger records each file by its full name, so 0170_permission_scope_comes_from_the_account.sql runs second — 0170_branches_view_permission.sql runs the other side of that
-- order. Nothing here depends on the intent of a number; the order is the alphabet. A new migration takes a
-- number nobody has used (see supabase/migrations/README.md).
-- The scope of a request is the account's, not the caller's choice: a branch request is always its own branch,
-- everyone else requests for the company. The parameter stays for compatibility and is ignored.
create or replace function public.request_permission(p_permission text, p_scope text, p_reason text)
returns uuid language plpgsql security definer set search_path = public as $$
declare gid uuid; derived_scope text;
begin
  if public.current_company_id() is null or coalesce(length(trim(p_reason)),0) < 8 then raise exception 'INVALID_PERMISSION_REQUEST'; end if;
  if public.current_app_role() is null or public.current_app_role() = 'cashier' then raise exception 'FORBIDDEN'; end if;
  if not exists (select 1 from public.sensitive_actions where company_id = public.current_company_id() and action_key = p_permission)
     and p_permission <> 'settings.change' then
    raise exception 'UNKNOWN_SENSITIVE_ACTION';
  end if;
  derived_scope := case when public.current_app_role() = 'branch' then 'branch' else 'company' end;
  if exists (select 1 from public.permission_grants where company_id = public.current_company_id() and requested_by = auth.uid()
             and permission = p_permission and status in ('pending','approved') and (expires_at is null or expires_at > now())) then
    raise exception 'REQUEST_ALREADY_OPEN';
  end if;
  insert into public.permission_grants(company_id, permission, scope, requested_by, status, remaining_uses, reason)
  values (public.current_company_id(), p_permission, derived_scope, auth.uid(), 'pending', 1, trim(p_reason)) returning id into gid;
  perform public.write_audit('permission.requested', 'permission_grant', gid::text, null, jsonb_build_object('permission', p_permission, 'scope', derived_scope, 'reason', trim(p_reason)));
  return gid;
end $$;
revoke all on function public.request_permission(text,text,text) from public, anon;
grant execute on function public.request_permission(text,text,text) to authenticated;
