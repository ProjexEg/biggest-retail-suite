-- 0230_a_hold_takes_the_branch_quota_and_gives_it_back.sql
-- The offline quota is what a branch may sell with no internet. A unit the online store is holding at that branch is not
-- part of it: the shirt is promised to a customer who paid online, and the till must stop offering it the moment the
-- hold exists. Until now a hold left the quota untouched, so the branch sold the held unit at the counter and the only
-- trace was a negative balance (0228 now flags it, but a flag after the customer left is not a fix).
--
-- Every hold taken at a branch location now takes its units out of that branch's quota, and puts them back the moment
-- the hold ends without a sale: cancelled by the office, expired by the hold timer, or re-reserved; and a delivered
-- order that comes back puts the unit on the shelf again, so it gives its quota back too. A fulfilled order
-- keeps the deduction, because the unit really left the shelf.
--
-- quota_taken remembers what this hold took, so the return is exact and cannot happen twice: the restore runs only for a
-- hold that took something, and zeroes it as it gives it back.
alter table public.stock_reservations add column if not exists quota_taken integer not null default 0;

create or replace function public.take_branch_quota_for_hold() returns trigger language plpgsql security definer set search_path=public as $$
declare b uuid; left_units int;
begin
  select branch_id into b from public.locations where id=new.location_id and kind='branch' and active;
  if b is null then return new; end if;
  select greatest(0, allocated-consumed) into left_units
    from public.branch_offline_quotas where branch_id=b and variant_id=new.variant_id for update;
  if coalesce(left_units,0)<=0 then return new; end if;
  new.quota_taken := least(new.quantity, left_units);
  update public.branch_offline_quotas
     set allocated = allocated - new.quota_taken, version = version + 1
   where branch_id=b and variant_id=new.variant_id;
  return new;
end $$;

create or replace function public.give_branch_quota_back() returns trigger language plpgsql security definer set search_path=public as $$
declare b uuid; on_hand bigint; other_holds bigint; row_q public.branch_offline_quotas%rowtype; give int;
begin
  -- Only a hold that ends without a sale gives its units back. A fulfilled order keeps them: the shirt left the shop.
  if coalesce(old.quota_taken,0)<=0 then return new; end if;
  if not ((new.status in ('cancelled','expired') and old.status='active') or (new.status='returned' and old.status in ('active','consumed'))) then return new; end if;
  select branch_id into b from public.locations where id=new.location_id and kind='branch';
  if b is not null then
    select * into row_q from public.branch_offline_quotas where branch_id=b and variant_id=new.variant_id for update;
    if found then
      -- What the shelf can still offer offline: the units actually there, minus the holds still standing, minus what the
      -- branch may already sell under its remaining quota. A hold is only given back up to that room, so a unit sold at
      -- the counter while the hold was open cannot come back as a second promise.
      select coalesce(sr.on_hand,0) into on_hand from public.stock_rollup sr where sr.location_id=new.location_id and sr.variant_id=new.variant_id;
      select coalesce(sum(quantity),0) into other_holds from public.stock_reservations
       where location_id=new.location_id and variant_id=new.variant_id and status='active' and expires_at>now() and id<>new.id;
      give := least(old.quota_taken, greatest(0, coalesce(on_hand,0) - other_holds - (row_q.allocated - row_q.consumed)));
      if give>0 then
        update public.branch_offline_quotas set allocated = allocated + give, version = version + 1
         where branch_id=b and variant_id=new.variant_id;
      end if;
    end if;
  end if;
  new.quota_taken := 0;
  return new;
end $$;

drop trigger if exists stock_reservations_take_quota on public.stock_reservations;
create trigger stock_reservations_take_quota before insert on public.stock_reservations
  for each row execute function public.take_branch_quota_for_hold();

drop trigger if exists stock_reservations_give_quota on public.stock_reservations;
create trigger stock_reservations_give_quota before update of status on public.stock_reservations
  for each row execute function public.give_branch_quota_back();
