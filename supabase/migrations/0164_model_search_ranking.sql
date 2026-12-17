-- Catalogue search that forgives a typo, and folds the Arabic letter variants that look identical when typed on a
-- phone. The admin used ilike on name and code, so one wrong letter found nothing. Scoring runs per word, because a
-- near miss on one word of a long name is diluted to nothing when it is compared against the whole name.
create extension if not exists pg_trgm;

create or replace function public.ar_search_norm(p_text text)
returns text
language sql
immutable
as $$
  select lower(translate(coalesce(p_text, ''), 'أإآٱىةًٌٍَُِّْـ', 'اااايه'));
$$;

create or replace function public.search_model_ids(p_query text, p_limit integer default 60)
returns table (id uuid, score real)
language sql
stable
security definer
set search_path to 'public'
as $$
  with q as (select public.ar_search_norm(p_query) as needle),
  scored as (
    select m.id,
           public.ar_search_norm(m.code) as code_n,
           public.ar_search_norm(m.name) as name_n,
           q.needle
    from public.models m, q
    where m.company_id = public.current_company_id() and q.needle <> ''
  ),
  words as (
    select s.id, s.code_n, s.name_n, s.needle,
           coalesce((select max(similarity(w, s.needle)) from regexp_split_to_table(s.name_n, '\s+') as w), 0) as word_score
    from scored s
  )
  select w.id,
         (case
            when w.code_n = w.needle then 100::real
            when w.name_n = w.needle then 95::real
            when w.name_n like w.needle || '%' then 85::real
            when w.code_n like w.needle || '%' then 80::real
            when w.name_n like '%' || w.needle || '%' then 70::real
            else (greatest(w.word_score, similarity(w.name_n, w.needle), similarity(w.code_n, w.needle)) * 60)::real
         end) as score
  from words w
  where w.name_n like '%' || w.needle || '%'
     or w.code_n like '%' || w.needle || '%'
     or w.word_score >= 0.42
     or similarity(w.name_n, w.needle) >= 0.35
     or similarity(w.code_n, w.needle) >= 0.35
  order by score desc, w.code_n asc
  limit greatest(1, least(coalesce(p_limit, 60), 200));
$$;

revoke all on function public.search_model_ids(text, integer) from public, anon;
grant execute on function public.search_model_ids(text, integer) to authenticated;

create index if not exists models_name_trgm on public.models using gin (lower(name) gin_trgm_ops);
create index if not exists models_code_trgm on public.models using gin (lower(code) gin_trgm_ops);
