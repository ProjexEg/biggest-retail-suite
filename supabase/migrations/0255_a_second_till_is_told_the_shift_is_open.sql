-- 0255: a second till is told the branch's shift is already open, in words it can act on.
--
-- 0147 made a branch's day one shift, enforced by a unique index on (branch, Cairo date). A second till that opened
-- its own drawer therefore hit that index, and what reached the cashier was the raw Postgres sentence about a
-- constraint name - which the till could not act on, and which it retried every hour for as long as the machine lived.
--
-- The rule stays exactly as it is: one shift per branch per day. What changes is the refusal. The trigger below
-- raises SHIFT_ALREADY_OPEN - the same name the console already knows - before the index can speak, so the outbox
-- carries a code instead of a paragraph, the office translates it into an Arabic sentence, and the till keeps the
-- event as 'rejected' instead of pushing it forever.
--
-- The row is NOT silently dropped: a shift is money, and a machine whose shift vanished without a word is worse off
-- than one that is told to work on the branch's shift. The device-side answer (a till adopts the branch's open shift
-- when it opens one) is in apps/branch-agent/src/server.ts; this is the cloud's own answer for a till that opened
-- offline, before it could see the other one.
--
-- Safe to run more than once.

create or replace function public.cash_shift_one_a_day_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if exists (
    select 1 from public.cash_shifts cs
     where cs.branch_id = new.branch_id
       and cs.id <> new.id
       and (cs.opened_at at time zone 'Africa/Cairo')::date = (new.opened_at at time zone 'Africa/Cairo')::date
  ) then
    raise exception 'SHIFT_ALREADY_OPEN';
  end if;
  return new;
end $$;

revoke all on function public.cash_shift_one_a_day_guard() from public, anon, authenticated;

drop trigger if exists cash_shift_one_a_day_guard on public.cash_shifts;
create trigger cash_shift_one_a_day_guard
  before insert on public.cash_shifts
  for each row execute function public.cash_shift_one_a_day_guard();
