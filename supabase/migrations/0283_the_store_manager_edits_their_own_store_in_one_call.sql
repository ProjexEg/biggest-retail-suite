-- 0283: the store manager's one permission covers the store's content, and the editor asks once instead of eleven times.
--
-- Two defects from the account audit of 19 Dec, both in «إدارة المتجر»:
--
-- 1. The store manager could save branches and stock and not the store's own content. online_manager holds
--    storefront.manage (0050), and can_edit_storefront_setting_for answers "yes" for a key whose sensitive-action level
--    is 'free'. Ten of the eleven storefront keys are free, but 0277 put storefront.homepage at 'super_admin' on this
--    database, so the front page - the one screen a shop's manager opens first - was read-only for the manager and for
--    every admin too. One permission is meant to cover the store's content, so the homepage goes back to 'free'.
--
--    What 'free' means here, because the word reads wider than it is: it is not "anyone who opens the page". It is the
--    level 0023 seeded the homepage with, and the only gate that reads it is can_edit_storefront_setting_for (0023),
--    which still requires the storefront.manage permission on the account - or a time-boxed grant, or the super admin.
--    The write path is the row policy on storefront_settings (0017), and that policy calls the same function. So the
--    level decides whether a holder of storefront.manage needs a separate grant; it never decides who holds the
--    permission. Test 92 proves that against a branch account, a cashier and the warehouse: every key, homepage
--    included, answers false for all three.
--
--    storefront.policies stays 'grant_required' on purpose: the shipping and returns text is a commitment the shop
--    makes to its customers, and that one is decided above the person who writes it.
--
-- 2. The screen answered "may I edit this group?" with one RPC per group - eleven calls, in parallel, each with its own
--    auth and its own policy pass, on top of the five reads the page already makes. The page took nine seconds to open
--    and almost all of it was round trips. storefront_edit_map answers the whole matrix in one call, from the same
--    database rule, so the screen asks once.
--
-- The client keeps a fallback: if storefront_edit_map is not there yet, it asks per group as before. That keeps the
-- admin build safe to ship before this migration, which is the order the release has to respect anyway.

begin;

update public.sensitive_actions
   set level = 'free', updated_at = now()
 where action_key = 'storefront.homepage'
   and level is distinct from 'free';

create or replace function public.storefront_edit_map(p_company uuid)
returns table(setting_key text, allowed boolean)
language sql stable security definer set search_path = public as $$
  select k.key, public.can_edit_storefront_setting_for(auth.uid(), p_company, k.key)
    from unnest(array['brand','homepage','contact','policies','seo','size_guide','navigation',
                      'branches','catalog','theme','marketing']) as k(key)
$$;

revoke all on function public.storefront_edit_map(uuid) from public, anon;
grant execute on function public.storefront_edit_map(uuid) to authenticated, service_role;

commit;

-- Proves its own result: the homepage is no longer reserved, the map answers eleven keys, and it answers them from the
-- same rule the single-key function uses.
do $$
declare
  rows_count integer;
  homepage_level text;
  agrees boolean;
begin
  select level into homepage_level from public.sensitive_actions where action_key = 'storefront.homepage';
  if homepage_level is distinct from 'free' then
    raise exception 'HOMEPAGE_STILL_RESERVED: %', coalesce(homepage_level, 'missing');
  end if;

  select count(*) into rows_count from public.storefront_edit_map('10000000-0000-4000-8000-000000000001');
  if rows_count <> 11 then
    raise exception 'STORE_EDIT_MAP_INCOMPLETE: % keys', rows_count;
  end if;

  select bool_and(m.allowed = public.can_edit_storefront_setting_for(auth.uid(), '10000000-0000-4000-8000-000000000001', m.setting_key))
    into agrees
    from public.storefront_edit_map('10000000-0000-4000-8000-000000000001') m;
  if agrees is not true then
    raise exception 'STORE_EDIT_MAP_DISAGREES_WITH_THE_SINGLE_KEY_ANSWER';
  end if;
end $$;
