-- Expenses are a finance action: the declared permission matrix gives branch_manager no finance permission
-- and the console shows him no finance screen, but create_expense accepted his token and wrote a real expense.
-- The function now refuses him, and nothing else about it changes.
CREATE OR REPLACE FUNCTION public.create_expense(p_branch uuid, p_cashbox uuid, p_category text, p_amount_minor bigint, p_description text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c uuid:=public.current_company_id(); eid uuid; uid uuid:=auth.uid();
begin
  if c is null or public.current_app_role() not in ('super_admin','admin','accountant') then raise exception 'FORBIDDEN'; end if;
  if p_amount_minor<=0 or p_amount_minor>100000000000 or length(trim(p_category))<2 or length(trim(coalesce(p_description,'')))<3 then raise exception 'INVALID_EXPENSE'; end if;
  if p_branch is not null and not exists(select 1 from public.branches where id=p_branch and company_id=c and active) then raise exception 'INVALID_BRANCH'; end if;
  if public.current_app_role()='branch_manager' and p_branch is distinct from (select branch_id from public.profiles where id=uid) then raise exception 'FORBIDDEN_BRANCH'; end if;
  if p_cashbox is not null and not exists(select 1 from public.cashboxes where id=p_cashbox and company_id=c and active and (p_branch is null or branch_id=p_branch)) then raise exception 'INVALID_CASHBOX'; end if;
  insert into public.expenses(company_id,branch_id,cashbox_id,category,amount_minor,description,created_by)
  values(c,p_branch,p_cashbox,trim(p_category),p_amount_minor,trim(p_description),uid) returning id into eid;
  if p_cashbox is not null then
    insert into public.cashbox_movements(cashbox_id,kind,amount_minor,reference_type,reference_id,created_by,reason)
    values(p_cashbox,'expense',p_amount_minor,'expense',eid,uid,trim(p_description));
  end if;
  insert into public.audit_logs(company_id,actor_id,branch_id,action,entity,entity_id,after_data)
  values(c,uid,p_branch,'expense.created','expense',eid::text,jsonb_build_object('category',p_category,'amountMinor',p_amount_minor));
  return eid;
end $function$
;
