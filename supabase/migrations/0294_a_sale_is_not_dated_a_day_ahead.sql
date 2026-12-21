-- 0294: a sale dated more than a day ahead is refused, and the refusal names the device clock.
--
-- The sale's occurred_at comes from the branch device's own clock. Nothing checked it, so a device whose clock is wrong -
-- or a screen that let a date be typed - wrote invoices dated days ahead: ten of them on this database, the furthest on
-- 27 December, 17,595.00 EGP of revenue that had not happened yet. 0284 stopped them from inflating a drawer, but every
-- report whose range reaches those days still counts them.
--
-- A clock can be a few hours out and still be a working till, so the guard is deliberately loose: a sale more than a day
-- ahead is refused with a code the console turns into «ساعة الجهاز مش مظبوطة…», and anything inside that day passes.
-- The trigger sits on the table rather than in one function, so every path that writes a sale answers to it.

create or replace function public.a_sale_is_not_dated_ahead()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.occurred_at > now() + interval '1 day' then
    raise exception 'SALE_DATED_AHEAD';
  end if;
  return new;
end $$;

drop trigger if exists sales_are_not_dated_ahead on public.sales;
create trigger sales_are_not_dated_ahead
  before insert on public.sales
  for each row execute function public.a_sale_is_not_dated_ahead();
