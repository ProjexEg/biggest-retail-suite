-- A code query must narrow to that product. Trigram similarity treats M-0001, M-0039 and M-0040 as near-identical,
-- so a code search returned the whole catalogue with the right row first. Codes in this catalogue are a short letter
-- prefix, a dash, then digits (M-0001, BG-0142); when the query is shaped like that, only the code is consulted and
-- only by prefix. Names keep the forgiving behaviour.
create or replace function public.search_model_ids(p_query text, p_limit integer default 60)
returns table (id uuid, score real)
language sql
stable
security definer
set search_path to 'public'
as $$
  with q as (select public.ar_search_norm(p_query) as needle),
  shaped as (
    select q.needle, (q.needle ~ '^[a-z]{1,4}-?[0-9]{1,6}$') as is_code from q where q.needle <> ''
  ),
  code_hits as (
    select m.id, public.ar_search_norm(m.code) as code_n, s.needle
    from public.models m, shaped s
    where s.is_code and m.company_id = public.current_company_id()
      and public.ar_search_norm(m.code) like s.needle || '%'
  ),
  name_scored as (
    select m.id,
           public.ar_search_norm(m.code) as code_n,
           public.ar_search_norm(m.name) as name_n,
           s.needle
    from public.models m, shaped s
    where not s.is_code and m.company_id = public.current_company_id()
  ),
  name_words as (
    select n.id, n.code_n, n.name_n, n.needle,
           coalesce((select max(similarity(w, n.needle)) from regexp_split_to_table(n.name_n, '\s+') as w), 0) as word_score
    from name_scored n
  ),
  ranked as (
    select c.id,
           (case when c.code_n = c.needle then 100::real else 90::real end) as score,
           c.code_n as sort_key
    from code_hits c
    union all
    select w.id,
           (case
              when w.name_n = w.needle then 95::real
              when w.name_n like w.needle || '%' then 85::real
              when w.code_n like w.needle || '%' then 80::real
              when w.name_n like '%' || w.needle || '%' then 70::real
              else (greatest(w.word_score, similarity(w.name_n, w.needle), similarity(w.code_n, w.needle)) * 60)::real
           end) as score,
           w.code_n as sort_key
    from name_words w
    where w.name_n like '%' || w.needle || '%'
       or w.code_n like '%' || w.needle || '%'
       or w.word_score >= 0.42
       or similarity(w.name_n, w.needle) >= 0.35
       or similarity(w.code_n, w.needle) >= 0.35
  )
  select r.id, r.score from ranked r order by r.score desc, r.sort_key asc
  limit greatest(1, least(coalesce(p_limit, 60), 200));
$$;

revoke all on function public.search_model_ids(text, integer) from public, anon;
grant execute on function public.search_model_ids(text, integer) to authenticated;
