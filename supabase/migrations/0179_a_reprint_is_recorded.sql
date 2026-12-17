-- A reprint is a copy, not a new document: it keeps the number and the content, and the log says who printed it and when,
-- so a second copy can be told apart from the first. Nothing here creates an invoice or a number.
create table if not exists public.print_log (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  kind text not null check (kind in ('invoice','label')),
  reference text not null,
  meta jsonb not null default '{}'::jsonb,
  printed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists print_log_lookup on public.print_log(company_id, kind, reference, created_at desc);
alter table public.print_log enable row level security;

drop policy if exists print_log_read on public.print_log;
create policy print_log_read on public.print_log for select using (
  company_id = public.current_company_id()
  and public.current_app_role() in ('super_admin','admin','accountant','online_manager','stock_keeper')
);

revoke all on public.print_log from anon;
grant select on public.print_log to authenticated;

-- The only way in is the function: it stamps the company and the actor from the session, so a print can never claim
-- someone else.
create or replace function public.log_print(p_kind text, p_reference text, p_meta jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_kind not in ('invoice','label') then raise exception 'INVALID_PRINT_KIND'; end if;
  if coalesce(length(trim(p_reference)),0) = 0 then raise exception 'PRINT_REFERENCE_REQUIRED'; end if;
  insert into public.print_log(company_id, kind, reference, meta, printed_by)
  values (public.current_company_id(), p_kind, trim(p_reference), coalesce(p_meta,'{}'::jsonb), auth.uid());
end $$;
revoke all on function public.log_print(text,text,jsonb) from public, anon;
grant execute on function public.log_print(text,text,jsonb) to authenticated;

create or replace function public.print_count(p_kind text, p_reference text)
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from public.print_log
   where company_id = public.current_company_id() and kind = p_kind and reference = p_reference;
$$;
revoke all on function public.print_count(text,text) from public, anon;
grant execute on function public.print_count(text,text) to authenticated;
