-- 107: the date columns the reports range over are indexed.
--
-- 0299: every figure on the overview is a range over a date column, and none of those columns was indexed on the
-- company, so each of the fifteen aggregates read its whole table.
select t.logout();
select t.ok((select count(*) from pg_indexes
             where schemaname = 'public'
               and indexname in ('sales_company_time_idx','online_orders_company_time_idx','expenses_company_time_idx',
                                 'returns_company_time_idx','customers_company_time_idx')) = 5,
            'the five date indexes are in place');
select t.logout();
