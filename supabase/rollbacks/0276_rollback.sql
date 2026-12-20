-- rollback for 0276: the fourteen keys go back to the levels production carried before it.
-- Run this file ALONE - it carries its own begin/commit and must never be nested in another transaction.

begin;

update public.sensitive_actions set level = 'free', updated_at = now() where action_key = 'attendance.edit_closed_month';
update public.sensitive_actions set level = 'free', updated_at = now() where action_key = 'backup.restore';
update public.sensitive_actions set level = 'free', updated_at = now() where action_key = 'code.template.structure';
update public.sensitive_actions set level = 'free', updated_at = now() where action_key = 'device.register';
update public.sensitive_actions set level = 'super_admin', updated_at = now() where action_key = 'inventory.policy_change';
update public.sensitive_actions set level = 'free', updated_at = now() where action_key = 'invoice.template_change';
update public.sensitive_actions set level = 'free', updated_at = now() where action_key = 'labels.design';
update public.sensitive_actions set level = 'free', updated_at = now() where action_key = 'price.change_large';
update public.sensitive_actions set level = 'grant_required', updated_at = now() where action_key = 'record.delete';
update public.sensitive_actions set level = 'free', updated_at = now() where action_key = 'roles.manage';
update public.sensitive_actions set level = 'free', updated_at = now() where action_key = 'settings.attendance.accumulation';
update public.sensitive_actions set level = 'free', updated_at = now() where action_key = 'settings.pos.max_discount_percent';
update public.sensitive_actions set level = 'free', updated_at = now() where action_key = 'settings.returns.window_days';
update public.sensitive_actions set level = 'super_admin', updated_at = now() where action_key = 'storefront.homepage';

commit;
