-- 88: the code-template screen obeys the sensitive-action registry.
--
-- 0010 asked for a one-time grant in its own words, so the registry switch for code.template.structure did nothing:
-- even the super admin was asked for a grant, and a super admin who set the key to 'free' changed nothing. 0280
-- sends the check through require_sensitive, the one place that reads the registry, so the key now means what every
-- other key means: 'free' lets an admin through, 'grant_required' wants a grant from an admin, 'super_admin' keeps it
-- with the super admin, and the super admin passes either way.

select t.logout();
-- One product, so replacing the template structure is a governed action, and a template already in force.
insert into public.models(id, company_id, code, name) values ('dd000000-0000-4000-8000-000000000880', '10000000-0000-4000-8000-000000000001', 'T88-1', 'موديل ٨٨');
insert into public.variants(id, model_id, sku, template_version, size, color_code, color_name)
values ('dd000000-0000-4000-8000-000000000881', 'dd000000-0000-4000-8000-000000000880', 'T88-SKU-1', 1, '3XL', '01', 'أسود');
update public.code_templates set active = false where company_id = '10000000-0000-4000-8000-000000000001';
insert into public.code_templates(company_id, version, separator, parts, check_digit, active)
select '10000000-0000-4000-8000-000000000001', coalesce(max(version),0)+1, '-',
  '[{"key":"model","label":"الموديل","kind":"numeric","length":4},{"key":"color","label":"اللون","kind":"numeric","length":2},{"key":"size","label":"المقاس","kind":"alphanumeric","length":3}]'::jsonb,
  false, true
  from public.code_templates where company_id = '10000000-0000-4000-8000-000000000001';

select t.ok(
  (select level from public.sensitive_actions
    where company_id = '10000000-0000-4000-8000-000000000001' and action_key = 'code.template.structure') = 'grant_required',
  'the registry still says grant_required by default');

-- The super admin passes on any level, like every other governed action (0010 made this one ask even for them).
select t.login('aaaaaaaa-0000-4000-8000-000000000001');
select t.ok(
  public.create_code_template_version('_', '[{"key":"model","label":"الموديل","kind":"numeric","length":4},{"key":"color","label":"اللون","kind":"numeric","length":2},{"key":"size","label":"المقاس","kind":"alphanumeric","length":3}]'::jsonb, false) is not null,
  'the super admin changes a used structure without a grant, as the registry says');

-- At grant_required an admin still needs the grant.
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.fails(
  $q$select public.create_code_template_version('-', '[{"key":"model","label":"الموديل","kind":"numeric","length":4},{"key":"color","label":"اللون","kind":"numeric","length":2},{"key":"size","label":"المقاس","kind":"alphanumeric","length":3}]'::jsonb, false)$q$,
  'GRANT_REQUIRED',
  'at grant_required the admin is refused');

-- The super admin turns the switch off; the admin's same call now goes through.
select t.logout();
update public.sensitive_actions set level = 'free'
 where company_id = '10000000-0000-4000-8000-000000000001' and action_key = 'code.template.structure';
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.ok(
  public.create_code_template_version('|', '[{"key":"model","label":"الموديل","kind":"numeric","length":4},{"key":"color","label":"اللون","kind":"numeric","length":2},{"key":"size","label":"المقاس","kind":"alphanumeric","length":3}]'::jsonb, false) is not null,
  'with the switch at free the admin passes without a grant');

-- And at super_admin the admin is kept out even if he holds a grant.
select t.logout();
update public.sensitive_actions set level = 'super_admin'
 where company_id = '10000000-0000-4000-8000-000000000001' and action_key = 'code.template.structure';
select t.login('aaaaaaaa-0000-4000-8000-000000000002');
select t.fails(
  $q$select public.create_code_template_version('.', '[{"key":"model","label":"الموديل","kind":"numeric","length":4},{"key":"color","label":"اللون","kind":"numeric","length":2},{"key":"size","label":"المقاس","kind":"alphanumeric","length":3}]'::jsonb, false)$q$,
  'SUPER_ADMIN_REQUIRED',
  'at super_admin the admin is refused');

select t.logout();
