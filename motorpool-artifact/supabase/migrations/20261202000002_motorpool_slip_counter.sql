-- Numbered slips other than the fuel-reserve withdrawal slip.
-- Apply in the Supabase SQL editor after motorpool_alloc_ws_no exists.
--
-- motorpool_alloc_ws_no is not replaced. WS- numbers stay on config/ws-counter.
-- This function allocates a different counter row per series:
--   IWS  config/iws-counter   inventory withdrawal
--   RS   config/rs-counter    parts receiving
--   FRS  config/frs-counter   fuel drum delivery
-- Passing series WS uses the same ws-counter row as motorpool_alloc_ws_no,
-- so a WS number cannot be issued from a second counter. The portal keeps
-- calling motorpool_alloc_ws_no for fuel withdrawals.
--
-- INSERT … ON CONFLICT locks that one row. Two saves in the same moment,
-- in the same series, cannot leave with the same seq. A different series
-- locks a different row.

create or replace function public.motorpool_alloc_slip_no(p_series text, p_count integer default 1)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  series text;
  counter_id text;
  n integer;
  next_seq bigint;
  from_seq bigint;
begin
  series := upper(btrim(coalesce(p_series, '')));
  if series = 'WS' then
    counter_id := 'ws-counter';
  elsif series = 'IWS' then
    counter_id := 'iws-counter';
  elsif series = 'RS' then
    counter_id := 'rs-counter';
  elsif series = 'FRS' then
    counter_id := 'frs-counter';
  else
    raise exception 'unknown slip series %', series;
  end if;

  n := coalesce(p_count, 1);
  if n < 1 then
    n := 1;
  end if;
  if n > 100 then
    raise exception 'refusing to allocate more than 100 slip numbers at once';
  end if;

  insert into public.motorpool_docs as d (collection, id, data)
  values ('config', counter_id, jsonb_build_object('seq', n))
  on conflict (collection, id) do update
    set data = jsonb_build_object(
      'seq', coalesce((d.data->>'seq')::bigint, 0) + n
    )
  returning (data->>'seq')::bigint into next_seq;

  from_seq := next_seq - n + 1;

  return jsonb_build_object(
    'series', series,
    'seq', next_seq,
    'from', from_seq,
    'to', next_seq,
    'slipNo', series || '-' || lpad(from_seq::text, greatest(4, length(from_seq::text)), '0')
  );
end;
$$;

revoke all on function public.motorpool_alloc_slip_no(text, integer) from public;

do $grants$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.motorpool_alloc_slip_no(text, integer) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.motorpool_alloc_slip_no(text, integer) from authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.motorpool_alloc_slip_no(text, integer) to service_role';
  end if;
end
$grants$;
