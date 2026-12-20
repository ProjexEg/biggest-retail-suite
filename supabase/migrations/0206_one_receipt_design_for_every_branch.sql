-- 0206: one receipt design for the whole company, edited from the console.
--
-- The paper a customer walks out with is the shop's face, and until now it was fixed in code: every branch printed the
-- same header, the same footer and the same weight, and the office could change none of it. This adds one setting -
-- a JSON document - that the invoice, the receipt and the replacement note all read, and the console screen that edits
-- it. The branch name, address and phone are not part of the design: they come from the branch that printed, so one
-- design serves every shop without anybody typing a branch name into a template.
--
-- The setting row is a text value holding a JSON document, because set_setting only knows text, number and boolean.
-- receipt_design() hands it back already parsed, so a caller never has to know that. The keys are:
--   header (text, empty = none), footer (text, empty = none), logo (boolean), showCashier (boolean),
--   weight ('normal' | 'medium' | 'bold'), marginMm (number, 0-20).

insert into public.setting_definitions(company_id, key, label, value_type, min_value, max_value, default_value)
select b.company_id,
       'receipt.design',
       'تصميم الفاتورة والإيصال',
       'text',
       null,
       null,
       to_jsonb('{}'::text)
  from (select distinct company_id from public.branches) b
 where not exists (
   select 1 from public.setting_definitions d
    where d.company_id = b.company_id and d.key = 'receipt.design'
 );

-- The design is read by whoever prints, including a till that is not signed in as an administrator, so reading it is
-- open to any signed-in member of the company. Writing stays with set_setting, which already requires
-- settings.manage and records a version and an audit entry.
create or replace function public.receipt_design()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare raw text; parsed jsonb;
begin
  select v.value #>> '{}' into raw from public.settings_versions v
   where v.company_id = public.current_company_id() and v.key = 'receipt.design'
   order by v.version desc limit 1;
  if raw is null or btrim(raw) = '' then return '{}'::jsonb; end if;
  begin
    parsed := raw::jsonb;
  exception when others then
    -- A row written by hand that is not JSON must never stop a sale printing: the caller gets an empty design and
    -- falls back to its own layout.
    return '{}'::jsonb;
  end;
  if jsonb_typeof(parsed) <> 'object' then return '{}'::jsonb; end if;
  return parsed;
end $$;
revoke all on function public.receipt_design() from public, anon;
grant execute on function public.receipt_design() to authenticated, service_role;

-- Writing is guarded too: the screen always writes a JSON object, and anything else - a hand-edited row, a script -
-- is refused at the door rather than stored and discovered later by a till.
create or replace function public.guard_receipt_design()
returns trigger language plpgsql as $$
declare raw text; parsed jsonb;
begin
  if new.key <> 'receipt.design' then return new; end if;
  raw := new.value #>> '{}';
  if raw is null or btrim(raw) = '' then return new; end if;
  begin
    parsed := raw::jsonb;
  exception when others then
    raise exception 'RECEIPT_DESIGN_NOT_JSON';
  end;
  if jsonb_typeof(parsed) <> 'object' then raise exception 'RECEIPT_DESIGN_NOT_OBJECT'; end if;
  return new;
end $$;

drop trigger if exists guard_receipt_design on public.settings_versions;
create trigger guard_receipt_design before insert on public.settings_versions
  for each row execute function public.guard_receipt_design();
