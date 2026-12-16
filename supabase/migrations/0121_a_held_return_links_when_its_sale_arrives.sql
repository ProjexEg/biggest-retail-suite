create or replace function public.link_unmatched_returns(p_company uuid, p_branch uuid, p_invoice_no text)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_sale uuid; v_n int := 0;
begin
  if nullif(btrim(coalesce(p_invoice_no,'')),'') is null then return 0; end if;
  select id into v_sale from public.sales
   where company_id = p_company and branch_id = p_branch and invoice_no = p_invoice_no;
  if v_sale is null then return 0; end if;
  with linked as (
    update public.returns set original_sale_id = v_sale
     where branch_id = p_branch and original_sale_id is null and original_invoice_no = p_invoice_no
    returning 1)
  select count(*) into v_n from linked;
  return v_n;
end $function$;
