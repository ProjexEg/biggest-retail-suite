-- 0207: an expense can be voided, and the cash it took out goes back.
--
-- Expenses were append-only: a mistyped figure could never be corrected from the console, only lived with. A hard
-- delete is the wrong answer - the money left the drawer and that has to stay visible - so a void marks the row,
-- records who voided it and why, and puts the same amount back into the same cashbox as an income movement.
-- The row itself stays in the ledger, struck through on screen and excluded from every total.

alter table public.expenses add column if not exists voided_at timestamptz;
alter table public.expenses add column if not exists voided_by uuid references public.profiles;
alter table public.expenses add column if not exists void_reason text;

create or replace function public.void_expense(p_expense uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare e public.expenses%rowtype; c uuid := public.current_company_id(); uid uuid := auth.uid(); me text := public.current_app_role();
begin
  select * into e from public.expenses where id = p_expense and company_id = c for update;
  if not found then raise exception 'EXPENSE_NOT_FOUND'; end if;
  if e.voided_at is not null then raise exception 'EXPENSE_ALREADY_VOID'; end if;
  if me not in ('super_admin','admin','accountant','branch_manager') then raise exception 'FORBIDDEN'; end if;
  if me = 'branch_manager' and e.branch_id is distinct from (select branch_id from public.profiles where id = uid) then
    raise exception 'FORBIDDEN_BRANCH';
  end if;
  if length(trim(coalesce(p_reason,''))) < 3 then raise exception 'REASON_REQUIRED'; end if;

  update public.expenses set voided_at = now(), voided_by = uid, void_reason = trim(p_reason) where id = p_expense;

  -- The drawer gets the money back as its own movement, so the cashbox balance and the expense ledger agree again
  -- without either of them losing the history of what happened.
  if e.cashbox_id is not null then
    insert into public.cashbox_movements(cashbox_id, kind, amount_minor, reference_type, reference_id, created_by, reason)
    values(e.cashbox_id, 'income', e.amount_minor, 'expense_void', e.id, uid, 'إلغاء مصروف: ' || trim(p_reason));
  end if;

  insert into public.audit_logs(company_id, actor_id, branch_id, action, entity, entity_id, before_data, after_data)
  values(c, uid, e.branch_id, 'expense.voided', 'expense', e.id::text,
    jsonb_build_object('amount_minor', e.amount_minor, 'category', e.category),
    jsonb_build_object('voided', true, 'reason', trim(p_reason)));
end $$;

revoke all on function public.void_expense(uuid, text) from public, anon;
grant execute on function public.void_expense(uuid, text) to authenticated, service_role;
