-- 0130: a setting the office changes has to reach the till, or the till is enforcing a rule nobody set.
--
-- pos.max_discount_percent, customers.cashier_sees_full_phone and returns.max_reprints are read by the counter,
-- and until now nothing carried them there: the till had no settings at all. This puts both settings tables on
-- the same change feed the catalogue and the supplier list use, so the value of each key AND the definition that
-- carries its default reach every branch. The definition has to travel too: the till uses the definition's
-- default when no value has been set, and it must not invent a default for a setting it has never heard of.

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
  else if tg_op='DELETE' then return old; else return new; end if; end if;
  if tg_table_name='variants' and row_data ? 'price_minor' then
    row_data := row_data || jsonb_build_object('priceMinor', row_data->'price_minor');
  end if;
  if company is not null then
    -- setting_definitions has no id of its own: the key is the identity, so the entry carries a stable uuid
    -- derived from the company and the key. entity_id is NOT NULL, and the till reads the key from the payload.
    insert into public.change_log(company_id,entity,entity_id,operation,payload)
    values(company,tg_table_name,
      coalesce((row_data->>'id')::uuid, md5(company::text||':'||(row_data->>'key'))::uuid),
      tg_op,row_data);
  end if;
  if tg_op='DELETE' then return old; else return new; end if;
end $$;

drop trigger if exists settings_change_log on public.settings_versions;
create trigger settings_change_log after insert or update or delete on public.settings_versions
  for each row execute function public.write_change_log();

drop trigger if exists setting_definitions_change_log on public.setting_definitions;
create trigger setting_definitions_change_log after insert or update or delete on public.setting_definitions
  for each row execute function public.write_change_log();
