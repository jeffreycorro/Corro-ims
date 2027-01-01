-- CorConDev HR and Motorpool — what waits at each desk, for the materials portal's home screen (2 Jan 2027).
-- Jeffrey: "Also put HR and motorpool desk status".
--
-- Run this in the Supabase SQL editor for the HR project (kfflyzprxcidmsdjhuej). A deploy does not run it.
-- Nothing in HR or Motorpool changes: the function only reads. Safe to run twice.
--
-- It uses the secret the portal already has: the 'disbursement-feed' row of hr_bot_secrets
-- (20261203000001_hr_disb_feed.sql). No new secret is needed.
--
-- What it returns: for each kind of work, one date per waiting item ("2026-12-28", or null when the item has none).
-- Never a name, a number, an amount, a reason or a record id.
--
-- The rules are HR's own dashboard (hr-artifact/public/hr-home.js, contractState in index.html) and Motorpool's own
-- Reminders (openBreakdowns in motorpool-artifact/public/index.html). Change them together.

create extension if not exists pgcrypto;

create or replace function public.desk_waiting_counts(p_secret text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  allowed boolean;
  today text := to_char(now() at time zone 'Asia/Manila', 'YYYY-MM-DD');
  soon text := to_char((now() at time zone 'Asia/Manila')::date + 30, 'YYYY-MM-DD');
  out jsonb;
begin
  select exists (
    select 1 from public.hr_bot_secrets
     where id = 'disbursement-feed'
       and secret_sha256 = encode(extensions.digest(coalesce(p_secret, ''), 'sha256'), 'hex')
  ) into allowed;
  if not allowed then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  with waits as (
    -- leave forms HR has to check
    select 'hr-leave' step, x.data->>'filedOn' d from public.docs x
     where x.collection = 'leaves' and x.data->>'status' in ('Filed', 'For signature')
    union all
    -- leave, cash advance and disbursement request forms at Jeffrey's final approval
    select 'hr-final', coalesce(nullif(x.data->>'filedOn', ''), x.data->>'date') from public.docs x
     where x.collection in ('leaves', 'advances', 'rfds') and x.data->>'status' = 'For approval'
       and coalesce(x.data->>'pdfIncludesSignature', '') in ('', 'false')
    union all
    select 'hr-report', r.work_date::text from public.hr_site_reports r where r.status = 'New'
    union all
    select 'hr-punch', p.work_date::text from public.hr_time_punches p where p.status = 'New'
    union all
    -- contracts with an end date; a Regular employee has no term, a Separated one no contract
    select case when c.d < today then 'hr-ended' else 'hr-ending' end, c.d
      from (select substring(x.data->>'contractEnd' from '^\d{4}-\d\d-\d\d') d from public.docs x
             where x.collection = 'employees' and coalesce(x.data->>'status', '') !~* '^(separat|regular)') c
     where c.d <= soon
    union all
    -- VRFs: to approve (any word that is neither approved nor finished), and approved but not liquidated
    select case when m.data->>'status' = 'Approved' then 'mp-liquidate' else 'mp-vrf' end, m.data->>'date'
      from public.motorpool_records m
     where m.kind = 'reserve' and m.live and coalesce(m.data->>'status', '') not in ('Closed', 'Cancelled', 'Rejected', 'Archived')
    union all
    -- units off the road: a mechanic's job order that took the unit down and has no day it came back
    select 'mp-down', coalesce(nullif(j->>'downFrom', ''), j->>'raised')
      from public.motorpool_docs k, jsonb_array_elements(case when jsonb_typeof(k.data->'rows') = 'array' then k.data->'rows' else '[]'::jsonb end) j
     where k.collection = 'ops' and k.id = 'mechanic' and j->>'down' = 'true' and coalesce(j->>'downTo', '') = ''
    union all
    select 'mp-down', b->>'date'
      from public.motorpool_docs k, jsonb_array_elements(case when jsonb_typeof(k.data->'rows') = 'array' then k.data->'rows' else '[]'::jsonb end) b
     where k.collection = 'ops' and k.id = 'breakdowns' and coalesce(b->>'status', '') <> 'Resolved'
  )
  select coalesce(jsonb_object_agg(s.step, s.dates), '{}'::jsonb) into out
    from (select w.step, jsonb_agg(substring(w.d from '^\d{4}-\d\d-\d\d')) dates from waits w group by w.step) s;
  return out;
end $$;

revoke all on function public.desk_waiting_counts(text) from public;
grant execute on function public.desk_waiting_counts(text) to anon, authenticated;
notify pgrst, 'reload schema';
