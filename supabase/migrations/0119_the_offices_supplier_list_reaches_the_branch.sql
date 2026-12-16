-- The office's supplier list has to reach the branch, so a cashier returning goods picks a supplier the office
-- already knows instead of typing a name that becomes a second one.
--
-- suppliers had no change-log trigger at all, so nothing about it ever left the cloud. This adds it to the same
-- writer the other mirrored tables use, and a trigger that fires on insert, update and delete.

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
  else if tg_op='DELETE' then return old; else return new; end if; end if;
  if tg_table_name='variants' and row_data ? 'price_minor' then
    row_data := row_data || jsonb_build_object('priceMinor', row_data->'price_minor');
  end if;
  if company is not null then
    insert into public.change_log(company_id,entity,entity_id,operation,payload)
    values(company,tg_table_name,(row_data->>'id')::uuid,tg_op,row_data);
  end if;
  if tg_op='DELETE' then return old; else return new; end if;
end $$;

drop trigger if exists suppliers_change_log on public.suppliers;
create trigger suppliers_change_log after insert or update or delete on public.suppliers
  for each row execute function public.write_change_log();
