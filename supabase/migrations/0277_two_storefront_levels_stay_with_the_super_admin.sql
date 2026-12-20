-- 0277: the homepage and the inventory policy stay with the super admin.
--
-- 0276 put every sensitive action back to the level the tree seeds, and two of those seeds are looser than what
-- production carried: 0023 seeds storefront.homepage as 'free', and the governance seed has
-- inventory.policy_change as 'grant_required'. Production had both at 'super_admin'.
--
-- The tree's seeds are what a new company gets; production's stricter value was the decision on this database, and
-- it is the one kept. This file is the record of that decision: after it, these two keys are 'super_admin' here, and
-- a fresh company built from the tree still starts at the seeded level until its own admin raises it.
--
-- Safe to run more than once: an update that touches a row only when the level differs.

begin;

update public.sensitive_actions
   set level = 'super_admin', updated_at = now()
 where action_key in ('storefront.homepage', 'inventory.policy_change')
   and level is distinct from 'super_admin';

do $$
declare bad text[];
begin
  select coalesce(array_agg(s.action_key), '{}') into bad
    from public.sensitive_actions s
   where s.action_key in ('storefront.homepage', 'inventory.policy_change')
     and s.level is distinct from 'super_admin';
  if cardinality(bad) > 0 then
    raise exception 'LEVEL_NOT_SUPER_ADMIN: %', array_to_string(bad, ', ');
  end if;
end $$;

commit;
