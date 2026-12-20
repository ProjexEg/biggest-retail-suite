-- 0212 — the setting the screens were missing: where an online order's money goes.
--
-- Proved before this: `online_payment_settings` (0105) decides which cashbox receives an online order's money, and
-- nothing in any app could write it — so the row was either written by hand or never written, and an order marked
-- paid never reached a cashbox. This adds the row rules and one permission-checked function, so the console can set
-- the destination from a screen instead of a hand-written insert.

-- ---------------------------------------------------------------------------------------------
-- Where an online order's money goes
-- ---------------------------------------------------------------------------------------------
alter table public.online_payment_settings enable row level security;

drop policy if exists online_payment_settings_read on public.online_payment_settings;
create policy online_payment_settings_read on public.online_payment_settings
  for select to authenticated
  using (company_id = public.current_company_id());

-- Writing stays with the function below: one row per company, checked against the cashbox the company owns, and
-- audited. A direct insert would let any signed-in member point the money at any cashbox they could guess.
revoke insert, update, delete on public.online_payment_settings from anon, authenticated;
grant select on public.online_payment_settings to authenticated;

create or replace function public.set_online_payment_destination(p_cashbox uuid, p_enabled boolean, p_note text default null)
returns void language plpgsql security definer set search_path to 'public' as $$
declare company uuid; before_row public.online_payment_settings%rowtype;
begin
  company := public.current_company_id();
  if company is null then raise exception 'FORBIDDEN'; end if;
  if public.current_app_role() not in ('super_admin','admin') or not public.has_permission('settings.manage') then
    raise exception 'FORBIDDEN';
  end if;
  -- A destination that is on must name a cashbox this company owns; an empty destination is a real choice.
  if p_enabled and p_cashbox is null then raise exception 'CASHBOX_REQUIRED'; end if;
  if p_cashbox is not null and not exists(select 1 from public.cashboxes where id = p_cashbox and company_id = company) then
    raise exception 'CASHBOX_NOT_FOUND';
  end if;
  select * into before_row from public.online_payment_settings where company_id = company;
  insert into public.online_payment_settings(company_id, cashbox_id, enabled, note)
  values (company, p_cashbox, coalesce(p_enabled, false), nullif(trim(coalesce(p_note, '')), ''))
  on conflict (company_id) do update set
    cashbox_id = excluded.cashbox_id,
    enabled = excluded.enabled,
    note = excluded.note,
    updated_at = now();
  perform public.write_audit('online_payment.destination_changed', 'online_payment_settings', company::text,
    case when before_row.company_id is null then null else to_jsonb(before_row) end,
    jsonb_build_object('cashbox_id', p_cashbox, 'enabled', p_enabled, 'note', p_note));
end $$;

revoke all on function public.set_online_payment_destination(uuid,boolean,text) from public, anon;
grant execute on function public.set_online_payment_destination(uuid,boolean,text) to authenticated;
