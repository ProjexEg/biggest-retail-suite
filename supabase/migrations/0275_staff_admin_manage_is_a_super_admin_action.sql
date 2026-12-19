-- 0275: staff.admin_manage is a super-admin action, on every company.
--
-- 0274 taught update_staff_profile to take a super admin for any change to an admin's row - active, branch, name -
-- and not only for a change of role. It asks for that through require_sensitive('staff.admin_manage'), which reads the
-- level from public.sensitive_actions and returns at once when the level is 'free'.
--
-- On production that row reads 'free', so the guard 0274 added answers nothing: measured on the live database, a plain
-- admin ran update_staff_profile on a second admin with active = false and it succeeded, no grant, no super admin.
-- The tree seeds this key as 'super_admin' (0021 line 368, 0161 line 49, 0266) - the production row drifted from it.
--
-- This writes the tree's value back, for every company, and touches a row only when its level is not already
-- 'super_admin', so it is safe to run more than once and it cannot flap a level somebody set on purpose.

begin;

insert into public.sensitive_actions(company_id, action_key, level, description)
select c.id, 'staff.admin_manage', 'super_admin', 'إضافة مدير نظام أو تغيير صلاحياته'
  from public.companies c
on conflict (company_id, action_key) do update
   set level = 'super_admin',
       description = case when public.sensitive_actions.description = '' then excluded.description
                          else public.sensitive_actions.description end,
       updated_at = now()
 where public.sensitive_actions.level is distinct from 'super_admin';

-- Every company must carry the row at super_admin afterwards; a company without it would fall back to
-- require_sensitive's own default ('grant_required'), which is not what the tree says.
do $$
declare bad text[];
begin
  select coalesce(array_agg(c.id::text), '{}') into bad
    from public.companies c
   where not exists (select 1 from public.sensitive_actions s
                      where s.company_id = c.id and s.action_key = 'staff.admin_manage' and s.level = 'super_admin');
  if cardinality(bad) > 0 then
    raise exception 'STAFF_ADMIN_MANAGE_NOT_SUPER_ADMIN: %', array_to_string(bad, ', ');
  end if;
end $$;

commit;
