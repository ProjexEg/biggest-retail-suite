-- One branch id, two physical locations, one SKU. Never attach one location's units to the other's label.
select t.logout();
insert into public.locations(id, company_id, branch_id, name, kind) values
  ('30000000-0000-4000-8000-000000000101', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'Availability branch', 'branch'),
  ('30000000-0000-4000-8000-000000000102', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'Availability warehouse', 'main_warehouse');
insert into public.models(id, company_id, code, name) values
  ('40000000-0000-4000-8000-000000000101', '10000000-0000-4000-8000-000000000001', 'LOC-PROOF', 'Location fixture');
insert into public.variants(id, model_id, sku, template_version, size, color_code, color_name) values
  ('50000000-0000-4000-8000-000000000101', '40000000-0000-4000-8000-000000000101', 'LOC-PROOF-M', 1, 'M', '01', 'Black');
insert into public.stock_movements(company_id, location_id, variant_id, kind, quantity_delta) values
  ('10000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000101', '50000000-0000-4000-8000-000000000101', 'adjustment_in', 14),
  ('10000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000102', '50000000-0000-4000-8000-000000000101', 'adjustment_in', 240);
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select t.ok((select count(*) = 2 and count(distinct branch_id) = 1 from public.branch_availability('50000000-0000-4000-8000-000000000101')), 'eligible stock keeper gets two physical location rows, not one branch aggregate');
select t.ok((select available = 14 and location_kind = 'branch' from public.branch_availability('50000000-0000-4000-8000-000000000101') where location_id = '30000000-0000-4000-8000-000000000101'), 'branch location carries its own 14 units');
select t.ok((select available = 240 and location_kind = 'main_warehouse' from public.branch_availability('50000000-0000-4000-8000-000000000101') where location_id = '30000000-0000-4000-8000-000000000102'), 'warehouse location carries its own 240 units');
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.ok((select count(*) = 1 and bool_and(location_kind = 'branch' and available = 14) from public.branch_availability('50000000-0000-4000-8000-000000000101')), 'branch role still does not receive warehouse availability from the SQL API');
select t.logout();
