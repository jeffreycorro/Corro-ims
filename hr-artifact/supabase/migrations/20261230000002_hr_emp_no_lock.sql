-- CorConDev HR — ID numbers given and locked by the database, and "Add a person" from the portal (30 Dec 2026).
-- Jeffrey: "nex time lock the id number making. let hr add a person in 201 files here in portal, help them".
--
-- Run this in the Supabase SQL editor for the HR project (kfflyzprxcidmsdjhuej). A deploy does not run it. Safe to run twice.
-- No employee record is changed by running it.
--
-- THE LOCK. The HR app writes whole employee records, so the rule sits on the table, not on a screen:
--   * A record with a number keeps it. Whatever number a screen sends, the stored one stays.
--   * A record with no number gets the next one when it has a name and a working status. A typed number is not used.
--   * A number is never given twice, also after the record is deleted: hr_emp_numbers keeps every number ever used.
--   * Old records with no number stay as they are until HR gives them a working status. Jeffrey and Marian never get one.
--   * 9000 and up stay reserved for the officers, as in the HR app.
-- To correct a number, in this editor only:  begin; set local hr.emp_no_unlock = 'on'; update docs …; commit;

create table if not exists public.hr_emp_numbers (
  no        integer primary key,
  emp_id    text,
  name      text not null default '',
  how       text not null default 'given',   -- 'on file' | 'skipped' | 'given' | 'corrected'
  given_by  text not null default '',
  given_at  timestamptz not null default now()
);
create index if not exists hr_emp_numbers_emp_idx on public.hr_emp_numbers (emp_id);
create table if not exists public.hr_emp_no_exempt (emp_id text primary key, why text not null default '');
alter table public.hr_emp_numbers enable row level security;
alter table public.hr_emp_no_exempt enable row level security;
revoke all on public.hr_emp_numbers, public.hr_emp_no_exempt from public, anon, authenticated;

insert into public.hr_emp_no_exempt (emp_id, why) values
  ('cfx-corrojeff', 'Jeffrey, 30 Dec 2026: "me and marian no ID number is ok"'),
  ('cfx-corromari', 'Jeffrey, 30 Dec 2026: "me and marian no ID number is ok"')
on conflict do nothing;

-- every number on a record today (1379 is on two separated records: the one with a date hired holds it)
insert into public.hr_emp_numbers (no, emp_id, name, how)
select distinct on (n) n, id, nm, 'on file' from (
  select (data->>'empNo')::int n, id, coalesce(data->>'name', '') nm, coalesce(data->>'status', '') st, coalesce(data->>'dateHired', '') dh
    from public.docs where collection = 'employees' and data->>'empNo' ~ '^\d{1,8}$') t
order by n, (st = 'Separated'), (dh = ''), id
on conflict do nothing;
-- numbers that were skipped, or are only on a filed paper or a deleted record: never to be given to someone new
insert into public.hr_emp_numbers (no, how)
select n, 'skipped' from (
  select generate_series(1241, (select max(no) from public.hr_emp_numbers where no < 9000)) n
  union select (data->>'empNo')::int from public.docs where collection = 'filed' and data->>'empNo' ~ '^\d{1,8}$'
  union select (v->>'empNo')::int from public.docs, jsonb_each(coalesce(data->'byId', '{}'::jsonb)) x(k, v)
         where collection = 'meta' and id = 'employeeTombstones' and v->>'empNo' ~ '^\d{1,8}$') t
where n is not null
on conflict do nothing;

create or replace function public.hr_name_key(t text) returns text language sql immutable set search_path = public as $$
  select regexp_replace(translate(lower(coalesce(t, '')), 'ñáéíóúü', 'naeiouu'), '[^a-z]', '', 'g')
$$;

create or replace function public.hr_next_emp_no(p_emp_id text, p_name text, p_by text)
returns text language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform pg_advisory_xact_lock(hashtext('hr_emp_no'));
  select coalesce(max(no), 1240) + 1 into n from hr_emp_numbers where no < 9000;
  insert into hr_emp_numbers (no, emp_id, name, how, given_by) values (n, p_emp_id, coalesce(p_name, ''), 'given', coalesce(p_by, ''));
  return n::text;
end $$;

create or replace function public.hr_emp_no_lock()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  want text; have text := ''; holder hr_emp_numbers%rowtype; nm text;
begin
  if new.collection <> 'employees' or jsonb_typeof(new.data) <> 'object' or pg_trigger_depth() > 1 then return new; end if;
  want := trim(coalesce(new.data->>'empNo', ''));
  nm := trim(coalesce(new.data->>'name', ''));

  -- a correction made in the SQL editor. The apps sign in as authenticator, so they cannot use it.
  if coalesce(current_setting('hr.emp_no_unlock', true), '') = 'on' and session_user <> 'authenticator' then
    if want ~ '^\d{1,8}$' then
      if exists (select 1 from docs where collection = 'employees' and id <> new.id and data->>'empNo' = want) then
        raise exception 'ID number % is already on another employee', want;
      end if;
      insert into hr_emp_numbers (no, emp_id, name, how, given_by) values (want::int, new.id, nm, 'corrected', session_user)
      on conflict (no) do update set emp_id = excluded.emp_id, name = excluded.name, how = 'corrected', given_by = excluded.given_by, given_at = now()
        where hr_emp_numbers.emp_id is distinct from excluded.emp_id;
    end if;
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- the apps save with an upsert: for a record that is already there the update below decides
    if exists (select 1 from docs where collection = 'employees' and id = new.id) then return new; end if;
    -- a record deleted and put back keeps its number
    select no::text into have from hr_emp_numbers where emp_id = new.id order by given_at desc, no desc limit 1;
    have := coalesce(have, '');
    -- never beside somebody else who has it now (the second record on 1379)
    if have <> '' and exists (select 1 from docs where collection = 'employees' and id <> new.id and data->>'empNo' = have) then have := ''; end if;
  else
    have := trim(coalesce(old.data->>'empNo', ''));
  end if;

  if have = '' and not exists (select 1 from hr_emp_no_exempt where emp_id = new.id) then
    if want ~ '^\d{1,8}$' then
      -- the HR app folds two records of one person into one: the number moves with the person
      select * into holder from hr_emp_numbers where no = want::int for update;
      if found and holder.emp_id is not null and holder.emp_id <> new.id and hr_name_key(nm) <> '' and hr_name_key(holder.name) = hr_name_key(nm) then
        update hr_emp_numbers set emp_id = new.id where no = holder.no;
        update docs set data = jsonb_set(data, '{empNo}', '""') where collection = 'employees' and id = holder.emp_id;
        have := want;
      end if;
    end if;
    if have = '' and nm <> '' and coalesce(new.data->>'status', '') <> '' and new.data->>'status' !~* 'separat' then
      have := hr_next_emp_no(new.id, nm, coalesce(nullif(new.data->>'addedBy', ''), 'HR app'));
    end if;
  end if;
  new.data := jsonb_set(new.data, '{empNo}', to_jsonb(have));
  return new;
end $$;

drop trigger if exists docs_emp_no_lock on public.docs;
create trigger docs_emp_no_lock before insert or update on public.docs
for each row when (new.collection = 'employees') execute function public.hr_emp_no_lock();

-- ------------------------------------------------------------------ the portal's "Add a person"
-- The portal calls these from its server with the 'disbursement-feed' secret it already has. No new secret.

create or replace function public.hr_portal_ok(p_secret text) returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from hr_bot_secrets where id = 'disbursement-feed'
                    and secret_sha256 = encode(extensions.digest(coalesce(p_secret, ''), 'sha256'), 'hex')) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
end $$;

-- what the form's lists offer
create or replace function public.hr_add_options(p_secret text) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform hr_portal_ok(p_secret);
  return jsonb_build_object(
    'projects', coalesce((select jsonb_agg(n order by n) from (select distinct data->>'name' n from docs where collection = 'projects' and coalesce(data->>'status', '') <> 'Closed' and coalesce(data->>'name', '') <> '') t), '[]'),
    'positions', coalesce((select jsonb_agg(n order by n) from (select distinct trim(data->>'position') n from docs where collection = 'employees' and coalesce(trim(data->>'position'), '') <> '') t), '[]'));
end $$;

-- Is this person already on file? Returns only the ID number, name, position, status and what matched, never the details that matched.
create or replace function public.hr_employee_matches(p jsonb) returns jsonb language sql stable security definer set search_path = public as $$
  with q as (
    select hr_name_key(p->>'last') last, hr_name_key(split_part(trim(coalesce(p->>'first', '')), ' ', 1)) first, nullif(p->>'birthdate', '') bd,
           right(regexp_replace(coalesce(p->>'mobile', ''), '\D', '', 'g'), 10) mob
  ), e as (
    select id, data d, hr_name_key(split_part(data->>'name', ',', 1)) last,
           hr_name_key(split_part(trim(split_part(data->>'name', ',', 2)), ' ', 1)) first,
           right(regexp_replace(coalesce(data->>'mobile', ''), '\D', '', 'g'), 10) mob
      from docs where collection = 'employees' and coalesce(data->>'separationReason', '') not like 'Duplicate of %'
  ), m as (
    select e.id, e.d, array_remove(array[
      case when q.last <> '' and e.last = q.last and q.first <> '' and (e.first = q.first or (length(q.first) >= 4 and left(e.first, 4) = left(q.first, 4))) then 'name' end,
      case when q.bd is not null and e.d->>'birthdate' = q.bd and (e.last = q.last or e.first = q.first) then 'date of birth' end,
      case when length(q.mob) = 10 and e.mob = q.mob then 'mobile number' end,
      (select string_agg(g.lbl, ', ') from (values ('sssNo', 'SSS number'), ('tinNo', 'TIN'), ('philhealthNo', 'PhilHealth number'), ('pagibigNo', 'Pag-IBIG number')) g(k, lbl)
        where length(regexp_replace(coalesce(p->>g.k, ''), '\D', '', 'g')) >= 9
          and left(regexp_replace(coalesce(p->>g.k, ''), '\D', '', 'g'), 12) = left(regexp_replace(coalesce(e.d->>g.k, ''), '\D', '', 'g'), 12))], null) why
    from e, q
  )
  select coalesce(jsonb_agg(jsonb_build_object('hrId', id, 'empNo', coalesce(d->>'empNo', ''), 'name', d->>'name', 'position', coalesce(d->>'position', ''),
      'status', coalesce(d->>'status', ''), 'separatedOn', coalesce(d->>'separatedOn', ''), 'rehireDate', coalesce(d->>'rehireDate', ''), 'why', to_jsonb(why))
    order by cardinality(why) desc, d->>'name'), '[]'::jsonb)
  from m where cardinality(why) > 0
$$;

create or replace function public.hr_employee_check(p_secret text, p jsonb) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform hr_portal_ok(p_secret);
  return hr_employee_matches(p);
end $$;

create or replace function public.hr_need_job(p jsonb) returns void language plpgsql immutable set search_path = public as $$
begin
  if coalesce(trim(p->>'position'), '') = '' then raise exception 'Position is needed.'; end if;
  if coalesce(p->>'dept', '') not in ('Admin','Technical','Finance','Procurement','Motorpool','Safety','Site') then raise exception 'Choose a department.'; end if;
  if coalesce(p->>'status', '') not in ('Probationary','Regular','Project-based','Project-Based (Rehired)','Fixed-term','Consultant') then raise exception 'Choose an employment status.'; end if;
  if coalesce(p->>'dateHired', '') !~ '^20\d\d-\d\d-\d\d$' then raise exception 'Date hired is needed.'; end if;
end $$;

-- p_key: one per opened form, so a second press or a retry after a lost connection finds the person already saved.
create or replace function public.hr_employee_add(p_secret text, p_key text, p jsonb, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  eid text; nm text; f text; d jsonb; hit jsonb; today text := to_char(now() at time zone 'Asia/Manila', 'YYYY-MM-DD');
begin
  perform hr_portal_ok(p_secret);
  if length(coalesce(p_key, '')) < 16 then raise exception 'The form has no key. Open it again.'; end if;
  eid := 'e_p' || left(encode(extensions.digest(p_key, 'sha256'), 'hex'), 14);
  perform pg_advisory_xact_lock(hashtext('hr_emp_no'));
  select data into d from docs where collection = 'employees' and id = eid;
  if found then return jsonb_build_object('hrId', eid, 'empNo', d->>'empNo', 'name', d->>'name', 'already', true); end if;

  if coalesce(trim(p->>'last'), '') = '' or coalesce(trim(p->>'first'), '') = '' then raise exception 'First and last name are needed.'; end if;
  perform hr_need_job(p);
  hit := hr_employee_matches(p);
  if jsonb_array_length(hit) > 0 and coalesce(p->>'notSame', '') <> 'yes' then
    return jsonb_build_object('matches', hit);
  end if;

  nm := trim(p->>'last') || ', ' || trim(p->>'first')
     || case when coalesce(trim(p->>'middle'), '') <> '' then ' ' || upper(left(trim(p->>'middle'), 1)) || '.' else '' end
     || case when coalesce(trim(p->>'suffix'), '') <> '' then ' ' || trim(p->>'suffix') else '' end;
  -- the same shape as newEmp() in the HR app; the papers that apply only to some people start as "not applicable"
  d := '{"empNo":"","supervisor":"","rehireDate":"","contractEnd":"","regularizedOn":"","dailyRate":0,"rateType":"Daily","allowance":0,"bankAcct":"","projectLocation":"","priorContractNo":"","separatedOn":"","separationReason":"","photoLink":"","folderLink":"","folderId":"","cfId":"","linkedDocs":[]}'::jsonb
    || jsonb_build_object('id', eid, 'name', nm, 'contractStart', p->>'dateHired', 'rosterConfirmed', today, 'addedBy', coalesce(p_by, ''), 'addedOn', today,
         'docs', (select jsonb_object_agg(k, '{"s":"na","link":"","links":[],"filed":"","expiry":""}'::jsonb) from unnest(array['license','vax','regeval','tor','certs']) k));
  foreach f in array array['nickname','birthdate','sex','civil','address','mobile','email','emergName','emergRel','emergNo','sssNo','tinNo','philhealthNo','pagibigNo','dept','position','project','status','dateHired','notes'] loop
    d := jsonb_set(d, array[f], to_jsonb(trim(coalesce(p->>f, ''))));
  end loop;
  insert into docs (collection, id, data) values ('employees', eid, d) returning data into d;
  if coalesce(d->>'empNo', '') = '' then raise exception 'No ID number was given, so nothing was saved.'; end if;
  return jsonb_build_object('hrId', eid, 'empNo', d->>'empNo', 'name', nm);
end $$;

-- Someone who left and comes back: the same record and the same number. The earlier last day stays on the record.
create or replace function public.hr_employee_return(p_secret text, p_hr_id text, p jsonb, p_by text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d jsonb;
begin
  perform hr_portal_ok(p_secret);
  select data into d from docs where collection = 'employees' and id = p_hr_id for update;
  if not found then raise exception 'That record is no longer in HR.'; end if;
  if coalesce(d->>'status', '') <> '' and d->>'status' !~* 'separat' then
    if d->>'rehireDate' = p->>'dateHired' then return jsonb_build_object('hrId', p_hr_id, 'empNo', d->>'empNo', 'name', d->>'name', 'already', true); end if;
    raise exception '% is already working here.', d->>'name';
  end if;
  perform hr_need_job(p);
  if coalesce(d->>'separatedOn', '') <> '' and p->>'dateHired' <= d->>'separatedOn' then
    raise exception 'The date must be after the last day on file, %.', d->>'separatedOn';
  end if;
  d := d || jsonb_build_object('status', p->>'status', 'rehireDate', p->>'dateHired', 'position', trim(p->>'position'), 'dept', p->>'dept', 'project', coalesce(p->>'project', ''),
    'rosterConfirmed', to_char(now() at time zone 'Asia/Manila', 'YYYY-MM-DD'), 'addedBy', coalesce(p_by, ''),
    'notes', trim(coalesce(d->>'notes', '') || ' Came back on ' || (p->>'dateHired') || ', entered in the portal by ' || coalesce(p_by, '') || '.'));
  update docs set data = d where collection = 'employees' and id = p_hr_id returning data into d;
  return jsonb_build_object('hrId', p_hr_id, 'empNo', d->>'empNo', 'name', d->>'name', 'back', true);
end $$;

-- The list for the portal's pickers (20261230000001), with one change: a person who came back counts as working again.
create or replace function public.hr_staff_list(p_secret text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform hr_portal_ok(p_secret);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'hrId', id, 'empNo', d->>'empNo', 'name', d->>'name', 'nickname', d->>'nickname', 'position', d->>'position', 'dept', d->>'dept', 'project', d->>'project',
             'status', case when back and coalesce(d->>'status', '') ~* '^separat' then 'Project-Based (Rehired)' else d->>'status' end,
             'dateHired', d->>'dateHired', 'separatedOn', case when back then '' else d->>'separatedOn' end) order by d->>'name', id)
      from (select id, data d, coalesce(data->>'rehireDate', '') <> '' and data->>'rehireDate' > coalesce(data->>'separatedOn', '')
                   and data->>'rehireDate' <= to_char(now() at time zone 'Asia/Manila', 'YYYY-MM-DD') back
              from docs where collection = 'employees') e
  ), '[]'::jsonb);
end $$;

revoke all on function public.hr_name_key(text), public.hr_next_emp_no(text, text, text), public.hr_emp_no_lock(), public.hr_portal_ok(text), public.hr_add_options(text),
  public.hr_employee_matches(jsonb), public.hr_employee_check(text, jsonb), public.hr_need_job(jsonb), public.hr_employee_add(text, text, jsonb, text),
  public.hr_employee_return(text, text, jsonb, text), public.hr_staff_list(text) from public, anon, authenticated;
grant execute on function public.hr_add_options(text), public.hr_employee_check(text, jsonb), public.hr_employee_add(text, text, jsonb, text),
  public.hr_employee_return(text, text, jsonb, text), public.hr_staff_list(text) to anon, authenticated;
notify pgrst, 'reload schema';
