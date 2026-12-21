-- Rollback for 0294: a sale dated ahead is written again.
drop trigger if exists sales_are_not_dated_ahead on public.sales;
drop function if exists public.a_sale_is_not_dated_ahead();
