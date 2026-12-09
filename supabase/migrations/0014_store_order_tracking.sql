-- Fast order tracking lookup; no customer address or payment data is exposed.
create index if not exists online_orders_company_order_no_idx
  on public.online_orders(company_id, order_no);
