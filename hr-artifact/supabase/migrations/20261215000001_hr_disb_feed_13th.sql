-- The 13th month pay on the disbursement feed (2026-12-15, Jeffrey: "this is the 13th month how can we put this in the
-- portal and approve"). HR files it as one Request for Disbursement of its own (rfds, payKind '13th', id '13th|2026',
-- hr-13th.js) with no payroll run behind it, so the feed, which listed approved payruns only, never sent it to Marian.
--
-- Run this in the Supabase SQL editor for the HR project (kfflyzprxcidmsdjhuej). A deploy does not run it. Nothing in HR
-- changes: the function only reads. Run it LAST: the materials portal first needs ops-060-disb-13th-month.sql and the build
-- that knows kind '13th' (until then it refuses the request and asks again on its next look; nothing is lost).
--
-- Same function as 20261205000001, same columns, weekly and semi-monthly unchanged. Added: an RFD with payKind '13th' that
-- is Approved AND carries the approval stamp (pdfIncludesSignature, set only by Jeffrey's approval in the Approver tab or on
-- the connector, hr-approver.js approveRecord), has its RFD number, and was approved on or after p_from. A draft, one still
-- For approval, taken back or disapproved is never sent.
create or replace function public.disb_approved_payrolls(p_secret text, p_from text default '2026-12-03')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  allowed boolean;
  since text := coalesce(nullif(p_from, ''), '2026-12-03');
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
    with runs as (
      select p.data->>'rfdNo' as rfd_no, p.id as run_id, coalesce(r.data->>'payKind', p.data->>'kind') as kind,
             p.data->>'from' as from_day, p.data->>'to' as to_day,
             p.data->>'approvedBy' as approved_by, p.data->>'approvedAt' as approved_at, r.data->'payees' as payees
        from public.docs p
        join public.docs r on r.collection = 'rfds' and r.id = coalesce(nullif(p.data->>'rfdId', ''), p.id)
       where p.collection = 'payruns'
         and p.data->>'status' = 'approved'
         and coalesce(p.data->>'rfdNo', '') <> ''
      union all
      select r.data->>'no', r.id, '13th', r.data->>'from', r.data->>'to', r.data->>'approvedBy', r.data->>'approvedAt', r.data->'payees'
        from public.docs r
       where r.collection = 'rfds'
         and lower(coalesce(r.data->>'payKind', '')) = '13th'
         and r.data->>'status' = 'Approved'
         and r.data->>'pdfIncludesSignature' = 'true'
         and coalesce(r.data->>'no', '') <> ''
    )
    select jsonb_agg(jsonb_build_object(
             'rfdNo', rfd_no,
             'payrunId', run_id,
             'kind', kind,
             'from', from_day,
             'to', to_day,
             'approvedBy', approved_by,
             'approvedAt', approved_at,
             'payees', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'empNo', x->>'empNo', 'name', x->>'name', 'method', x->>'method', 'bank', x->>'bank',
                        'gross', x->'gross', 'ded', x->'ded', 'net', x->'net',
                        'cash', x->'cash', 'bdo', x->'bdo', 'other', x->'other',
                        'projects', coalesce(x->'projects', '[]'::jsonb)))
                 from jsonb_array_elements(coalesce(runs.payees, '[]'::jsonb)) x), '[]'::jsonb)
           ) order by approved_at)
      from runs
     where left(coalesce(approved_at, ''), 10) >= since
  ), '[]'::jsonb);
end $$;

revoke all on function public.disb_approved_payrolls(text, text) from public;
grant execute on function public.disb_approved_payrolls(text, text) to anon, authenticated;
