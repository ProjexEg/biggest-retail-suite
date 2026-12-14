-- 0053: "sign out everywhere" deletes the session rows too, so the count the console shows is real.
-- Deleting the refresh token alone already makes the session unusable, but the session row lingered and the
-- count came back 0 when GoTrue had already revoked the token itself after a password change.
create or replace function public.revoke_user_sessions(p_user uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare v_sessions integer; v_tokens integer;
begin
  delete from auth.refresh_tokens where user_id = p_user::text;
  get diagnostics v_tokens = row_count;
  delete from auth.sessions where user_id = p_user;
  get diagnostics v_sessions = row_count;
  return greatest(v_sessions, v_tokens);
end $$;
revoke all on function public.revoke_user_sessions(uuid) from public;
revoke all on function public.revoke_user_sessions(uuid) from anon, authenticated;
grant execute on function public.revoke_user_sessions(uuid) to service_role;
