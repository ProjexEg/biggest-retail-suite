-- A branch may reprint its own branch's invoices, and nothing else. The rule lives in the function, so it holds whatever
-- the screen shows: a branch account that sends another branch's order id is refused, not quietly served.
create or replace function public.log_print(p_kind text, p_reference text, p_meta jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare allowed boolean := true;
begin
  if p_kind not in ('invoice','label') then raise exception 'INVALID_PRINT_KIND'; end if;
  if coalesce(length(trim(p_reference)),0) = 0 then raise exception 'PRINT_REFERENCE_REQUIRED'; end if;

  if public.current_app_role() = 'branch' then
    -- The reference is the document's id. An online order or a sale counts as the branch's own when its branch_id is the
    -- caller's branch; anything else - another branch, a missing document - is refused.
    allowed := exists (
      select 1 from public.online_orders o
       where o.company_id = public.current_company_id()
         and o.id::text = trim(p_reference)
         and o.branch_id = public.current_branch_id()
    ) or exists (
      select 1 from public.sales s
       where s.company_id = public.current_company_id()
         and s.id::text = trim(p_reference)
         and s.branch_id = public.current_branch_id()
    );
    if not allowed then raise exception 'FORBIDDEN'; end if;
  end if;

  insert into public.print_log(company_id, kind, reference, meta, printed_by)
  values (public.current_company_id(), p_kind, trim(p_reference), coalesce(p_meta,'{}'::jsonb), auth.uid());
end $$;
revoke all on function public.log_print(text,text,jsonb) from public, anon;
grant execute on function public.log_print(text,text,jsonb) to authenticated;

-- A branch reads the prints it made itself, so the count it sees is its own copies, never another branch's.
drop policy if exists print_log_read on public.print_log;
create policy print_log_read on public.print_log for select using (
  company_id = public.current_company_id()
  and (
    public.current_app_role() in ('super_admin','admin','accountant','online_manager','stock_keeper')
    or (public.current_app_role() = 'branch' and printed_by = auth.uid())
  )
);
