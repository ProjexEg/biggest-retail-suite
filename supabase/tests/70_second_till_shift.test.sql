-- 70: one shift per branch per day, and the second till is told so by name (0255).
--
-- The rule is 0147's; this pins the refusal. A till that opened its own drawer on a day the branch already has a
-- shift open gets SHIFT_ALREADY_OPEN - the code the console translates and the till stops retrying - and not the raw
-- Postgres sentence about a unique index, which the person at the counter cannot act on.

select t.logout();

select t.ok(exists (select 1 from pg_trigger where tgname = 'cash_shift_one_a_day_guard' and not tgisinternal),
  'the guard trigger exists on the shifts table');

-- 0256: the guard runs as its owner with a pinned search path, so the row it looks for is seen whoever fires it.
-- (No logged-in caller can reach this table directly - `authenticated` holds SELECT only - so the refusal has to be
-- guaranteed by the function's own rights, not by the caller's.)
select t.ok((select prosecdef from pg_proc where proname = 'cash_shift_one_a_day_guard'),
  'the guard runs as its owner, not as the caller');

select t.ok((select coalesce(array_to_string(proconfig, ','), '') from pg_proc where proname = 'cash_shift_one_a_day_guard')
            like '%search_path=public, pg_temp%',
  'the guard pins its search path');

-- The branch opens its shift for the day, from the office's own machine.
insert into public.cash_shifts(id, branch_id, device_id, cashier_id, opened_at, opening_cash_minor)
select '00000000-0000-4000-8000-00000000a001'::uuid, b.id, 'office', p.id, timestamptz '2026-12-19 09:00:00+02', 10000
  from (select id from public.branches order by code limit 1) b, (select id from public.profiles order by id limit 1) p;

-- A second till's own drawer on the same branch day is refused by name, not by constraint text.
select t.fails($$
  insert into public.cash_shifts(id, branch_id, device_id, cashier_id, opened_at, opening_cash_minor)
  select '00000000-0000-4000-8000-00000000a002'::uuid, branch_id, 'till-2', cashier_id, opened_at + interval '2 hours', 5000
    from public.cash_shifts where id = '00000000-0000-4000-8000-00000000a001'::uuid
$$, 'SHIFT_ALREADY_OPEN', 'a second shift on the same branch day is refused as SHIFT_ALREADY_OPEN');

-- The next day is a new day: the same branch opens its shift as usual.
with ins as (
  insert into public.cash_shifts(id, branch_id, device_id, cashier_id, opened_at, opening_cash_minor)
  select '00000000-0000-4000-8000-00000000a003'::uuid, branch_id, 'till-2', cashier_id, opened_at + interval '1 day', 7000
    from public.cash_shifts where id = '00000000-0000-4000-8000-00000000a001'::uuid
  returning id
)
select t.ok((select id from ins) = '00000000-0000-4000-8000-00000000a003'::uuid, 'the next day opens normally');

-- A different branch on the same day is its own day.
with ins as (
  insert into public.cash_shifts(id, branch_id, device_id, cashier_id, opened_at, opening_cash_minor)
  select '00000000-0000-4000-8000-00000000a004'::uuid, b.id, 'till-3', s.cashier_id, s.opened_at, 3000
    from (select id from public.branches order by code desc limit 1) b,
         public.cash_shifts s where s.id = '00000000-0000-4000-8000-00000000a001'::uuid
  returning id
)
select t.ok((select id from ins) = '00000000-0000-4000-8000-00000000a004'::uuid, 'another branch keeps its own shift that day');
