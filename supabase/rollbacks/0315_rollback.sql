-- Rollback for 0315: the column is readable by every signed-in account again, and the two functions go.
-- The console keeps working either way: it reads the number through the functions.

grant select (phone_normalized) on public.customers to authenticated;
drop function if exists public.customer_phone_full(uuid);
drop function if exists public.order_customer_phone(uuid);
drop function if exists public.customer_lookup_by_phone(text);
