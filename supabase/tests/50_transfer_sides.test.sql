-- Who may act on a transfer: the side that owns the step, in every direction.
--
-- The console offered «فحص واستلام» to the account that sent the transfer, so the warehouse could inspect and receive a
-- delivery it had just dispatched. 0213 makes every action ask which side of the transfer the caller stands on. This
-- file walks each side through each direction, positive and negative, so a future change to one of the six functions
-- fails here instead of in front of a customer.

-- A second branch with its own location, so a branch-to-branch transfer is a real case and not a thought experiment.
insert into auth.users(id, email) values
  ('aaaaaaaa-0000-4000-8000-000000000050', 'branch2@test.local'),
  ('aaaaaaaa-0000-4000-8000-000000000051', 'nobranch@test.local');
insert into public.locations(id, company_id, branch_id, kind, name, active)
values ('30000000-0000-4000-8000-000000000050','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','branch','مخزون فرع الاختبار الثاني', true)
on conflict (id) do nothing;
insert into public.profiles(id, company_id, branch_id, full_name, role)
values ('aaaaaaaa-0000-4000-8000-000000000050','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','Branch Two Staff','branch')
on conflict (id) do nothing;

insert into public.categories(id, company_id, name, slug)
values ('c0000000-0000-4000-8000-000000000050','10000000-0000-4000-8000-000000000001','تحويلات الاختبار','transfer-sides')
on conflict (id) do nothing;

create temp table side_variant(id uuid);
grant select, insert on side_variant to public;
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select public.create_model_with_variants('TS-SIDE-01','قميص اختبار التحويل',45000,'','c0000000-0000-4000-8000-000000000050','[{"size":"L","colorName":"أسود"}]'::jsonb);
insert into side_variant select v.id from public.variants v join public.models m on m.id = v.model_id where m.code = 'TS-SIDE-01' limit 1;
select t.logout();

-- Stock enters at the warehouse, as it always does.
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select public.post_stock_intake('30000000-0000-4000-8000-000000000001','IN-SIDE',jsonb_build_array(jsonb_build_object('variantId',(select id from side_variant),'quantity',20)),'test');

-- A. The warehouse sends to a branch: it approves and dispatches, and it cannot receive what it sent.
create temp table tr_a(id uuid);
grant select on tr_a to public;
insert into tr_a select public.create_stock_transfer('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002','TR-SIDE-A',jsonb_build_array(jsonb_build_object('variantId',(select id from side_variant),'quantity',2)));
select public.approve_stock_transfer((select id from tr_a));
select public.dispatch_stock_transfer((select id from tr_a));
select t.fails(format($$select public.receive_stock_transfer('%s', jsonb_build_array(jsonb_build_object('variantId','%s','quantity',1)))$$,(select id from tr_a),(select id from side_variant)),
  'FORBIDDEN_NOT_RECEIVER','the warehouse cannot receive a transfer it dispatched');
select t.ok((select status from public.transfers where id=(select id from tr_a))='in_transit','the refused receive left the transfer in transit');

-- B. The branch that receives it does the receiving, and it cannot approve or send a transfer it did not send.
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.ok(public.receive_stock_transfer((select id from tr_a),jsonb_build_array(jsonb_build_object('variantId',(select id from side_variant),'quantity',2)))='completed','the receiving branch completes the transfer');
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
create temp table tr_b(id uuid);
grant select on tr_b to public;
insert into tr_b select public.create_stock_transfer('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002','TR-SIDE-B',jsonb_build_array(jsonb_build_object('variantId',(select id from side_variant),'quantity',1)));
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.fails(format($$select public.approve_stock_transfer('%s')$$,(select id from tr_b)),'FORBIDDEN_NOT_SENDER','the receiving branch cannot approve a transfer the warehouse sent');
select t.fails(format($$select public.dispatch_stock_transfer('%s')$$,(select id from tr_b)),'FORBIDDEN_NOT_SENDER','the receiving branch cannot dispatch a transfer the warehouse sent');
select t.fails(format($$select public.delete_stock_transfer('%s')$$,(select id from tr_b)),'FORBIDDEN','the receiving branch cannot delete a draft the warehouse wrote');

-- C. A branch sends to the warehouse: it cannot receive what it sent, the warehouse can.
create temp table tr_c(id uuid);
grant select on tr_c to public;
insert into tr_c select public.create_stock_transfer('30000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000001','TR-SIDE-C',jsonb_build_array(jsonb_build_object('variantId',(select id from side_variant),'quantity',1)));
select public.approve_stock_transfer((select id from tr_c));
select public.dispatch_stock_transfer((select id from tr_c));
select t.fails(format($$select public.receive_stock_transfer('%s', jsonb_build_array(jsonb_build_object('variantId','%s','quantity',1)))$$,(select id from tr_c),(select id from side_variant)),
  'FORBIDDEN_NOT_RECEIVER','the sending branch cannot receive its own transfer');
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select t.ok(public.receive_stock_transfer((select id from tr_c),jsonb_build_array(jsonb_build_object('variantId',(select id from side_variant),'quantity',1)))='completed','the warehouse receives what a branch sent it');
select t.logout();

-- D. Branch to branch: the sending branch sends, the receiving branch receives, neither does the other's step.
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
create temp table tr_d(id uuid);
grant select on tr_d to public;
insert into tr_d select public.create_stock_transfer('30000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000050','TR-SIDE-D',jsonb_build_array(jsonb_build_object('variantId',(select id from side_variant),'quantity',1)));
select public.approve_stock_transfer((select id from tr_d));
select public.dispatch_stock_transfer((select id from tr_d));
select t.fails(format($$select public.receive_stock_transfer('%s', jsonb_build_array(jsonb_build_object('variantId','%s','quantity',1)))$$,(select id from tr_d),(select id from side_variant)),
  'FORBIDDEN_NOT_RECEIVER','the sending branch cannot receive a branch-to-branch transfer');
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000050');
select t.fails(format($$select public.dispatch_stock_transfer('%s')$$,(select id from tr_d)),'FORBIDDEN_NOT_SENDER','the receiving branch cannot dispatch a transfer it did not send');
select t.ok(public.receive_stock_transfer((select id from tr_d),jsonb_build_array(jsonb_build_object('variantId',(select id from side_variant),'quantity',1)))='completed','the receiving branch completes a branch-to-branch transfer');
select t.logout();

-- E. The warehouse is not a party to a branch-to-branch transfer and cannot touch it at all.
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select t.fails(format($$select public.create_stock_transfer('30000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000050','TR-SIDE-E',jsonb_build_array(jsonb_build_object('variantId','%s','quantity',1)))$$,(select id from side_variant)),
  'TRANSFER_SIDE_NOT_YOURS','the warehouse cannot open a transfer between two branches');
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
create temp table tr_e(id uuid);
grant select on tr_e to public;
insert into tr_e select public.create_stock_transfer('30000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000050','TR-SIDE-E',jsonb_build_array(jsonb_build_object('variantId',(select id from side_variant),'quantity',1)));
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select t.fails(format($$select public.approve_stock_transfer('%s')$$,(select id from tr_e)),'FORBIDDEN_NOT_SENDER','the warehouse cannot approve a branch-to-branch transfer');
select t.fails(format($$select public.refuse_stock_transfer('%s','x')$$,(select id from tr_e)),'FORBIDDEN','the warehouse cannot cancel a branch-to-branch transfer');
select t.fails(format($$select public.delete_stock_transfer('%s')$$,(select id from tr_e)),'FORBIDDEN','the warehouse cannot delete a branch-to-branch draft');
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000050');
select t.fails(format($$select public.refuse_stock_transfer('%s','مش محتاجينه')$$,(select id from tr_e)),'ONLY_THE_SENDER_CAN_DECLINE_A_DRAFT','the receiving branch cannot decline a draft it was never sent');
select t.logout();

-- F. The branch that asked for stock can drop its own draft; the warehouse can drop one it wrote.
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
create temp table tr_f(id uuid);
grant select on tr_f to public;
insert into tr_f select public.create_stock_transfer('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002','TR-SIDE-F',jsonb_build_array(jsonb_build_object('variantId',(select id from side_variant),'quantity',1)));
select public.delete_stock_transfer((select id from tr_f));
select t.ok(not exists(select 1 from public.transfers where id=(select id from tr_f)),'the requesting branch drops its own draft');
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select public.delete_stock_transfer((select id from tr_b));
select t.ok(not exists(select 1 from public.transfers where id=(select id from tr_b)),'the warehouse drops a draft it wrote');
select t.logout();

-- G. Company-wide accounts keep both sides: they oversee every transfer, as they did before.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
create temp table tr_g(id uuid);
grant select on tr_g to public;
insert into tr_g select public.create_stock_transfer('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000050','TR-SIDE-G',jsonb_build_array(jsonb_build_object('variantId',(select id from side_variant),'quantity',1)));
select public.approve_stock_transfer((select id from tr_g));
select public.dispatch_stock_transfer((select id from tr_g));
select t.ok(public.receive_stock_transfer((select id from tr_g),jsonb_build_array(jsonb_build_object('variantId',(select id from side_variant),'quantity',1)))='completed','the admin may act on both sides of a transfer');
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select t.ok(public.my_stock_locations() is null,'the super admin is on no single side');
select t.logout();

-- H. A side with no place at all can do nothing, instead of everything. The warehouse location goes away for a moment.
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
create temp table tr_h(id uuid);
grant select on tr_h to public;
insert into tr_h select public.create_stock_transfer('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002','TR-SIDE-H',jsonb_build_array(jsonb_build_object('variantId',(select id from side_variant),'quantity',1)));
select t.logout();
savepoint no_warehouse;
update public.locations set active = false where kind = 'main_warehouse';
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select t.ok(public.my_stock_locations() = '{}'::uuid[],'a warehouse account with no warehouse is on no side');
select t.fails(format($$select public.approve_stock_transfer('%s')$$,(select id from tr_h)),'FORBIDDEN_NOT_SENDER','no warehouse means no sending, not every sending');
select t.fails(format($$select public.receive_stock_transfer('%s', jsonb_build_array(jsonb_build_object('variantId','%s','quantity',1)))$$,(select id from tr_h),(select id from side_variant)),
  'FORBIDDEN_NOT_RECEIVER','no warehouse means no receiving either');
select t.logout();
rollback to savepoint no_warehouse;

-- J. The online store is a pool, not a desk: the side that filled it confirms the handover, and a branch that is not a
-- party to it cannot.
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
create temp table tr_j(id uuid);
grant select on tr_j to public;
insert into tr_j select public.create_stock_transfer('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000003','TR-SIDE-J',jsonb_build_array(jsonb_build_object('variantId',(select id from side_variant),'quantity',1)));
select public.approve_stock_transfer((select id from tr_j));
select public.dispatch_stock_transfer((select id from tr_j));
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.fails(format($$select public.receive_stock_transfer('%s', jsonb_build_array(jsonb_build_object('variantId','%s','quantity',1)))$$,(select id from tr_j),(select id from side_variant)),
  'FORBIDDEN_NOT_RECEIVER','a branch outside the transfer cannot receive into the online pool');
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select t.ok(public.receive_stock_transfer((select id from tr_j),jsonb_build_array(jsonb_build_object('variantId',(select id from side_variant),'quantity',1)))='completed','the warehouse confirms a handover into the online pool');
select t.logout();

-- L. The receiving side declines once the sender has committed, not while the sender is still writing.
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
create temp table tr_l(id uuid);
grant select on tr_l to public;
insert into tr_l select public.create_stock_transfer('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000050','TR-SIDE-L',jsonb_build_array(jsonb_build_object('variantId',(select id from side_variant),'quantity',1)));
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000050');
select t.fails(format($$select public.refuse_stock_transfer('%s','x')$$,(select id from tr_l)),'ONLY_THE_SENDER_CAN_DECLINE_A_DRAFT','a draft cannot be declined by the branch it is aimed at');
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000005');
select public.approve_stock_transfer((select id from tr_l));
select t.logout();
select t.login('aaaaaaaa-0000-4000-8000-000000000050');
select public.refuse_stock_transfer((select id from tr_l),'مش محتاجينه');
select t.ok((select status from public.transfers where id=(select id from tr_l))='cancelled','once approved, the branch it is going to may decline it');
select t.logout();

-- K. A transfer row cannot be written by hand, so the side checks above cannot be walked around by inserting a row that
-- already says in_transit. The grant is the guard today; this keeps it that way.
select t.login('aaaaaaaa-0000-4000-8000-000000000003');
select t.fails($$insert into public.transfers(company_id,document_no,from_location,to_location,status,created_by) values('10000000-0000-4000-8000-000000000001','TR-SIDE-FAKE','30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002','in_transit','aaaaaaaa-0000-4000-8000-000000000003')$$,
  'permission denied','a signed-in member cannot write a transfer row of its own');
select t.fails($$insert into public.transfer_lines(transfer_id,variant_id,quantity_sent) values((select id from tr_j),(select id from side_variant),1)$$,
  'permission denied','nor a transfer line');
select t.logout();

-- I. A branch with no active location cannot open a transfer either.
insert into public.branches(id, company_id, code, name) values ('20000000-0000-4000-8000-000000000051','10000000-0000-4000-8000-000000000001','BR-NOLOC','فرع بلا مخزن');
insert into public.profiles(id, company_id, branch_id, full_name, role) values ('aaaaaaaa-0000-4000-8000-000000000051','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000051','Branch Without Stock','branch');
select t.login('aaaaaaaa-0000-4000-8000-000000000051');
select t.ok(public.my_stock_locations() = '{}'::uuid[],'a branch with no location is on no side');
select t.fails(format($$select public.create_stock_transfer('30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002','TR-SIDE-I',jsonb_build_array(jsonb_build_object('variantId','%s','quantity',1)))$$,(select id from side_variant)),
  'TRANSFER_SIDE_NOT_YOURS','a branch with no location cannot open a transfer');
select t.logout();
