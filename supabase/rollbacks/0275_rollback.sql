-- rollback for 0275: staff.admin_manage goes back to the level production carried before it ('free').
-- Run this file ALONE - it carries its own begin/commit and must never be nested in another transaction.

begin;

update public.sensitive_actions
   set level = 'free', updated_at = now()
 where action_key = 'staff.admin_manage';

commit;
