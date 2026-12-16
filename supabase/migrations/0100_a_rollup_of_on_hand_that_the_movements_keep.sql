-- 0100 — a per-location per-variant on-hand rollup, kept by the movements themselves.
--
-- The stock screen read inventory_balances, which re-adds the whole movement ledger on every page request. The view stays
-- exactly as it is and remains the definition of the truth; this table is a copy of its on_hand column, moved by the same
-- rows that move stock, so the screen can read it without aggregating. It is only ever written by the trigger below and by
-- the backfill at the end of this file.

create table if not exists public.stock_rollup (
  company_id uuid not null references public.companies(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  variant_id uuid not null references public.variants(id) on delete cascade,
  on_hand bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (location_id, variant_id)
);

alter table public.stock_rollup enable row level security;
drop policy if exists stock_rollup_company on public.stock_rollup;
create policy stock_rollup_company on public.stock_rollup for all
  using (company_id = public.current_company_id()) with check (company_id = public.current_company_id());
drop policy if exists server_operator_denied on public.stock_rollup;
create policy server_operator_denied on public.stock_rollup for all
  using ((select public.current_app_role()) is distinct from 'server_operator'::public.app_role);
grant select on public.stock_rollup to authenticated;

create or replace function public.apply_stock_movement_to_rollup()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.stock_rollup (company_id, location_id, variant_id, on_hand)
    values (new.company_id, new.location_id, new.variant_id, new.quantity_delta)
    on conflict (location_id, variant_id) do update
      set on_hand = public.stock_rollup.on_hand + excluded.on_hand, updated_at = now();
    return null;
  end if;
  if tg_op = 'UPDATE' then
    -- A movement that changes place has to leave the old pair before it lands on the new one.
    if new.location_id is distinct from old.location_id or new.variant_id is distinct from old.variant_id then
      update public.stock_rollup set on_hand = on_hand - old.quantity_delta, updated_at = now()
       where location_id = old.location_id and variant_id = old.variant_id;
      insert into public.stock_rollup (company_id, location_id, variant_id, on_hand)
      values (new.company_id, new.location_id, new.variant_id, new.quantity_delta)
      on conflict (location_id, variant_id) do update
        set on_hand = public.stock_rollup.on_hand + excluded.on_hand, updated_at = now();
    else
      update public.stock_rollup set on_hand = on_hand + (new.quantity_delta - old.quantity_delta), updated_at = now()
       where location_id = new.location_id and variant_id = new.variant_id;
    end if;
    return null;
  end if;
  -- DELETE
  update public.stock_rollup set on_hand = on_hand - old.quantity_delta, updated_at = now()
   where location_id = old.location_id and variant_id = old.variant_id;
  return null;
end $$;

drop trigger if exists stock_movements_rollup on public.stock_movements;
create trigger stock_movements_rollup
  after insert or update or delete on public.stock_movements
  for each row execute function public.apply_stock_movement_to_rollup();

-- Backfill from the ledger, which is the same arithmetic the view does.
insert into public.stock_rollup (company_id, location_id, variant_id, on_hand)
select company_id, location_id, variant_id, sum(quantity_delta)
  from public.stock_movements group by company_id, location_id, variant_id
on conflict (location_id, variant_id) do update
  set on_hand = excluded.on_hand, updated_at = now();

-- The equality check the rollup is held to: every row, both directions, no sample.
create or replace function public.stock_rollup_diff()
returns table (location_id uuid, variant_id uuid, rollup_on_hand bigint, view_on_hand bigint, kind text)
language sql stable security definer set search_path to 'public' as $$
  select coalesce(r.location_id, b.location_id), coalesce(r.variant_id, b.variant_id), r.on_hand, b.on_hand,
         case when r.location_id is null then 'missing_from_rollup' when b.location_id is null then 'extra_in_rollup' else 'different' end
    from public.stock_rollup r
    full join (select location_id, variant_id, sum(quantity_delta) as on_hand
                 from public.stock_movements group by location_id, variant_id) b
      on b.location_id = r.location_id and b.variant_id = r.variant_id
   where r.location_id is null or b.location_id is null or r.on_hand is distinct from b.on_hand
$$;
revoke all on function public.stock_rollup_diff() from public, anon;
grant execute on function public.stock_rollup_diff() to authenticated;
