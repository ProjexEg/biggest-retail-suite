-- TESTDATA-12 demo data. Marker string: TESTDATA-12. Apply order: testdata12-models-and-stock.sql, then testdata12-activity.sql. Rollback: testdata12-rollback.sql (tested inside a transaction, returns zero rows left).

delete from transfer_lines where transfer_id in (select id from transfers where document_no like 'TESTDATA-12%');
delete from transfers where document_no like 'TESTDATA-12%';
delete from stock_movements where reference_type = 'sale' and reference_id in (select id from sales where invoice_no like 'TESTDATA-12%');
delete from sale_lines where sale_id in (select id from sales where invoice_no like 'TESTDATA-12%');
delete from returns where document_no like 'TESTDATA-12%';
delete from sales where invoice_no like 'TESTDATA-12%';
delete from expenses where description like 'TESTDATA-12%';
delete from customers where notes like 'TESTDATA-12%';
delete from stock_movements where reason like 'TESTDATA-12%';
delete from variants where sku like 'TESTDATA-12%';
delete from models where code like 'TESTDATA-12%';
select (select count(*) from models where code like 'TESTDATA-12%') models_left,
       (select count(*) from sales where invoice_no like 'TESTDATA-12%') sales_left,
       (select count(*) from transfers where document_no like 'TESTDATA-12%') transfers_left,
       (select count(*) from stock_movements where reason like 'TESTDATA-12%') stock_left;

