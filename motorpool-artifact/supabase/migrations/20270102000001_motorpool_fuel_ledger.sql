-- Fuel tank stock ledger, fill history, and VRF correction audit.
-- Apply in the Supabase SQL editor (project kfflyzprxcidmsdjhuej) BEFORE
-- deploying the Motorpool site that reads these tables. This file was NOT
-- run against production by the PR.
--
-- Additive. Does not rewrite motorpool_records or motorpool_docs.
-- Does not assign withdrawal-slip numbers. Does not import sheet rows.
--
-- MANUAL STEP after merge:
--   1. Run this file in the SQL editor.
--   2. Redeploy corcondev-motorpool.
-- The ledger tab can still compute live VRF stock from existing records
-- if this file is not applied yet, but imported history, fill history,
-- and the correction audit trail need these tables.
--
-- Rollback:
--   drop function if exists public.motorpool_admin_correct_vrf(jsonb);
--   drop function if exists public.motorpool_fuel_ledger_upsert(jsonb);
--   drop function if exists public.motorpool_fuel_fill_upsert(jsonb);
--   drop table if exists public.motorpool_vrf_audit;
--   drop table if exists public.motorpool_fuel_fills;
--   drop table if exists public.motorpool_fuel_stock;

create table if not exists public.motorpool_fuel_stock (
  id text primary key,
  kind text not null check (kind in ('purchase', 'withdrawal')),
  occurred_on date,
  supplier text,
  liters numeric,
  price_per_l numeric,
  amount numeric,
  vrf_no text,
  bill_ref text,
  ws_no text,
  vehicle text,
  project text,
  status text not null default 'posted' check (status in ('posted', 'void')),
  fifo_cost numeric,
  running_liters numeric,
  source text not null default 'portal',
  import_key text,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists motorpool_fuel_stock_ws_uidx
  on public.motorpool_fuel_stock (ws_no)
  where ws_no is not null and btrim(ws_no) <> '';

create unique index if not exists motorpool_fuel_stock_import_uidx
  on public.motorpool_fuel_stock (import_key)
  where import_key is not null and btrim(import_key) <> '';

create index if not exists motorpool_fuel_stock_date_idx
  on public.motorpool_fuel_stock (occurred_on, kind);

create index if not exists motorpool_fuel_stock_vrf_idx
  on public.motorpool_fuel_stock (vrf_no);

create table if not exists public.motorpool_fuel_fills (
  id text primary key,
  occurred_on date,
  unit_code text,
  liters numeric,
  odo numeric,
  prev_odo numeric,
  meter_kind text,
  km_per_l numeric,
  l_per_hr numeric,
  amount numeric,
  vrf_no text,
  supplier text,
  project text,
  source_tab text,
  import_key text,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists motorpool_fuel_fills_import_uidx
  on public.motorpool_fuel_fills (import_key)
  where import_key is not null and btrim(import_key) <> '';

create index if not exists motorpool_fuel_fills_unit_date_idx
  on public.motorpool_fuel_fills (unit_code, occurred_on);

create table if not exists public.motorpool_vrf_audit (
  id text primary key,
  vrf_no text not null,
  action text not null check (action in ('liquidate', 'correct', 'cancel')),
  actor text not null,
  acted_at timestamptz not null default timezone('utc', now()),
  reason text not null,
  evidence_ref text,
  old_value jsonb,
  new_value jsonb,
  data jsonb not null default '{}'::jsonb
);

create index if not exists motorpool_vrf_audit_vrf_idx
  on public.motorpool_vrf_audit (vrf_no, acted_at desc);

create or replace function public.motorpool_fuel_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

do $trg$
begin
  if not exists (
    select 1 from pg_trigger where tgname = 'motorpool_fuel_stock_touch'
  ) then
    create trigger motorpool_fuel_stock_touch
      before update on public.motorpool_fuel_stock
      for each row execute function public.motorpool_fuel_touch_updated_at();
  end if;
  if not exists (
    select 1 from pg_trigger where tgname = 'motorpool_fuel_fills_touch'
  ) then
    create trigger motorpool_fuel_fills_touch
      before update on public.motorpool_fuel_fills
      for each row execute function public.motorpool_fuel_touch_updated_at();
  end if;
end
$trg$;

-- Voided withdrawal slips stay. A delete is refused so a WS number cannot
-- disappear and later be handed out again.
create or replace function public.motorpool_fuel_stock_keep_void()
returns trigger
language plpgsql
as $$
begin
  raise exception 'motorpool_fuel_stock rows are never deleted; mark VOID instead';
end;
$$;

do $trg$
begin
  if not exists (
    select 1 from pg_trigger where tgname = 'motorpool_fuel_stock_no_delete'
  ) then
    create trigger motorpool_fuel_stock_no_delete
      before delete on public.motorpool_fuel_stock
      for each row execute function public.motorpool_fuel_stock_keep_void();
  end if;
end
$trg$;

create or replace function public.motorpool_fuel_ledger_upsert(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  rec jsonb;
  n integer := 0;
  row_id text;
  ws text;
begin
  if p is null or jsonb_typeof(p) <> 'array' then
    raise exception 'motorpool_fuel_ledger_upsert expects a JSON array';
  end if;
  for rec in select value from jsonb_array_elements(p)
  loop
    row_id := coalesce(nullif(rec->>'id', ''), rec->>'import_key');
    if row_id is null or btrim(row_id) = '' then
      raise exception 'fuel ledger row needs an id or import_key';
    end if;
    ws := nullif(btrim(coalesce(rec->>'ws_no', '')), '');
    insert into public.motorpool_fuel_stock as s (
      id, kind, occurred_on, supplier, liters, price_per_l, amount,
      vrf_no, bill_ref, ws_no, vehicle, project, status, fifo_cost,
      running_liters, source, import_key, data
    ) values (
      row_id,
      rec->>'kind',
      nullif(rec->>'occurred_on', '')::date,
      rec->>'supplier',
      nullif(rec->>'liters', '')::numeric,
      nullif(rec->>'price_per_l', '')::numeric,
      nullif(rec->>'amount', '')::numeric,
      rec->>'vrf_no',
      rec->>'bill_ref',
      ws,
      rec->>'vehicle',
      rec->>'project',
      coalesce(nullif(rec->>'status', ''), 'posted'),
      nullif(rec->>'fifo_cost', '')::numeric,
      nullif(rec->>'running_liters', '')::numeric,
      coalesce(nullif(rec->>'source', ''), 'import'),
      nullif(rec->>'import_key', ''),
      coalesce(rec->'data', '{}'::jsonb)
    )
    on conflict (id) do update set
      kind = excluded.kind,
      occurred_on = excluded.occurred_on,
      supplier = excluded.supplier,
      liters = excluded.liters,
      price_per_l = excluded.price_per_l,
      amount = excluded.amount,
      vrf_no = excluded.vrf_no,
      bill_ref = excluded.bill_ref,
      ws_no = coalesce(s.ws_no, excluded.ws_no),
      vehicle = excluded.vehicle,
      project = excluded.project,
      status = case when s.status = 'void' then 'void' else excluded.status end,
      fifo_cost = excluded.fifo_cost,
      running_liters = excluded.running_liters,
      source = excluded.source,
      import_key = coalesce(s.import_key, excluded.import_key),
      data = excluded.data;
    n := n + 1;
  end loop;
  return jsonb_build_object('upserted', n);
end;
$$;

create or replace function public.motorpool_fuel_fill_upsert(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  rec jsonb;
  n integer := 0;
  row_id text;
begin
  if p is null or jsonb_typeof(p) <> 'array' then
    raise exception 'motorpool_fuel_fill_upsert expects a JSON array';
  end if;
  for rec in select value from jsonb_array_elements(p)
  loop
    row_id := coalesce(nullif(rec->>'id', ''), rec->>'import_key');
    if row_id is null or btrim(row_id) = '' then
      raise exception 'fuel fill row needs an id or import_key';
    end if;
    insert into public.motorpool_fuel_fills as f (
      id, occurred_on, unit_code, liters, odo, prev_odo, meter_kind,
      km_per_l, l_per_hr, amount, vrf_no, supplier, project, source_tab,
      import_key, data
    ) values (
      row_id,
      nullif(rec->>'occurred_on', '')::date,
      rec->>'unit_code',
      nullif(rec->>'liters', '')::numeric,
      nullif(rec->>'odo', '')::numeric,
      nullif(rec->>'prev_odo', '')::numeric,
      rec->>'meter_kind',
      nullif(rec->>'km_per_l', '')::numeric,
      nullif(rec->>'l_per_hr', '')::numeric,
      nullif(rec->>'amount', '')::numeric,
      rec->>'vrf_no',
      rec->>'supplier',
      rec->>'project',
      rec->>'source_tab',
      nullif(rec->>'import_key', ''),
      coalesce(rec->'data', '{}'::jsonb)
    )
    on conflict (id) do update set
      occurred_on = excluded.occurred_on,
      unit_code = excluded.unit_code,
      liters = excluded.liters,
      odo = excluded.odo,
      prev_odo = excluded.prev_odo,
      meter_kind = excluded.meter_kind,
      km_per_l = excluded.km_per_l,
      l_per_hr = excluded.l_per_hr,
      amount = excluded.amount,
      vrf_no = excluded.vrf_no,
      supplier = excluded.supplier,
      project = excluded.project,
      source_tab = excluded.source_tab,
      import_key = coalesce(f.import_key, excluded.import_key),
      data = excluded.data;
    n := n + 1;
  end loop;
  return jsonb_build_object('upserted', n);
end;
$$;

-- Admin correction of one VRF. Called only by the Netlify function after
-- the signed-in name is Jeffrey James M. Corro or Carmel. Never run from
-- CI or deploy. Bypass GUCs last for this transaction only.
create or replace function public.motorpool_admin_correct_vrf(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  actor text := btrim(coalesce(p->>'actor', ''));
  action text := lower(btrim(coalesce(p->>'action', '')));
  reason text := btrim(coalesce(p->>'reason', ''));
  evidence text := btrim(coalesce(p->>'evidence', ''));
  vrf text := regexp_replace(coalesce(p->>'vrf', ''), '\D', '', 'g');
  at_ts timestamptz := coalesce(nullif(p->>'at', '')::timestamptz, timezone('utc', now()));
  ledger public.motorpool_records%rowtype;
  reserve public.motorpool_records%rowtype;
  old_ledger jsonb;
  new_ledger jsonb;
  old_reserve jsonb;
  new_reserve jsonb;
  rows jsonb;
  new_rows jsonb := '[]'::jsonb;
  line jsonb;
  liters numeric;
  amount numeric;
  price numeric;
  audit_id text;
  kept_ws text;
begin
  if actor not in ('Jeffrey James M. Corro', 'Carmel') then
    raise exception 'admin_correct_forbidden: only Jeffrey James M. Corro or Carmel may correct a VRF'
      using errcode = '42501';
  end if;
  if lower(actor) = 'api' then
    raise exception 'admin_correct_forbidden: a bare api approver is rejected'
      using errcode = '42501';
  end if;
  if action not in ('liquidate', 'correct', 'cancel') then
    raise exception 'admin_correct_bad_action';
  end if;
  if length(reason) < 3 then
    raise exception 'admin_correct_reason_required';
  end if;
  if vrf = '' then
    raise exception 'admin_correct_vrf_required';
  end if;
  if action = 'liquidate' and length(evidence) < 2 then
    raise exception 'admin_correct_evidence_required';
  end if;

  select * into ledger from public.motorpool_records where id = 'ledger:' || vrf;
  if not found then
    raise exception 'admin_correct_missing_ledger: VRF % is not on the ledger', vrf;
  end if;
  old_ledger := ledger.data;
  if ledger.reserve_no is not null and ledger.reserve_no <> '' then
    select * into reserve from public.motorpool_records where id = 'reserve:' || ledger.reserve_no;
    if found then
      old_reserve := reserve.data;
    end if;
  end if;

  rows := coalesce(old_ledger->'rows', '[]'::jsonb);
  kept_ws := coalesce(old_reserve->>'wsNo', rows->0->>'wsNo');

  if action = 'correct' then
    liters := nullif(p->>'liters', '')::numeric;
    amount := nullif(p->>'amount', '')::numeric;
    if liters is null and amount is null then
      raise exception 'admin_correct_value_required';
    end if;
    -- One amount cannot be written on every line: a two-line VRF would be counted twice.
    if jsonb_array_length(rows) <> 1 then
      raise exception 'admin_correct_many_lines: VRF % has % lines. Nothing was changed', vrf, jsonb_array_length(rows);
    end if;
    for line in select value from jsonb_array_elements(rows)
    loop
      if liters is not null then
        line := jsonb_set(line, '{liters}', to_jsonb(liters), true);
        line := jsonb_set(line, '{qty}', to_jsonb(liters), true);
      end if;
      if amount is not null then
        line := jsonb_set(line, '{total}', to_jsonb(amount), true);
        if liters is not null and liters > 0 then
          price := round(amount / liters, 4);
          line := jsonb_set(line, '{price}', to_jsonb(price), true);
        end if;
      elsif liters is not null and coalesce(nullif(line->>'price', '')::numeric, 0) > 0 then
        line := jsonb_set(line, '{total}', to_jsonb(round(liters * (line->>'price')::numeric, 2)), true);
      end if;
      new_rows := new_rows || jsonb_build_array(line);
    end loop;
    new_ledger := jsonb_set(old_ledger, '{rows}', new_rows, true);
    perform set_config('motorpool.allow_liquidate_without_proof', 'on', true);
    update public.motorpool_records
      set data = new_ledger
      where id = ledger.id;
    if old_reserve is not null then
      new_reserve := old_reserve;
      if liters is not null then
        new_reserve := jsonb_set(new_reserve, '{litres}', to_jsonb(liters), true);
      end if;
      if amount is not null then
        new_reserve := jsonb_set(new_reserve, '{budget}', to_jsonb(amount), true);
      end if;
      update public.motorpool_records set data = new_reserve where id = reserve.id;
    end if;
  elsif action = 'liquidate' then
    for line in select value from jsonb_array_elements(rows)
    loop
      line := jsonb_set(line, '{vstatus}', '"Closed"', true);
      line := jsonb_set(line, '{liq}', coalesce(line->'liq', '{}'::jsonb) || jsonb_build_object(
        'at', at_ts,
        'by', actor,
        'proof', jsonb_build_object(
          'actual', coalesce(nullif(line->>'total', '')::numeric, 0),
          'date', (at_ts at time zone 'Asia/Manila')::date,
          'by', actor,
          'note', evidence
        )
      ), true);
      new_rows := new_rows || jsonb_build_array(line);
    end loop;
    new_ledger := jsonb_set(old_ledger, '{rows}', new_rows, true);
    perform set_config('motorpool.allow_liquidate_without_proof', 'on', true);
    update public.motorpool_records set data = new_ledger where id = ledger.id;
    if old_reserve is not null then
      new_reserve := old_reserve
        || jsonb_build_object(
          'status', 'Closed',
          'liquidatedAt', at_ts,
          'liquidatedBy', actor,
          'liquidationNote', evidence
        );
      update public.motorpool_records set data = new_reserve where id = reserve.id;
    end if;
  else
    for line in select value from jsonb_array_elements(rows)
    loop
      line := jsonb_set(line, '{vstatus}', '"Cancelled"', true);
      if kept_ws is not null and kept_ws <> '' then
        line := jsonb_set(line, '{wsNo}', to_jsonb(kept_ws), true);
      end if;
      new_rows := new_rows || jsonb_build_array(line);
    end loop;
    new_ledger := jsonb_set(old_ledger, '{rows}', new_rows, true);
    perform set_config('motorpool.allow_cancel_without_approval', 'on', true);
    update public.motorpool_records set data = new_ledger where id = ledger.id;
    if old_reserve is not null then
      new_reserve := old_reserve
        || jsonb_build_object(
          'status', 'Cancelled',
          'cancelOutcome', 'cancelled',
          'cancelledAt', at_ts,
          'cancelledBy', actor,
          'cancelReason', reason
        );
      if kept_ws is not null and kept_ws <> '' then
        new_reserve := jsonb_set(new_reserve, '{wsNo}', to_jsonb(kept_ws), true);
      end if;
      update public.motorpool_records set data = new_reserve where id = reserve.id;
    end if;
    if kept_ws is not null and kept_ws <> '' then
      update public.motorpool_fuel_stock
        set status = 'void'
        where ws_no = kept_ws;
    end if;
  end if;

  audit_id := 'audit:' || vrf || ':' || replace(at_ts::text, ' ', 'T') || ':' || action;
  insert into public.motorpool_vrf_audit (
    id, vrf_no, action, actor, acted_at, reason, evidence_ref, old_value, new_value, data
  ) values (
    audit_id, vrf, action, actor, at_ts, reason, nullif(evidence, ''),
    jsonb_build_object('ledger', old_ledger, 'reserve', old_reserve),
    jsonb_build_object(
      'ledger', (select data from public.motorpool_records where id = ledger.id),
      'reserve', case when reserve.id is null then null else (select data from public.motorpool_records where id = reserve.id) end
    ),
    jsonb_build_object('wsNo', kept_ws)
  );

  return jsonb_build_object(
    'ok', true,
    'vrf', vrf,
    'action', action,
    'actor', actor,
    'auditId', audit_id,
    'wsNo', kept_ws
  );
end;
$$;

alter table public.motorpool_fuel_stock enable row level security;
alter table public.motorpool_fuel_stock force row level security;
alter table public.motorpool_fuel_fills enable row level security;
alter table public.motorpool_fuel_fills force row level security;
alter table public.motorpool_vrf_audit enable row level security;
alter table public.motorpool_vrf_audit force row level security;

revoke all on table public.motorpool_fuel_stock from public;
revoke all on table public.motorpool_fuel_fills from public;
revoke all on table public.motorpool_vrf_audit from public;
revoke all on function public.motorpool_fuel_ledger_upsert(jsonb) from public;
revoke all on function public.motorpool_fuel_fill_upsert(jsonb) from public;
revoke all on function public.motorpool_admin_correct_vrf(jsonb) from public;
revoke all on function public.motorpool_fuel_touch_updated_at() from public;
revoke all on function public.motorpool_fuel_stock_keep_void() from public;

do $grants$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on table public.motorpool_fuel_stock from anon';
    execute 'revoke all on table public.motorpool_fuel_fills from anon';
    execute 'revoke all on table public.motorpool_vrf_audit from anon';
    execute 'revoke all on function public.motorpool_fuel_ledger_upsert(jsonb) from anon';
    execute 'revoke all on function public.motorpool_fuel_fill_upsert(jsonb) from anon';
    execute 'revoke all on function public.motorpool_admin_correct_vrf(jsonb) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on table public.motorpool_fuel_stock from authenticated';
    execute 'revoke all on table public.motorpool_fuel_fills from authenticated';
    execute 'revoke all on table public.motorpool_vrf_audit from authenticated';
    execute 'revoke all on function public.motorpool_fuel_ledger_upsert(jsonb) from authenticated';
    execute 'revoke all on function public.motorpool_fuel_fill_upsert(jsonb) from authenticated';
    execute 'revoke all on function public.motorpool_admin_correct_vrf(jsonb) from authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant select, insert, update on table public.motorpool_fuel_stock to service_role';
    execute 'grant select, insert, update on table public.motorpool_fuel_fills to service_role';
    execute 'grant select, insert on table public.motorpool_vrf_audit to service_role';
    execute 'grant execute on function public.motorpool_fuel_ledger_upsert(jsonb) to service_role';
    execute 'grant execute on function public.motorpool_fuel_fill_upsert(jsonb) to service_role';
    execute 'grant execute on function public.motorpool_admin_correct_vrf(jsonb) to service_role';
  end if;
end
$grants$;
