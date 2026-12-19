-- A stand-in for pg_cron, used only by .github/workflows/database.yml.
--
-- The migrations schedule jobs with pg_cron (0162, 0204, 0211, 0219) and Supabase has the extension, but the plain
-- PostgreSQL image the job runs does not. This records the jobs in a table and runs none of them, which is all the
-- schema work needs: every statement the migrations write still has to parse and run against a real server.
create schema if not exists cron;
create table if not exists cron.job (
  jobid bigserial primary key,
  schedule text not null,
  command text not null,
  nodename text default 'localhost',
  nodeport int default 5432,
  database text default current_database(),
  username text default current_user,
  active boolean default true,
  jobname text
);
create or replace function cron.schedule(p_jobname text, p_schedule text, p_command text)
returns bigint language plpgsql as $$
declare v_id bigint;
begin
  insert into cron.job(jobname, schedule, command) values (p_jobname, p_schedule, p_command) returning jobid into v_id;
  return v_id;
end $$;
create or replace function cron.unschedule(p_jobname text)
returns boolean language plpgsql as $$
begin
  delete from cron.job where jobname = p_jobname;
  return true;
end $$;
