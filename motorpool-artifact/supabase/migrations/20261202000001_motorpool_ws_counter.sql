-- Atomic fuel-reserve withdrawal slip counter.
-- Apply in the Supabase SQL editor after the motorpool_docs table exists.
--
-- One row: motorpool_docs (collection = 'config', id = 'ws-counter').
-- data.seq is the last number handed out. The next approval receives seq+1
-- as WS-0001, WS-0002, … This function does not rewrite VRF rows and does
-- not renumber anything already stored.
--
-- INSERT … ON CONFLICT locks that one row, so two approvals in the same
-- moment cannot leave with the same seq.

create or replace function public.motorpool_alloc_ws_no(p_count integer default 1)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
  next_seq bigint;
  from_seq bigint;
begin
  n := coalesce(p_count, 1);
  if n < 1 then
    n := 1;
  end if;
  if n > 100 then
    raise exception 'refusing to allocate more than 100 slip numbers at once';
  end if;

  insert into public.motorpool_docs as d (collection, id, data)
  values ('config', 'ws-counter', jsonb_build_object('seq', n))
  on conflict (collection, id) do update
    set data = jsonb_build_object(
      'seq', coalesce((d.data->>'seq')::bigint, 0) + n
    )
  returning (data->>'seq')::bigint into next_seq;

  from_seq := next_seq - n + 1;

  return jsonb_build_object(
    'seq', next_seq,
    'from', from_seq,
    'to', next_seq,
    'wsNo', 'WS-' || lpad(from_seq::text, greatest(4, length(from_seq::text)), '0')
  );
end;
$$;

revoke all on function public.motorpool_alloc_ws_no(integer) from public;

do $grants$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.motorpool_alloc_ws_no(integer) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.motorpool_alloc_ws_no(integer) from authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.motorpool_alloc_ws_no(integer) to service_role';
  end if;
end
$grants$;
