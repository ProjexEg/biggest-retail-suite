-- One log for everything that comes out of a printer, not one per screen. The kinds are the documents the console prints
-- today and the ones it will print next; an unknown kind is refused, so the log stays readable.
alter table public.print_log drop constraint if exists print_log_kind_check;
alter table public.print_log add constraint print_log_kind_check check (kind in (
  'invoice','receipt','label','order_sheet','purchase_order','return_slip','transfer','report','other'
));

create or replace function public.log_print(p_kind text, p_reference text, p_meta jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare allowed boolean := true;
begin
  if p_kind not in ('invoice','receipt','label','order_sheet','purchase_order','return_slip','transfer','report','other') then
    raise exception 'INVALID_PRINT_KIND';
  end if;
  if coalesce(length(trim(p_reference)),0) = 0 then raise exception 'PRINT_REFERENCE_REQUIRED'; end if;

  if public.current_app_role() = 'branch' then
    -- A branch prints its own branch's documents. Orders and sales carry a branch_id; a reference that is neither, or
    -- belongs to another branch, is refused here rather than on the screen.
    allowed := exists (
      select 1 from public.online_orders o
       where o.company_id = public.current_company_id() and o.id::text = trim(p_reference)
         and o.branch_id = public.current_branch_id()
    ) or exists (
      select 1 from public.sales s
       where s.company_id = public.current_company_id() and s.id::text = trim(p_reference)
         and s.branch_id = public.current_branch_id()
    ) or p_kind = 'label';
    if not allowed then raise exception 'FORBIDDEN'; end if;
  end if;

  insert into public.print_log(company_id, kind, reference, meta, printed_by)
  values (public.current_company_id(), p_kind, trim(p_reference), coalesce(p_meta,'{}'::jsonb), auth.uid());
end $$;
revoke all on function public.log_print(text,text,jsonb) from public, anon;
grant execute on function public.log_print(text,text,jsonb) to authenticated;

-- Who printed, when, and whether it was the first copy or a repeat - one query for any screen that shows the count.
create or replace function public.print_history(p_kind text, p_reference text, p_limit int default 20)
returns table(printed_at timestamptz, printed_by_name text, copy_no int) language sql stable security definer set search_path = public as $$
  select l.created_at, coalesce(p.full_name, '—'), row_number() over (order by l.created_at)::int
    from public.print_log l left join public.profiles p on p.id = l.printed_by
   where l.company_id = public.current_company_id() and l.kind = p_kind and l.reference = p_reference
   order by l.created_at desc
   limit greatest(1, least(coalesce(p_limit,20), 100));
$$;
revoke all on function public.print_history(text,text,int) from public, anon;
grant execute on function public.print_history(text,text,int) to authenticated;
