-- Each person's project split on the disbursement feed (2026-12-04, Jeffrey: "let HR send the split" / "the hr portal payroll
-- should have the split"): payees[].projects = [{ site, days, net }] from the RFD (hr-disburse.js withProjects), the nets adding
-- up to the person's net, so each disbursement voucher names the project(s) it pays for (QuickBooks: billable per project).
-- Same function as 20261203000001, one key more.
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
                        'cash', x->'cash', 'bdo', x->'bdo', 'other', x->'other',
                        'projects', coalesce(x->'projects', '[]'::jsonb)))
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
