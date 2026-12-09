-- BIGGEST 0020: Never present editorial placeholders as binding customer policies.
-- Preserve any text already customized by an administrator.
update public.storefront_settings s
set value = jsonb_set(
  jsonb_set(
    jsonb_set(
      jsonb_set(
        coalesce(s.value, '{}'::jsonb),
        '{shipping}',
        to_jsonb(case when coalesce(s.value->>'shipping','') like 'تُحدّث الإدارة%' then '' else coalesce(s.value->>'shipping','') end),
        true
      ),
      '{exchange}',
      to_jsonb(case when coalesce(s.value->>'exchange','') like 'تُحدّث الإدارة%' then '' else coalesce(s.value->>'exchange','') end),
      true
    ),
    '{returns}',
    to_jsonb(case when coalesce(s.value->>'returns','') like 'تُحدّث الإدارة%' then '' else coalesce(s.value->>'returns','') end),
    true
  ),
  '{payment}',
  to_jsonb(case when coalesce(s.value->>'payment','') like 'تُحدّث الإدارة%' then '' else coalesce(s.value->>'payment','') end),
  true
),
published = case
  when (coalesce(s.value->>'shipping','') = '' or s.value->>'shipping' like 'تُحدّث الإدارة%')
   and (coalesce(s.value->>'exchange','') = '' or s.value->>'exchange' like 'تُحدّث الإدارة%')
   and (coalesce(s.value->>'returns','') = '' or s.value->>'returns' like 'تُحدّث الإدارة%')
   and (coalesce(s.value->>'payment','') = '' or s.value->>'payment' like 'تُحدّث الإدارة%')
  then false else s.published end
where s.setting_key = 'policies'
  and s.value::text like '%تُحدّث الإدارة%';

notify pgrst, 'reload schema';
