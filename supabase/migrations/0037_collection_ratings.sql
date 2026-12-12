-- 0037: collection ratings.
-- A customer can rate a collection once (1-5 stars, optional short comment) and edit their own rating.
-- Ratings show immediately (no pre-moderation); an admin can hide one, and that action is audited.
-- Writes arrive through the storefront's own server route, which holds the secret key and rate-limits
-- by IP; the database enforces the same rules again so nothing depends on the caller behaving.

create table if not exists public.collection_ratings (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  category_id uuid not null references public.categories(id) on delete cascade,
  customer_key text not null check (length(customer_key) between 8 and 100),
  rating int not null check (rating between 1 and 5),
  comment text check (comment is null or length(btrim(comment)) between 1 and 280),
  display_name text check (display_name is null or length(btrim(display_name)) between 1 and 40),
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (category_id, customer_key)
);
create index if not exists collection_ratings_category_idx on public.collection_ratings(category_id, created_at desc);
create index if not exists collection_ratings_key_idx on public.collection_ratings(customer_key, created_at desc);

alter table public.collection_ratings enable row level security;

-- Staff can read every rating of their company; customers never touch the table directly.
drop policy if exists collection_ratings_staff_read on public.collection_ratings;
create policy collection_ratings_staff_read on public.collection_ratings for select
  using (company_id = public.current_company_id());

drop policy if exists collection_ratings_staff_update on public.collection_ratings;
create policy collection_ratings_staff_update on public.collection_ratings for update
  using (company_id = public.current_company_id() and public.current_app_role() in ('super_admin','admin'))
  with check (company_id = public.current_company_id());

-- A flood guard that does not depend on the caller: ten ratings per customer key per hour.
create or replace function public.collection_ratings_flood_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare recent int;
begin
  select count(*) into recent from public.collection_ratings
    where customer_key = new.customer_key and created_at > now() - interval '1 hour';
  if recent >= 10 then raise exception 'RATING_RATE_LIMITED'; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists collection_ratings_guard on public.collection_ratings;
create trigger collection_ratings_guard before insert on public.collection_ratings
  for each row execute function public.collection_ratings_flood_guard();

drop trigger if exists collection_ratings_touch on public.collection_ratings;
create or replace function public.collection_ratings_touch()
returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger collection_ratings_touch before update on public.collection_ratings
  for each row execute function public.collection_ratings_touch();

-- Per-collection summary for the storefront and for the admin list. Hidden ratings are excluded.
create or replace function public.collection_rating_summary(p_category uuid default null)
returns table (category_id uuid, slug text, name text, rating_count bigint, rating_avg numeric, hidden_count bigint)
language sql stable security definer set search_path = public as $$
  select c.id, c.slug, c.name,
         count(r.id) filter (where r.hidden = false) as rating_count,
         round(avg(r.rating) filter (where r.hidden = false), 2) as rating_avg,
         count(r.id) filter (where r.hidden = true) as hidden_count
  from public.categories c
  left join public.collection_ratings r on r.category_id = c.id
  where c.company_id = public.current_company_id()
    and (p_category is null or c.id = p_category)
  group by c.id, c.slug, c.name
  order by rating_count desc, c.name;
$$;
grant execute on function public.collection_rating_summary(uuid) to authenticated;

-- Hiding a rating is an admin decision and leaves a trace.
create or replace function public.set_collection_rating_hidden(p_id uuid, p_hidden boolean)
returns void language plpgsql security definer set search_path = public as $$
declare before_row public.collection_ratings%rowtype;
begin
  if public.current_app_role() not in ('super_admin','admin') then raise exception 'FORBIDDEN'; end if;
  select * into before_row from public.collection_ratings
    where id = p_id and company_id = public.current_company_id() for update;
  if not found then raise exception 'RATING_NOT_FOUND'; end if;
  update public.collection_ratings set hidden = p_hidden where id = p_id;
  insert into public.audit_logs(company_id, actor_id, action, entity, entity_id, before_data, after_data)
  values (before_row.company_id, auth.uid(), case when p_hidden then 'rating.hidden' else 'rating.shown' end,
          'collection_rating', p_id::text, jsonb_build_object('hidden', before_row.hidden), jsonb_build_object('hidden', p_hidden));
end $$;
revoke all on function public.set_collection_rating_hidden(uuid, boolean) from public, anon;
grant execute on function public.set_collection_rating_hidden(uuid, boolean) to authenticated;
