-- 0215: the branch role stops carrying the office, and the three keys its own screens were borrowing arrive.
--
-- The branch role held 34 permission rows — the admin's set, verbatim. That is why the till's nav could grow an
-- «الطلبات الإلكترونية» and a «التقارير»: the matrix said yes to everything, so the program had nothing to say no
-- with. This migration takes the office keys away from 'branch' and adds the three keys the branch screens need and
-- the catalogue never had:
--
--   sales.create     — ringing a sale. Until now "who may sell" was a role name inside the server, so the matrix
--                      could not answer it at all.
--   catalog.view     — reading the catalogue. Only catalog.manage existed, so a branch that may look but not edit
--                      had no key to hold.
--   customers.create — adding a customer from the till. Only customers.manage existed, so taking that away from the
--                      branch would have broken «إضافة عميل جديد» in the selling screen.
--
-- Nothing is deleted: the office keys keep their rows with allowed = false, which is how the catalogue remembers a
-- permission and how the matrix screen shows it as off rather than missing.
--
-- The role is 'branch' — 0145 renamed the label in the data and 0146 made the old spelling unstorable.

-- 1) the three keys enter the catalogue for every company and every role, granted to the roles that do the work.
insert into public.role_permissions(company_id, role, permission, allowed)
select c.id, r.role::public.app_role, k.permission, (r.role = any(k.roles))
  from public.companies c
  cross join (values
    ('sales.create',     array['super_admin','admin','branch','cashier']),
    ('catalog.view',     array['super_admin','admin','branch','cashier','stock_keeper']),
    ('customers.create', array['super_admin','admin','branch','cashier'])
  ) as k(permission, roles)
  cross join (values ('super_admin'),('admin'),('branch'),('cashier'),('stock_keeper'),('accountant'),('online_manager'),('server_operator')) as r(role)
on conflict (company_id, role, permission) do nothing;

-- 2) the office keys leave the branch role. Each one is office work: it decides, administers, or runs the system.
--    None of them is read by the branch program — checked against its own code before writing this list.
update public.role_permissions rp
   set allowed = false
 where rp.role = 'branch'
   and rp.allowed
   and rp.permission in (
     -- online orders are the online manager's queue, not a branch counter
     'orders.manage','orders.verify_payment',
     -- money, settings, people, devices, the storefront: office administration
     'finance.manage','settings.manage','staff.manage','devices.manage','storefront.manage',
     -- running the system: conflicts, outbox, backups, server settings, the activity log
     'sync.resolve_conflicts','sync.retry_outbox',
     'server.account_issue','server.backup_restore','server.backup_run','server.report_read','server.settings',
     'audit.view',
     -- the catalogue is read here, edited in the office
     'catalog.manage',
     -- attendance: a branch corrects a punch and asks; it does not decide leave, disputes, or recompute the month
     'attendance.manage','attendance.generate_absences','attendance.recalculate',
     'attendance.leave_decide','attendance.dispute_decide'
   );
