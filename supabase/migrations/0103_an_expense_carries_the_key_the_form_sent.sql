-- 0103 — an expense carries the key the form generated.
--
-- Proved live: submitting the same expense twice wrote two expenses and took the money out of the cashbox twice. The form
-- now sends a key, the table keeps it, and a second submission of the same key answers with the expense that already
-- exists instead of writing another. document_key is not used for this: it holds the path of an attached document.

alter table public.expenses add column if not exists client_key uuid;
create unique index if not exists expenses_client_key_key on public.expenses(company_id, client_key) where client_key is not null;

create or replace function public.create_expense(
  p_branch uuid, p_cashbox uuid, p_category text, p_amount_minor bigint, p_description text, p_client_key uuid default null)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare c uuid:=public.current_company_id(); eid uuid; uid uuid:=auth.uid(); v_balance bigint;
begin
  if c is null or public.current_app_role() not in ('super_admin','admin','accountant') then raise exception 'FORBIDDEN'; end if;
  -- The same key twice is the same expense: answer with it instead of taking the money twice.
  if p_client_key is not null then
    select id into eid from public.expenses where company_id = c and client_key = p_client_key;
    if eid is not null then return eid; end if;
  end if;
  if p_amount_minor<=0 or p_amount_minor>100000000000 or length(trim(p_category))<2 or length(trim(coalesce(p_description,'')))<3 then raise exception 'INVALID_EXPENSE'; end if;
  if p_branch is not null and not exists(select 1 from public.branches where id=p_branch and company_id=c and active) then raise exception 'INVALID_BRANCH'; end if;
  if public.current_app_role()='branch_manager' and p_branch is distinct from (select branch_id from public.profiles where id=uid) then raise exception 'FORBIDDEN_BRANCH'; end if;
  if p_cashbox is not null and not exists(select 1 from public.cashboxes where id=p_cashbox and company_id=c and active and (p_branch is null or branch_id=p_branch)) then raise exception 'INVALID_CASHBOX'; end if;
  if p_cashbox is not null then
    perform 1 from public.cashboxes where id=p_cashbox for update;
    select coalesce(sum(case m.kind when 'opening' then m.amount_minor when 'sale' then m.amount_minor when 'income' then m.amount_minor when 'transfer_in' then m.amount_minor when 'closing_adjustment' then m.amount_minor else -m.amount_minor end),0)
      into v_balance from public.cashbox_movements m where m.cashbox_id=p_cashbox;
    if v_balance - p_amount_minor < 0 then
      raise exception 'رصيد الخزينة لا يكفي لهذا المصروف: المتاح % قرش والمطلوب % قرش', v_balance, p_amount_minor;
    end if;
  end if;
  insert into public.expenses(company_id,branch_id,cashbox_id,category,amount_minor,description,created_by,client_key)
  values(c,p_branch,p_cashbox,trim(p_category),p_amount_minor,trim(p_description),uid,p_client_key) returning id into eid;
  if p_cashbox is not null then
    insert into public.cashbox_movements(cashbox_id,kind,amount_minor,reference_type,reference_id,created_by,reason)
    values(p_cashbox,'expense',p_amount_minor,'expense',eid,uid,trim(p_description));
  end if;
  insert into public.audit_logs(company_id,actor_id,branch_id,action,entity,entity_id,after_data)
  values(c,uid,p_branch,'expense.created','expense',eid::text,jsonb_build_object('category',p_category,'amountMinor',p_amount_minor,'clientKey',p_client_key));
  return eid;
end $$;

revoke all on function public.create_expense(uuid,uuid,text,bigint,text,uuid) from public, anon;
grant execute on function public.create_expense(uuid,uuid,text,bigint,text,uuid) to authenticated;
drop function if exists public.create_expense(uuid,uuid,text,bigint,text);
