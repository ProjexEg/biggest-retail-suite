-- Rollback for 0291: the six child-table indexes go away again.
drop index if exists public.sale_lines_sale_idx;
drop index if exists public.sale_payments_sale_idx;
drop index if exists public.return_lines_return_idx;
drop index if exists public.online_order_lines_order_idx;
drop index if exists public.stock_intake_lines_intake_idx;
drop index if exists public.transfer_lines_transfer_idx;
