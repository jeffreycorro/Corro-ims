-- Close direct access to HR and Motorpool records (2026-12-31).
-- Database: "Corcondev Portal". A deploy does not run this file.
--
-- The HR and Motorpool sites reach these tables only through their Netlify
-- functions, which check who is signed in and then use the service role. The
-- first migrations also opened the tables to every signed-in portal account
-- (policies "using (true)"), and Supabase's default grants left some Motorpool
-- functions callable with the public key alone. Nothing uses those doors.
--
-- No row changes and the service role keeps everything. An account can still
-- read its own profile, and admins can still manage profiles.
-- hr_staff_list, disb_approved_payrolls, hr_employee_* and the other functions
-- that ask for a secret stay open to the main portal, which calls them with
-- the public key.
--
-- The way back: supabase/rollback/20261231000001_reopen_direct_access.sql

begin;
set local lock_timeout = '5s';

do $$
declare
  t text;
  p record;
begin
  foreach t in array array[
    'docs', 'locks', 'hr_allowed_collections',
    'motorpool_docs', 'motorpool_locks', 'motorpool_allowed_collections', 'motorpool_records'
  ] loop
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
  end loop;
end
$$;

revoke all on table public.profiles from public, anon;
revoke truncate, references, trigger on table public.profiles from authenticated;

revoke execute on function
  public.acquire_doc_lock(text, text, text, integer),
  public.acquire_motorpool_doc_lock(text, text, text, integer),
  public.motorpool_issue_record(jsonb, text),
  public.motorpool_seed_vrf_records(),
  public.motorpool_live_vrf_numbers(),
  public.motorpool_next_free(integer[])
from public, anon, authenticated;
revoke execute on function public.is_admin() from public, anon;

-- New tables and functions start closed. One that the main portal calls with
-- the public key needs its own "grant execute ... to anon".
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated;

-- Undo everything above if a door is still open or the sites lost theirs.
do $$
declare
  t text;
  f text;
  v text;
begin
  foreach t in array array[
    'docs', 'locks', 'hr_allowed_collections',
    'motorpool_docs', 'motorpool_locks', 'motorpool_allowed_collections', 'motorpool_records'
  ] loop
    foreach v in array array['select', 'insert', 'update', 'delete'] loop
      if has_table_privilege('anon', 'public.' || t, v) or has_table_privilege('authenticated', 'public.' || t, v) then
        raise exception '% is still open (%)', t, v;
      end if;
      if not has_table_privilege('service_role', 'public.' || t, v) then
        raise exception 'the sites cannot % %', v, t;
      end if;
    end loop;
  end loop;
  foreach f in array array[
    'public.acquire_doc_lock(text, text, text, integer)',
    'public.acquire_motorpool_doc_lock(text, text, text, integer)',
    'public.motorpool_issue_record(jsonb, text)',
    'public.motorpool_seed_vrf_records()',
    'public.motorpool_live_vrf_numbers()',
    'public.motorpool_next_free(integer[])'
  ] loop
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then
      raise exception '% is still open', f;
    end if;
    if not has_function_privilege('service_role', f, 'execute') then
      raise exception 'the sites cannot call %', f;
    end if;
  end loop;
  if not has_table_privilege('authenticated', 'public.profiles', 'select')
     or not has_function_privilege('authenticated', 'public.is_admin()', 'execute') then
    raise exception 'accounts could no longer read their own profile';
  end if;
end
$$;

commit;
