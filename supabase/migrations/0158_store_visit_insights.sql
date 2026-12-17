-- Storefront insights: short-lived pseudonymous events; never grant raw reads to app users.
create table public.store_visit_events (
  id uuid primary key,
  company_id uuid not null references public.companies(id) on delete cascade,
  visitor_id uuid not null,
  visit_id uuid not null,
  entry_path text not null check (length(entry_path) between 1 and 173),
  page_path text not null check (length(page_path) between 1 and 173),
  product_id uuid,
  viewed_at timestamptz not null default now()
);
create index store_visit_events_company_viewed on public.store_visit_events(company_id, viewed_at);
create index store_visit_events_expiry on public.store_visit_events(viewed_at);
alter table public.store_visit_events enable row level security;
revoke all on public.store_visit_events from public, anon, authenticated, service_role;

create function public.record_store_visit_event(p_company uuid, p_id uuid, p_visitor uuid, p_visit uuid, p_entry text, p_path text, p_product uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.store_visit_events(id, company_id, visitor_id, visit_id, entry_path, page_path, product_id)
  select p_id, p_company, p_visitor, p_visit, p_entry, p_path, p_product
  where p_product is null or exists (
    select 1 from public.models m where m.id = p_product and m.company_id = p_company
      and m.active and m.published and p_path = '/products/' || m.slug
  )
  on conflict (id) do nothing;
$$;
revoke all on function public.record_store_visit_event(uuid, uuid, uuid, uuid, text, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.record_store_visit_event(uuid, uuid, uuid, uuid, text, text, uuid) to service_role;

create function public.store_visit_insights(p_days integer default 7)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_company uuid;
  v_from timestamptz;
  v_cairo_today date := (now() at time zone 'Africa/Cairo')::date;
begin
  select company_id into v_company from public.profiles
    where id = auth.uid() and active and role in ('admin', 'super_admin');
  if v_company is null then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_days is null or p_days not in (1, 7, 30) then raise exception 'INVALID_PERIOD' using errcode = '22023'; end if;
  v_from := greatest((v_cairo_today - (p_days - 1))::timestamp at time zone 'Africa/Cairo', now() - interval '30 days');
  return (
    with events as materialized (
      select * from public.store_visit_events where company_id = v_company and viewed_at >= v_from
    ), daily as (
      select (viewed_at at time zone 'Africa/Cairo')::date d, count(*) views, count(distinct visitor_id) visitors
      from events group by 1
    ), page_totals as (
      select page_path path, count(*) views, count(distinct visitor_id) visitors
      from events group by 1 order by views desc, path limit 25
    ), first_seen as (
      select distinct on (visitor_id, visit_id) visitor_id, visit_id, entry_path
      from events order by visitor_id, visit_id, viewed_at, id
    ), entries as (
      select entry_path path, count(*) visits, count(distinct visitor_id) visitors
      from first_seen group by 1 order by visits desc, path limit 25
    ), product_totals as (
      select product_id id, max(page_path) path, count(*) views, count(distinct visitor_id) visitors
      from events where product_id is not null group by 1 order by views desc, id limit 25
    )
    select jsonb_build_object(
      'visitors', (select count(distinct visitor_id) from events),
      'visits', (select count(*) from first_seen),
      'views', (select count(*) from events),
      'productViews', (select count(*) from events where product_id is not null),
      'daily', (select coalesce(jsonb_agg(jsonb_build_object('day', v_cairo_today - n, 'views', coalesce(d.views, 0), 'visitors', coalesce(d.visitors, 0)) order by n desc), '[]'::jsonb)
        from generate_series(0, p_days - 1) n left join daily d on d.d = v_cairo_today - n),
      'pages', (select coalesce(jsonb_agg(to_jsonb(p) order by p.views desc, p.path), '[]'::jsonb) from page_totals p),
      'entries', (select coalesce(jsonb_agg(to_jsonb(e) order by e.visits desc, e.path), '[]'::jsonb) from entries e),
      'products', (select coalesce(jsonb_agg(to_jsonb(t) || jsonb_build_object('name', m.name, 'code', m.code) order by t.views desc, t.id), '[]'::jsonb)
        from product_totals t left join public.models m on m.id = t.id and m.company_id = v_company)
    )
  );
end;
$$;
revoke all on function public.store_visit_insights(integer) from public, anon, authenticated, service_role;
grant execute on function public.store_visit_insights(integer) to authenticated;

create function public.expire_store_visit_events() returns void
language sql security definer set search_path = '' as $$
  delete from public.store_visit_events where viewed_at < now() - interval '30 days';
$$;
revoke all on function public.expire_store_visit_events() from public, anon, authenticated, service_role;
grant execute on function public.expire_store_visit_events() to service_role;
