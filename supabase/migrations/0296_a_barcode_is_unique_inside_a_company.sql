-- 0296: a barcode is unique inside a company, not across the whole system.
--
-- variants carried `unique(barcode)` (0001). One manufacturer's EAN is one number, and a shop that sells the same
-- product as another shop could not record it: the second company's insert failed with a bare unique violation, with
-- nothing on screen to say the barcode was already used somewhere it cannot even see. The number belongs to the
-- company that typed it, so the rule becomes unique(company_id, barcode).
--
-- company_id is denormalised onto the row from its model, kept right by a trigger, because a unique index cannot reach
-- across the join to models. Reads stay governed by the existing policy, which asks the model for the company.

alter table public.variants add column if not exists company_id uuid references public.companies(id);

update public.variants v
   set company_id = m.company_id
  from public.models m
 where m.id = v.model_id and v.company_id is distinct from m.company_id;

alter table public.variants alter column company_id set not null;

create or replace function public.a_variant_carries_its_model_company()
returns trigger language plpgsql set search_path = public as $$
begin
  select m.company_id into new.company_id from public.models m where m.id = new.model_id;
  return new;
end $$;

drop trigger if exists variants_carry_their_model_company on public.variants;
create trigger variants_carry_their_model_company
  before insert or update of model_id on public.variants
  for each row execute function public.a_variant_carries_its_model_company();

create index if not exists variants_company_idx on public.variants(company_id);

alter table public.variants drop constraint if exists variants_barcode_key;
create unique index if not exists variants_company_barcode_key
  on public.variants(company_id, barcode) where barcode is not null;
