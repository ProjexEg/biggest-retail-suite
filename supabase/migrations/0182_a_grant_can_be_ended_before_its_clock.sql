-- A super admin can end a grant before its clock runs out. The row records who ended it and when, the same way it
-- records who approved it, and the effect is immediate: the expiry is set to now, so every reader - the database policy
-- and the screen - sees a dead grant on the next look.
alter table public.permission_grants add column if not exists revoked_by uuid references public.profiles(id) on delete set null;
alter table public.permission_grants add column if not exists revoked_at timestamptz;

create or replace function public.revoke_permission_grant(p_grant uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.current_app_role() <> 'super_admin' then raise exception 'SUPER_ADMIN_REQUIRED'; end if;
  update public.permission_grants
     set status = 'expired', expires_at = now(), revoked_by = (select id from public.profiles where id = auth.uid()), revoked_at = now()
   where id = p_grant and company_id = public.current_company_id() and status in ('pending','approved');
  if not found then raise exception 'REQUEST_NOT_OPEN'; end if;
  perform public.write_audit('permission.revoked', 'permission_grant', p_grant::text, null,
                             jsonb_build_object('reason', nullif(trim(coalesce(p_reason,'')), '')));
end $$;
revoke all on function public.revoke_permission_grant(uuid,text) from public, anon;
grant execute on function public.revoke_permission_grant(uuid,text) to authenticated;
