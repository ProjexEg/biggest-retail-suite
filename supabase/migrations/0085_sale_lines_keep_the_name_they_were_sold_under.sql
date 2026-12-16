-- A sale line stored only the variant, the quantity, the unit price and the discount, so a reprinted invoice was built
-- from today's catalogue: renaming a model changed what an old invoice said. Each line now keeps the name, colour and
-- size it was sold under, filled in at insert time for every path (console, branch sync, seeds) and read by every print
-- and export. The existing lines are backfilled from the catalogue as it stands today, which is the best available
-- record: those names were not captured when the sales were posted.
alter table public.sale_lines add column if not exists product_name text;
alter table public.sale_lines add column if not exists color_name text;
alter table public.sale_lines add column if not exists size_label text;

update public.sale_lines l
   set product_name = coalesce(l.product_name, m.name),
       color_name   = coalesce(l.color_name, v.color_name),
       size_label   = coalesce(l.size_label, v.size)
  from public.variants v join public.models m on m.id = v.model_id
 where v.id = l.variant_id
   and (l.product_name is null or l.color_name is null or l.size_label is null);

create or replace function public.sale_line_snapshot() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.product_name is null or new.color_name is null or new.size_label is null then
    select m.name, v.color_name, v.size into new.product_name, new.color_name, new.size_label
      from public.variants v join public.models m on m.id = v.model_id
     where v.id = new.variant_id;
  end if;
  return new;
end $$;

drop trigger if exists sale_line_snapshot on public.sale_lines;
create trigger sale_line_snapshot before insert on public.sale_lines
  for each row execute function public.sale_line_snapshot();
