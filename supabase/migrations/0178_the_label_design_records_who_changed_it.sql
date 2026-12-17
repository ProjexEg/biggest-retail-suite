-- The design row has an updated_by column, but nothing filled it: the screen had to send the actor with every save, so
-- a write that forgot it left the row claiming nobody changed it. The trigger fills it from the session, so the record
-- is the database's statement rather than the caller's.
--
-- A write that carries no user (a service-level process, a migration, a seed) keeps whatever actor was already there
-- instead of blanking it: losing the last known author is worse than an unchanged one.
create or replace function public.label_templates_stamp_actor()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  if auth.uid() is not null then
    new.updated_by := auth.uid();
  end if;
  return new;
end $$;

drop trigger if exists label_templates_stamp_actor on public.label_templates;
create trigger label_templates_stamp_actor before insert or update on public.label_templates
  for each row execute function public.label_templates_stamp_actor();
