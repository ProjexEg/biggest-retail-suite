-- 0291: the six child tables find their parent by an index, not by reading the whole table.
--
-- sale_lines.sale_id, sale_payments.sale_id, return_lines.return_id, online_order_lines.order_id,
-- stock_intake_lines.intake_id and transfer_lines.transfer_id carry no index at all (Postgres does not index a foreign
-- key by itself). Every read of one invoice's lines, every return screen that asks what came back on a sale, and the
-- sales_unified_lines view the reports are built on, join on those columns - so each of them reads the child table end
-- to end. The documents themselves are indexed; their rows were not.

create index if not exists sale_lines_sale_idx on public.sale_lines(sale_id);
create index if not exists sale_payments_sale_idx on public.sale_payments(sale_id);
create index if not exists return_lines_return_idx on public.return_lines(return_id);
create index if not exists online_order_lines_order_idx on public.online_order_lines(order_id);
create index if not exists stock_intake_lines_intake_idx on public.stock_intake_lines(intake_id);
create index if not exists transfer_lines_transfer_idx on public.transfer_lines(transfer_id);
