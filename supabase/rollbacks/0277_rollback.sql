-- rollback for 0277: the two keys go back to the levels 0276 gave them (the tree's seeded values).
-- Run this file ALONE - it carries its own begin/commit and must never be nested in another transaction.

begin;

update public.sensitive_actions set level = 'free', updated_at = now() where action_key = 'storefront.homepage';
update public.sensitive_actions set level = 'grant_required', updated_at = now() where action_key = 'inventory.policy_change';

commit;
