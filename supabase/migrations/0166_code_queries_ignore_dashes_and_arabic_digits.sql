-- A code typed the way a person types it must still find the product: M0001 without the dash, or M-٠٠٠١ with
-- Arabic-Indic digits. The code branch now compares a normalized code on both sides, with the dash, spaces and
-- underscores removed and the digits folded to ASCII.
create or replace function public.ar_search_norm(p_text text)
returns text
language sql
immutable
as $$
  select translate(lower(translate(coalesce(p_text, ''), 'أإآٱىةًٌٍَُِّْـ', 'اااايه')), '٠١٢٣٤٥٦٧٨٩', '0123456789');
$$;

create or replace function public.ar_code_norm(p_text text)
returns text
language sql
immutable
as $$
  select regexp_replace(public.ar_search_norm(p_text), '[-_[:space:]]', '', 'g');
$$;

create or replace function public.search_model_ids(p_query text, p_limit integer default 60)
returns table (id uuid, score real)
language sql
stable
security definer
set search_path to 'public'
as $$
  with q as (select public.ar_search_norm(p_query) as needle, public.ar_code_norm(p_query) as code_needle),
  shaped as (
    select q.needle, q.code_needle, (q.code_needle ~ '^[a-z]{1,4}[0-9]{1,6}$') as is_code from q where q.needle <> ''
  ),
  code_hits as (
    select m.id, public.ar_code_norm(m.code) as code_n, s.code_needle
    from public.models m, shaped s
    where s.is_code and m.company_id = public.current_company_id()
      and public.ar_code_norm(m.code) like s.code_needle || '%'
  ),
  name_scored as (
    select m.id, public.ar_code_norm(m.code) as code_n, public.ar_search_norm(m.name) as name_n, s.needle
    from public.models m, shaped s
    where not s.is_code and m.company_id = public.current_company_id()
  ),
  name_words as (
    select n.id, n.code_n, n.name_n, n.needle,
           coalesce((select max(similarity(w, n.needle)) from regexp_split_to_table(n.name_n, '\s+') as w), 0) as word_score
    from name_scored n
  ),
  ranked as (
    select c.id, (case when c.code_n = c.code_needle then 100::real else 90::real end) as score, c.code_n as sort_key
    from code_hits c
    union all
    select w.id,
           (case
              when w.name_n = w.needle then 95::real
              when w.name_n like w.needle || '%' then 85::real
              when w.code_n like public.ar_code_norm(w.needle) || '%' then 80::real
              when w.name_n like '%' || w.needle || '%' then 70::real
              else (greatest(w.word_score, similarity(w.name_n, w.needle)) * 60)::real
           end) as score,
           w.code_n as sort_key
    from name_words w
    where w.name_n like '%' || w.needle || '%'
       or w.code_n like public.ar_code_norm(w.needle) || '%'
       or w.word_score >= 0.42
       or similarity(w.name_n, w.needle) >= 0.35
  )
  select r.id, r.score from ranked r order by r.score desc, r.sort_key asc
  limit greatest(1, least(coalesce(p_limit, 60), 200));
$$;

revoke all on function public.search_model_ids(text, integer) from public, anon;
grant execute on function public.search_model_ids(text, integer) to authenticated;
