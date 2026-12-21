-- 99: the six child tables find their parent by an index.
--
-- 0291: sale_lines.sale_id, sale_payments.sale_id, return_lines.return_id, online_order_lines.order_id,
-- stock_intake_lines.intake_id and transfer_lines.transfer_id carried no index at all - Postgres does not index a
-- foreign key by itself - so every read of one invoice's lines read the child table end to end.
select t.logout();

-- 0291: the six parent columns are indexed.
select t.ok((select count(*) from pg_indexes
              where schemaname = 'public'
                and indexname in ('sale_lines_sale_idx','sale_payments_sale_idx','return_lines_return_idx',
                                  'online_order_lines_order_idx','stock_intake_lines_intake_idx','transfer_lines_transfer_idx')) = 6,
            'the six child tables find their parent by an index');

