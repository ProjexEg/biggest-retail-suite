-- 0280: the code-template screen follows the sensitive-action registry.
--
-- create_code_template_version (0010) demanded a one-time grant in its own words:
--   if p_grant is null or not consume_permission(p_grant,'code.template.structure','company') then raise ...
-- That check ignores the registry entry it is named after. A super admin who sets code.template.structure to 'free'
-- (the console offers exactly that switch) still gets SUPER_ADMIN_GRANT_REQUIRED, and one who sets it to
-- 'super_admin' still gets a grant prompt instead of a refusal. Every other governed action goes through
-- require_sensitive; this one now does too.
--
-- The narrowing that a template may be changed freely while no product exists yet stays: the registry is consulted
-- only when a structure that already has variants is being replaced.

begin;

CREATE OR REPLACE FUNCTION public.create_code_template_version(p_separator text, p_parts jsonb, p_check_digit boolean DEFAULT false, p_grant uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  c uuid:=public.current_company_id();
  uid uuid:=auth.uid();
  current_template public.code_templates%rowtype;
  next_version integer;
  new_template uuid;
  part jsonb;
  part_key text;
begin
  if c is null or public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  if p_separator is null or length(p_separator)>3 then raise exception 'INVALID_SEPARATOR'; end if;
  if jsonb_typeof(p_parts)<>'array' or jsonb_array_length(p_parts)<2 or jsonb_array_length(p_parts)>8 then raise exception 'INVALID_CODE_PARTS'; end if;
  for part in select * from jsonb_array_elements(p_parts) loop
    part_key:=coalesce(part->>'key','');
    if length(part_key)<1 or length(part_key)>30 or length(coalesce(part->>'label',''))<1 then raise exception 'INVALID_CODE_PART'; end if;
    if coalesce(part->>'kind','') not in ('numeric','alpha','alphanumeric') then raise exception 'INVALID_CODE_PART_KIND'; end if;
    if part_key='model' and part->>'kind'='alpha' then raise exception 'MODEL_CODE_PART_MUST_ALLOW_DIGITS'; end if;
    if coalesce((part->>'length')::integer,0)<1 or (part->>'length')::integer>12 then raise exception 'INVALID_CODE_PART_LENGTH'; end if;
  end loop;
  if exists(
    select 1
    from jsonb_array_elements(p_parts) with ordinality as a(value, ord)
    join jsonb_array_elements(p_parts) with ordinality as b(value, ord)
      on a.ord < b.ord and a.value->>'key'=b.value->>'key'
  ) then raise exception 'DUPLICATE_CODE_PART_KEY'; end if;

  select * into current_template from public.code_templates
    where company_id=c and active=true order by version desc limit 1 for update;
  if found and exists(select 1 from public.variants v join public.models m on m.id=v.model_id where m.company_id=c)
     and (current_template.separator is distinct from p_separator or current_template.parts is distinct from p_parts or current_template.check_digit is distinct from p_check_digit) then
    -- The registry is the switch: a super admin who sets code.template.structure to 'free' means it, and one who
    -- sets it to 'super_admin' gets that. Hard-coding a grant here made the switch do nothing on this screen.
    perform public.require_sensitive('code.template.structure', p_grant);
  end if;

  select coalesce(max(version),0)+1 into next_version from public.code_templates where company_id=c;
  update public.code_templates set active=false where company_id=c and active=true;
  insert into public.code_templates(company_id,version,separator,parts,check_digit,active,created_by)
  values(c,next_version,p_separator,p_parts,p_check_digit,true,uid) returning id into new_template;
  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,before_data,after_data)
  values(c,uid,'code_template.version_created','code_template',new_template::text,
    case when current_template.id is null then null else jsonb_build_object('id',current_template.id,'version',current_template.version,'separator',current_template.separator,'parts',current_template.parts,'checkDigit',current_template.check_digit) end,
    jsonb_build_object('version',next_version,'separator',p_separator,'parts',p_parts,'checkDigit',p_check_digit));
  return new_template;
end $function$;

revoke all on function public.create_code_template_version(text, jsonb, boolean, uuid) from public, anon;
grant execute on function public.create_code_template_version(text, jsonb, boolean, uuid) to authenticated;

commit;
