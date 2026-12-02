-- CorConDev HR — approved payrolls for the Disbursement zone (3 Dec 2026).
-- Jeffrey: "one DV per person, HR goes straight to Marian". The materials portal
-- (corcondev-materials, Disbursement) calls this function to bring in each payroll
-- run approved here, with its Request for Disbursement (RFD2026-…): one PAY-
-- request with a line per person, in its own list for Marian. Cristine then pays a
-- cash DV per person and one ODV for the bank part.
--
-- Run this in the Supabase SQL editor for the HR project (kfflyzprxcidmsdjhuej).
-- A deploy does not run it. Nothing in HR changes: the function only reads.
--
-- The caller presents a secret; only its SHA-256 hex is stored, as a row of
-- hr_bot_secrets with id 'disbursement-feed' (same pattern as the approver bot,
-- 20261128000001_hr_bot_approve.sql). Insert that row yourself after generating
-- the secret locally; the secret itself lives only in the portal's Netlify env.
--
-- What it returns, per approved run that has an RFD number, approved on or after
-- p_from (YYYY-MM-DD): the RFD no., the run id, weekly/semi, the period, who
-- approved and when, and per person: HR ID no., name, payout method, bank NAME,
-- gross, deductions, net, cash, BDO and other-bank parts. Never an account number,
-- government number, rate or address.

create extension if not exists pgcrypto;

create or replace function public.disb_approved_payrolls(p_secret text, p_from text default '2026-12-03')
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
             'rfdNo', p.data->>'rfdNo',
             'payrunId', p.id,
             'kind', coalesce(r.data->>'payKind', p.data->>'kind'),
             'from', p.data->>'from',
             'to', p.data->>'to',
             'approvedBy', p.data->>'approvedBy',
             'approvedAt', p.data->>'approvedAt',
             'payees', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'empNo', x->>'empNo', 'name', x->>'name', 'method', x->>'method', 'bank', x->>'bank',
                        'gross', x->'gross', 'ded', x->'ded', 'net', x->'net',
                        'cash', x->'cash', 'bdo', x->'bdo', 'other', x->'other'))
                 from jsonb_array_elements(coalesce(r.data->'payees', '[]'::jsonb)) x), '[]'::jsonb)
           ) order by p.data->>'approvedAt')
      from public.docs p
      join public.docs r on r.collection = 'rfds' and r.id = coalesce(nullif(p.data->>'rfdId', ''), p.id)
     where p.collection = 'payruns'
       and p.data->>'status' = 'approved'
       and coalesce(p.data->>'rfdNo', '') <> ''
       and left(coalesce(p.data->>'approvedAt', ''), 10) >= coalesce(nullif(p_from, ''), '2026-12-03')
  ), '[]'::jsonb);
end $$;

revoke all on function public.disb_approved_payrolls(text, text) from public;
grant execute on function public.disb_approved_payrolls(text, text) to anon, authenticated;
