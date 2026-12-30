-- CorConDev HR — the staff door of the second HR site: handbook, training,
-- exams for current staff, and the time in/out QR codes.
-- Run this in the Supabase SQL editor for the HR project
-- (kfflyzprxcidmsdjhuej). A deploy does not run it. It only adds two new,
-- empty tables; nothing existing is changed.
--
-- hr_staff_access: one row per employee who was given a sign-in code.
--   setup_hash is the SHA-256 of the one-time code on the printed card, pin_hash
--   the person's own PIN as scrypt. Neither can be read back.
-- hr_staff_records: one row per handbook or training read and signed, and per
--   exam taken. payload holds what was shown, with the answer key of an exam,
--   which the staff function never sends out.
--
-- No anon or authenticated access: only the staff Netlify function reads and
-- writes these, with the service role.

create table if not exists public.hr_staff_access (
  emp_id text primary key,
  setup_hash text unique,
  setup_expires_at timestamptz,
  pin_hash text,
  pin_version integer not null default 0,
  fails integer not null default 0,
  locked_until timestamptz,
  can_qr boolean not null default false,
  last_in_at timestamptz,
  rev integer not null default 1,
  updated_at timestamptz not null default now(),
  updated_by text not null default ''
);

create table if not exists public.hr_staff_records (
  id text primary key,
  emp_id text not null,
  person_name text not null default '',
  kind text not null,
  ref_id text not null,
  round text not null default '',
  title text not null default '',
  payload jsonb not null default '{}'::jsonb,
  progress jsonb not null default '{}'::jsonb,
  result jsonb not null default '{}'::jsonb,
  status text not null default 'Started',
  retake boolean not null default false,
  rev integer not null default 1,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  deadline_at timestamptz,
  done_at timestamptz,
  filed_at timestamptz,
  ip text not null default '',
  user_agent text not null default '',
  constraint hr_staff_records_kind check (kind in ('read', 'exam')),
  constraint hr_staff_records_status check (status in ('Started', 'Done'))
);

-- One live record per person, item and round. A retake sets the old one aside.
create unique index if not exists hr_staff_records_once on public.hr_staff_records (emp_id, kind, ref_id, round) where not retake;
create index if not exists hr_staff_records_new_idx on public.hr_staff_records (created_at desc);

alter table public.hr_staff_access enable row level security;
alter table public.hr_staff_access force row level security;
revoke all on table public.hr_staff_access from public, anon, authenticated;
alter table public.hr_staff_records enable row level security;
alter table public.hr_staff_records force row level security;
revoke all on table public.hr_staff_records from public, anon, authenticated;
