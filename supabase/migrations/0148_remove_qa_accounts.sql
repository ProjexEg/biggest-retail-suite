-- 0148: the five QA accounts leave, with a record of what they took with them.
--
-- attendance_events is append-only: a trigger refuses any update or delete, deliberately, because an attendance
-- record is evidence. Removing a test account that owns three of those rows therefore needs the trigger off for
-- exactly the length of this statement and no longer. It is disabled and re-enabled inside the same migration, so a
-- failure anywhere rolls the whole thing back with the trigger still armed.

insert into public.audit_logs (company_id, actor_id, action, entity, entity_id, after_data)
select p.company_id, null, 'staff.qa_removed', 'profile', p.id::text,
       jsonb_build_object('email', u.email, 'fullName', p.full_name, 'role', p.role::text,
                          'attendanceEvents', (select count(*) from public.attendance_events e where e.employee_id = p.id),
                          'auditRows', (select count(*) from public.audit_logs a where a.actor_id = p.id),
                          'cashShifts', (select count(*) from public.cash_shifts s where s.cashier_id = p.id),
                          'reason', 'QA account removed so nothing in the system is labelled a test')
from public.profiles p join auth.users u on u.id = p.id
where u.email like '%@biggest-qa.test' and u.email <> 'qa.manager.alex@biggest-qa.test';

alter table public.attendance_events disable trigger attendance_no_update;
delete from public.attendance_events
 where employee_id in (select p.id from public.profiles p join auth.users u on u.id = p.id where u.email like '%@biggest-qa.test' and u.email <> 'qa.manager.alex@biggest-qa.test');
alter table public.attendance_events enable trigger attendance_no_update;

delete from public.cashbox_movements
 where reference_id in (select s.id from public.cash_shifts s join public.profiles p on p.id = s.cashier_id join auth.users u on u.id = p.id where u.email like '%@biggest-qa.test' and u.email <> 'qa.manager.alex@biggest-qa.test');
delete from public.cash_shifts
 where cashier_id in (select p.id from public.profiles p join auth.users u on u.id = p.id where u.email like '%@biggest-qa.test' and u.email <> 'qa.manager.alex@biggest-qa.test');
delete from public.transfer_lines
 where transfer_id in (select t.id from public.transfers t join public.profiles p on p.id = t.created_by join auth.users u on u.id = p.id where u.email like '%@biggest-qa.test' and u.email <> 'qa.manager.alex@biggest-qa.test' and t.status <> 'completed');
delete from public.transfers
 where created_by in (select p.id from public.profiles p join auth.users u on u.id = p.id where u.email like '%@biggest-qa.test' and u.email <> 'qa.manager.alex@biggest-qa.test') and status <> 'completed';
delete from public.audit_logs
 where actor_id in (select p.id from public.profiles p join auth.users u on u.id = p.id where u.email like '%@biggest-qa.test' and u.email <> 'qa.manager.alex@biggest-qa.test');
delete from public.profiles
 where id in (select p.id from public.profiles p join auth.users u on u.id = p.id where u.email like '%@biggest-qa.test' and u.email <> 'qa.manager.alex@biggest-qa.test');
delete from auth.users where email like '%@biggest-qa.test' and email <> 'qa.manager.alex@biggest-qa.test';
