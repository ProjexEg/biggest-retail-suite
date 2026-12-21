-- Rollback for 0283: the homepage goes back to the super admin, and the one-call map goes away. The screen falls back
-- to asking per group, which it still knows how to do.

begin;

update public.sensitive_actions
   set level = 'super_admin', updated_at = now()
 where action_key = 'storefront.homepage';

drop function if exists public.storefront_edit_map(uuid);

commit;
