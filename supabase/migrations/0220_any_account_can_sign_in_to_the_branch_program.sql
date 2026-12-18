-- 0220 — a switch for the branch program: this branch's accounts only, or any active account in the company.
--
-- The till refuses an account whose branch is not the PC's own branch (apps/branch-agent/src/staff-auth.ts). During a
-- trial that is the wrong behaviour: the shop wants to sign in with any account, look around, and close the switch
-- again. The switch is a setting, not a code path: a row here. No row, or allow_any_account = false, keeps today's
-- rule exactly, so an install that never touches it behaves as it always did.
create table if not exists public.branch_program_settings(
  company_id uuid primary key references public.companies(id) on delete cascade,
  allow_any_account boolean not null default false,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);

alter table public.branch_program_settings enable row level security;

-- Everyone in the company may read the switch: the till has to know before it turns an account away. Nobody writes the
-- table - the only writer is the function below, so a branch user cannot open it for himself.
drop policy if exists branch_program_settings_read on public.branch_program_settings;
create policy branch_program_settings_read on public.branch_program_settings
  for select using (company_id = public.current_company_id());

revoke all on public.branch_program_settings from anon;
grant select on public.branch_program_settings to authenticated;

create or replace function public.set_branch_program_any_account(p_allow boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.current_company_id(); v_before boolean;
begin
  -- Super admin only, and said so in the database rather than only in the screen: this switch lets any account in the
  -- company open the till, and that is not a decision a branch user makes for himself.
  if v_company is null or public.current_app_role() is distinct from 'super_admin' then raise exception 'FORBIDDEN'; end if;
  select allow_any_account into v_before from public.branch_program_settings where company_id = v_company for update;
  insert into public.branch_program_settings(company_id, allow_any_account, updated_by, updated_at)
  values (v_company, coalesce(p_allow, false), auth.uid(), now())
  on conflict (company_id) do update
    set allow_any_account = excluded.allow_any_account,
        updated_by = excluded.updated_by,
        updated_at = now();
  perform public.write_audit('branch_program.allow_any_account', 'branch_program_settings', v_company::text,
    jsonb_build_object('allow_any_account', coalesce(v_before, false)),
    jsonb_build_object('allow_any_account', coalesce(p_allow, false)));
  return coalesce(p_allow, false);
end $$;

revoke all on function public.set_branch_program_any_account(boolean) from public, anon;
grant execute on function public.set_branch_program_any_account(boolean) to authenticated;
