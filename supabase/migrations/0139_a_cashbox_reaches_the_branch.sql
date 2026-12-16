-- 0139: the branch learns whether it has a cashbox, before it refunds money into one.
-- (Renumbered from the branch side's 0132, which collided with the cloud's 0132. Body unchanged.)
--
-- A refund with no cashbox to land in is money the office cannot record. The cloud refuses such a return when
-- the till pushes it, but by then the customer has walked out with the cash. The till needs to know up front, so
-- the branch's cashboxes travel on the same change feed as everything else it mirrors.

create or replace function public.write_change_log()
returns trigger language plpgsql security definer set search_path=public as $$
declare row_data jsonb; company uuid;
begin
  row_data:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
  if tg_table_name='models' then company:=(row_data->>'company_id')::uuid;
  elsif tg_table_name='variants' then select company_id into company from public.models where id=(row_data->>'model_id')::uuid;
  elsif tg_table_name='branch_offline_quotas' then select company_id into company from public.branches where id=(row_data->>'branch_id')::uuid;
  elsif tg_table_name='customers' then company:=(row_data->>'company_id')::uuid;
  elsif tg_table_name='suppliers' then company:=(row_data->>'company_id')::uuid;
  elsif tg_table_name='settings_versions' then company:=(row_data->>'company_id')::uuid;
  elsif tg_table_name='setting_definitions' then company:=(row_data->>'company_id')::uuid;
  elsif tg_table_name='cashboxes' then company:=(row_data->>'company_id')::uuid;
  else if tg_op='DELETE' then return old; else return new; end if; end if;
  if tg_table_name='variants' and row_data ? 'price_minor' then
    row_data := row_data || jsonb_build_object('priceMinor', row_data->'price_minor');
  end if;
  if company is not null then
    insert into public.change_log(company_id,entity,entity_id,operation,payload)
    values(company,tg_table_name,
      coalesce((row_data->>'id')::uuid, md5(company::text||':'||(row_data->>'key'))::uuid),
      tg_op,row_data);
  end if;
  if tg_op='DELETE' then return old; else return new; end if;
end $$;

drop trigger if exists cashboxes_change_log on public.cashboxes;
create trigger cashboxes_change_log after insert or update or delete on public.cashboxes
  for each row execute function public.write_change_log();
