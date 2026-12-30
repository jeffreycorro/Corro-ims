-- CorConDev HR — the list of employees for the materials portal's name pickers (30 Dec 2026).
-- Jeffrey: "when choosing names, it should be from Hr data 201 and ID number consistent".
-- The portal copies this list every hour, so a new hire can be picked there without anyone re-running a script.
--
-- Run this in the Supabase SQL editor for the HR project (kfflyzprxcidmsdjhuej). A deploy does not run it.
-- Nothing in HR changes: the function only reads. Safe to run twice.
--
-- It uses the secret the portal already has: the 'disbursement-feed' row of hr_bot_secrets
-- (20261203000001_hr_disb_feed.sql). No new secret is needed.
--
-- What it returns per employee: record id, ID number, name, nickname, position, department, project, status,
-- date hired and date separated. A person with a rehire date after the last day counts as working (the same rule as
-- 20261230000002_hr_emp_no_lock.sql, so the two files can be run in any order). Never pay, a government or account number, a birthday, a contact or an address.

create extension if not exists pgcrypto;

create or replace function public.hr_staff_list(p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  allowed boolean;
begin
  select exists (
    select 1 from public.hr_bot_secrets
     where id = 'disbursement-feed'
       and secret_sha256 = encode(extensions.digest(coalesce(p_secret, ''), 'sha256'), 'hex')
  ) into allowed;
  if not allowed then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'hrId', e.id,
             'empNo', e.d->>'empNo',
             'name', e.d->>'name',
             'nickname', e.d->>'nickname',
             'position', e.d->>'position',
             'dept', e.d->>'dept',
             'project', e.d->>'project',
             'status', case when e.back and coalesce(e.d->>'status', '') ~* '^separat' then 'Project-Based (Rehired)' else e.d->>'status' end,
             'dateHired', e.d->>'dateHired',
             'separatedOn', case when e.back then '' else e.d->>'separatedOn' end) order by e.d->>'name', e.id)
      from (select x.id, x.data d, coalesce(x.data->>'rehireDate', '') <> '' and x.data->>'rehireDate' > coalesce(x.data->>'separatedOn', '')
                   and x.data->>'rehireDate' <= to_char(now() at time zone 'Asia/Manila', 'YYYY-MM-DD') back
              from public.docs x where x.collection = 'employees') e
  ), '[]'::jsonb);
end $$;

revoke all on function public.hr_staff_list(text) from public;
grant execute on function public.hr_staff_list(text) to anon, authenticated;
