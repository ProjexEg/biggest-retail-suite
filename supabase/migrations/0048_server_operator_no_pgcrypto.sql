-- 0048_server_operator_no_pgcrypto.sql
-- The acceptance run found that this project has no pgcrypto: digest() and gen_random_bytes()
-- do not exist, so issuing or redeeming a ticket failed. Rewritten against built-ins only:
-- a 128-bit token from two UUIDs, hashed with sha256().
create or replace function public.issue_server_signin(p_user uuid, p_minutes int default 30)
returns text language plpgsql security definer set search_path = public as $$
declare v_token text; v_company uuid;
begin
  if public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  select company_id into v_company from public.profiles where id = p_user and role = 'server_operator' and active;
  if v_company is null or v_company <> public.current_company_id() then raise exception 'NOT_A_SERVER_OPERATOR'; end if;
  v_token := replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
  insert into public.server_signin_tickets(company_id, user_id, issued_by, token_hash, expires_at)
  values (v_company, p_user, auth.uid(), encode(sha256(convert_to(v_token,'utf8')),'hex'),
          now() + make_interval(mins => greatest(5, least(p_minutes, 240))));
  insert into public.audit_logs(company_id, actor_id, action, entity, entity_id, after_data)
  values (v_company, auth.uid(), 'server.signin_issued', 'profile', p_user::text, jsonb_build_object('minutes', p_minutes));
  return v_token;
end $$;

create or replace function public.redeem_server_signin(p_token text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_user uuid; v_hash text := encode(sha256(convert_to(coalesce(p_token,''),'utf8')),'hex');
begin
  select user_id into v_user from public.server_signin_tickets
   where token_hash = v_hash and used_at is null and expires_at > now()
   for update;
  if v_user is null then raise exception 'TICKET_INVALID'; end if;
  update public.server_signin_tickets set used_at = now() where token_hash = v_hash;
  insert into public.audit_logs(company_id, actor_id, action, entity, entity_id)
  select company_id, v_user, 'server.signin_redeemed', 'profile', v_user::text from public.profiles where id = v_user;
  return v_user;
end $$;
revoke all on function public.issue_server_signin(uuid,int) from public, anon;
revoke all on function public.redeem_server_signin(text) from public, anon;
grant execute on function public.issue_server_signin(uuid,int) to authenticated;
grant execute on function public.redeem_server_signin(text) to authenticated;
