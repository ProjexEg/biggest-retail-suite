-- 0276: every sensitive action reads the level the tree seeds for it.
--
-- sensitive_actions decides whether require_sensitive asks for nothing ('free'), for an approved grant
-- ('grant_required') or for a super admin ('super_admin'). The tree writes those levels in its seeds - 0021, 0023,
-- 0177, 0266 - and the production table had drifted from them on fourteen keys: nine that the tree treats as
-- grant_required were 'free', record.delete and backup.restore had lost their super_admin, roles.manage and
-- labels.design were 'free'. staff.admin_manage was the one that broke a live guard (0274 answered nothing until
-- 0275 fixed it); these are the same defect on the rest of the table.
--
-- One statement keyed by action_key, applied to every company, touching a row only when its level differs, so a
-- second run changes nothing. The verification block fails the migration if any key is left at the wrong level.
--
-- Two keys move the other way - storefront.homepage and inventory.policy_change go from 'super_admin' to the tree's
-- looser value. That is what the tree says; they are listed here so the change is on the record.

begin;

with wanted(action_key, level) as (values
    ('attendance.edit_closed_month', 'grant_required'),
    ('backup.restore', 'super_admin'),
    ('code.template.structure', 'grant_required'),
    ('device.register', 'grant_required'),
    ('inventory.policy_change', 'grant_required'),
    ('invoice.template_change', 'grant_required'),
    ('labels.design', 'grant_required'),
    ('price.change_large', 'grant_required'),
    ('record.delete', 'super_admin'),
    ('roles.manage', 'super_admin'),
    ('settings.attendance.accumulation', 'grant_required'),
    ('settings.pos.max_discount_percent', 'grant_required'),
    ('settings.returns.window_days', 'grant_required'),
    ('storefront.homepage', 'free')
)
update public.sensitive_actions s
   set level = w.level, updated_at = now()
  from wanted w
 where s.action_key = w.action_key
   and s.level is distinct from w.level;

do $$
declare bad text[];
begin
  select coalesce(array_agg(x.k), '{}') into bad
    from (values
      ('attendance.edit_closed_month', 'grant_required'),
      ('backup.restore', 'super_admin'),
      ('code.template.structure', 'grant_required'),
      ('device.register', 'grant_required'),
      ('inventory.policy_change', 'grant_required'),
      ('invoice.template_change', 'grant_required'),
      ('labels.design', 'grant_required'),
      ('price.change_large', 'grant_required'),
      ('record.delete', 'super_admin'),
      ('roles.manage', 'super_admin'),
      ('settings.attendance.accumulation', 'grant_required'),
      ('settings.pos.max_discount_percent', 'grant_required'),
      ('settings.returns.window_days', 'grant_required'),
      ('storefront.homepage', 'free')
    ) as x(k, level)
    left join public.sensitive_actions s on s.action_key = x.k and s.level = x.level
   where s.action_key is null;
  if cardinality(bad) > 0 then
    raise exception 'SENSITIVE_ACTION_LEVEL_STILL_WRONG: %', array_to_string(bad, ', ');
  end if;
end $$;

commit;
