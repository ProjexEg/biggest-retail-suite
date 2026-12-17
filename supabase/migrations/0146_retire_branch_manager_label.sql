-- 0146: the old role label can no longer be stored, without rebuilding the type.
--
-- Dropping a value from a Postgres enum means renaming the type, creating a new one, altering every column that
-- uses it, and recreating every object whose definition names the type: on this database that is 73 row-level
-- policies and every function that compares against a role. That is a large, risky migration for a label that no
-- screen shows and no code writes once 0145 is applied.
--
-- So the label stays in the type and becomes unusable instead: no profile and no permission row may carry it.
-- Anything that tries gets a constraint violation rather than a silent branch_manager. If the type is ever rebuilt
-- for another reason, this is the point to drop the label properly.

alter table public.profiles
  add constraint profiles_role_not_legacy check (role::text <> 'branch_manager');
alter table public.role_permissions
  add constraint role_permissions_role_not_legacy check (role::text <> 'branch_manager');
