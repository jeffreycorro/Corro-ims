-- CorConDev HR — who is working, the Daily Manpower edit log, selfie backup ledger.
-- Run this in the Supabase SQL editor for the HR project
-- (kfflyzprxcidmsdjhuej, the same project as SUPABASE_URL on corcondev-hr).
-- A deploy does not run it. Apply it before the deploy that ships build
-- 2026-12-15c. Until it is applied, the shared login cannot confirm a person
-- (Accept / Reject stays refused) and new Daily Manpower edits stay on the
-- old in-document log. Personal logins keep working.
--
-- Additive only: new tables, new columns, no drops, no data rewrites.
-- Nothing here deletes a punch, a selfie, or an edit.

create extension if not exists pgcrypto;

-- Personal PIN for someone who works on the shared HR login.
-- The hash is scrypt (salt + parameters). The PIN itself is never stored.
create table if not exists public.hr_operator_pins (
  emp_id text primary key,
  name text not null default '',
  pin_hash text not null,
  set_at timestamptz not null default now()
);

alter table public.hr_operator_pins enable row level security;
revoke all on table public.hr_operator_pins from anon, authenticated;

-- One row per field an edit changed. Insert only. No cap.
create table if not exists public.hr_daily_edit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  work_date date not null,
  login_email text not null default '',
  operator_emp_id text not null default '',
  operator_name text not null default '',
  emp_id text not null default '',
  field text not null default '',
  from_value text not null default '',
  to_value text not null default '',
  reason text not null default '',
  source text not null default 'manual',
  constraint hr_daily_edit_log_source check (
    source in ('manual', 'time-clock accept', 'site report', 'bot')
  )
);

create index if not exists hr_daily_edit_log_day_idx
  on public.hr_daily_edit_log (work_date, id desc);

alter table public.hr_daily_edit_log enable row level security;
revoke all on table public.hr_daily_edit_log from anon, authenticated;
revoke update, delete on table public.hr_daily_edit_log from anon, authenticated;

create or replace function public.hr_daily_edit_log_append_only()
returns trigger
language plpgsql
as $$
begin
  raise exception 'hr_daily_edit_log is append-only';
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_trigger where tgname = 'hr_daily_edit_log_no_update'
  ) then
    create trigger hr_daily_edit_log_no_update
      before update on public.hr_daily_edit_log
      for each row execute function public.hr_daily_edit_log_append_only();
  end if;
  if not exists (
    select 1 from pg_trigger where tgname = 'hr_daily_edit_log_no_delete'
  ) then
    create trigger hr_daily_edit_log_no_delete
      before delete on public.hr_daily_edit_log
      for each row execute function public.hr_daily_edit_log_append_only();
  end if;
end $$;

-- Paths already copied to Netlify Blobs. Insert only; nothing deletes a path.
create table if not exists public.hr_selfie_backups (
  photo_path text primary key,
  backed_up_at timestamptz not null default now(),
  bytes integer not null default 0
);

alter table public.hr_selfie_backups enable row level security;
revoke all on table public.hr_selfie_backups from anon, authenticated;

create or replace function public.hr_selfie_backups_keep()
returns trigger
language plpgsql
as $$
begin
  raise exception 'hr_selfie_backups does not delete or rewrite a path';
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_trigger where tgname = 'hr_selfie_backups_no_update'
  ) then
    create trigger hr_selfie_backups_no_update
      before update on public.hr_selfie_backups
      for each row execute function public.hr_selfie_backups_keep();
  end if;
  if not exists (
    select 1 from pg_trigger where tgname = 'hr_selfie_backups_no_delete'
  ) then
    create trigger hr_selfie_backups_no_delete
      before delete on public.hr_selfie_backups
      for each row execute function public.hr_selfie_backups_keep();
  end if;
end $$;

-- One row per backup run, so the screen can show the last time it ran.
create table if not exists public.hr_selfie_backup_runs (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  copied integer not null default 0,
  skipped integer not null default 0,
  total integer not null default 0,
  backed_up integer not null default 0,
  note text not null default ''
);

alter table public.hr_selfie_backup_runs enable row level security;
revoke all on table public.hr_selfie_backup_runs from anon, authenticated;

alter table public.hr_time_punches
  add column if not exists login_email text not null default '',
  add column if not exists operator_emp_id text not null default '',
  add column if not exists operator_name text not null default '';

alter table public.hr_site_reports
  add column if not exists login_email text not null default '',
  add column if not exists operator_emp_id text not null default '',
  add column if not exists operator_name text not null default '';

notify pgrst, 'reload schema';
