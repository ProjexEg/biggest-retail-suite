-- 0211: the 36-hour backup guard the panel already promises, actually running.
--
-- The backup panel says «غياب نسخة ناجحة 36 ساعة يرسل تنبيهًا حرجًا». Nothing sent it: backup_runs can be empty for
-- months and the console stays quiet, which is the one silence that matters - the owner believes a guard is watching.
-- This schedules the check with pg_cron and raises the same critical notification the sentence describes.
--
-- It fires immediately on an empty table, and that is correct: today nothing is copying this database anywhere, and the
-- person who owns it should be told so rather than shown a green screen.

-- The extension is optional here, exactly as in 0162 and 0204: Supabase offers pg_cron, a plain PostgreSQL
-- (the shop server's own database, a throw-away test cluster) does not, and on those the create must not abort the
-- whole migration chain. Where it cannot be created the function still exists and the schedule block below is skipped.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    execute 'create extension if not exists pg_cron';
  end if;
exception when others then
  raise notice 'pg_cron not enabled: %', sqlerrm;
end $$;

-- backup_runs carries no company column: it is one server's backup history, not a per-company ledger. So the check is
-- global, and the alert goes to every company's admins - the database it protects is the one they all share.
create or replace function public.check_backup_freshness()
returns void language plpgsql security definer set search_path = public as $$
declare
  company record;
  last_ok timestamptz;
begin
  select max(coalesce(finished_at, started_at)) into last_ok
    from public.backup_runs
   where status in ('ok', 'restore_tested');

  if last_ok is not null and last_ok >= now() - interval '36 hours' then return; end if;

  for company in select id from public.companies loop
    -- One notification a day, not one an hour: the dedupe key carries the day, so a stale backup is raised once and
    -- again tomorrow if it is still stale.
    perform public.emit_notification(
      company.id,
      'backup',
      'critical',
      'مفيش نسخة احتياطية ناجحة',
      case when last_ok is null
           then 'مافيش أي نسخة احتياطية مسجلة لقاعدة البيانات دي. البيانات الحالية (الطلبات والفواتير والمخزون) مش بتتنسخ في أي مكان.'
           else 'آخر نسخة ناجحة كانت في ' || to_char(last_ok at time zone 'Africa/Cairo', 'DD/MM/YYYY HH24:MI') || ' — عدّت أكثر من 36 ساعة.'
      end,
      array['super_admin','admin']::text[],
      null,
      null,
      'backup_runs',
      null,
      'system_admin',
      'backup-stale-' || company.id::text || '-' || to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM-DD')
    );
  end loop;
end $$;

revoke all on function public.check_backup_freshness() from public, anon, authenticated;

-- Every hour at a quarter past, so it is not competing with the top-of-hour jobs.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'backup-freshness-check';
    perform cron.schedule('backup-freshness-check', '15 * * * *', 'select public.check_backup_freshness()');
  end if;
exception when others then
  raise notice 'backup-freshness-check not scheduled: %', sqlerrm;
end $$;
