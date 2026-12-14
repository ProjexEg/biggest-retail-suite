-- 0049_server_operator_hidden_from_others.sql
-- The acceptance run found that a branch manager could list the operator's profile row. The
-- restrictive policy only blinded the operator itself; nothing stopped other roles from seeing it.
-- Only super_admin and admin may see a server_operator profile at all.
drop policy if exists server_operator_hidden on public.profiles;
create policy server_operator_hidden on public.profiles as restrictive for select to authenticated
  using (
    role <> 'server_operator'
    or public.current_app_role() in ('super_admin','admin')
    or id = auth.uid()
  );
