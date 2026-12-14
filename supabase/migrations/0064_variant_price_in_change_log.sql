-- 0064: carry a size's own price to the branch program in the change stream.
--
-- The bootstrap page now sends priceMinor per variant; a price changed later must reach the till too, and the
-- change stream payload is the whole row, which names the column price_minor. This adds the same value under
-- priceMinor in the payload so both paths speak one name. Additive: every existing key stays exactly as it was,
-- so an older branch program that does not know the field keeps syncing and simply ignores it.

create or replace function public.write_change_log()
returns trigger language plpgsql security definer set search_path=public as $$
declare row_data jsonb; company uuid;
begin
  row_data:=case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
  if tg_table_name='models' then company:=(row_data->>'company_id')::uuid;
  elsif tg_table_name='variants' then select company_id into company from public.models where id=(row_data->>'model_id')::uuid;
  elsif tg_table_name='branch_offline_quotas' then select company_id into company from public.branches where id=(row_data->>'branch_id')::uuid;
  elsif tg_table_name='customers' then company:=(row_data->>'company_id')::uuid;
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
