-- 0108: a double tap on a slow connection answers with the expense it already wrote, not a duplicate-key error.
CREATE OR REPLACE FUNCTION public.create_expense(p_branch uuid, p_cashbox uuid, p_category text, p_amount_minor bigint, p_description text, p_client_key uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  begin
    insert into public.expenses(company_id,branch_id,cashbox_id,category,amount_minor,description,created_by,client_key)
    values(c,p_branch,p_cashbox,trim(p_category),p_amount_minor,trim(p_description),uid,p_client_key) returning id into eid;
  exception when unique_violation then
    -- Two taps that land at the same moment both pass the check above; the unique index stops the second write, and it
    -- answers with the expense that already exists instead of a raw duplicate-key error the console cannot explain.
    select id into eid from public.expenses where company_id = c and client_key = p_client_key;
    if eid is not null then return eid; end if;
    raise;
  end;
  if p_cashbox is not null then
    insert into public.cashbox_movements(cashbox_id,kind,amount_minor,reference_type,reference_id,created_by,reason)
    values(p_cashbox,'expense',p_amount_minor,'expense',eid,uid,trim(p_description));
  end if;
  insert into public.audit_logs(company_id,actor_id,branch_id,action,entity,entity_id,after_data)
  values(c,uid,p_branch,'expense.created','expense',eid::text,jsonb_build_object('category',p_category,'amountMinor',p_amount_minor,'clientKey',p_client_key));
  return eid;
end $function$
