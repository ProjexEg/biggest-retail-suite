-- Test helpers. Everything runs inside one transaction that is rolled back by the runner.
create schema if not exists t;
create or replace function t.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create or replace function t.logout() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('role', 'postgres', true);
end $$;
create or replace function t.ok(p_cond boolean, p_label text) returns void language plpgsql as $$
begin
  if p_cond is not true then raise exception 'ASSERTION FAILED: %', p_label; end if;
  raise notice 'ok - %', p_label;
end $$;
-- Runs a statement and requires it to fail with a message containing p_fragment.
create or replace function t.fails(p_sql text, p_fragment text, p_label text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if position(p_fragment in sqlerrm) = 0 then
      raise exception 'ASSERTION FAILED: % (expected error containing %, got %)', p_label, p_fragment, sqlerrm;
    end if;
    raise notice 'ok - % (%)', p_label, p_fragment;
    return;
  end;
  raise exception 'ASSERTION FAILED: % (statement succeeded but should fail with %)', p_label, p_fragment;
end $$;
grant usage on schema t to public;
grant execute on all functions in schema t to public;
