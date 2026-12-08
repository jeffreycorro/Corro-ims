-- CorConDev HR — phone time in / time out (build 2026-12-08e).
-- Run this in the Supabase SQL editor for the HR project
-- (kfflyzprxcidmsdjhuej, the same project as SUPABASE_URL on corcondev-hr).
-- A deploy does not run it. It adds one table and one private Storage
-- bucket; nothing existing (employees, daily, payroll, attendance) changes.
--
-- One row per punch from corcondev-hr.netlify.app/clock. punched_at is the
-- server's clock when the punch arrived, never the phone's; work_date is
-- that time's date in Manila. taken_at (camera time, corrected to the
-- server) and phone_time (the phone's own clock) are kept as evidence only.
-- near_site is the closest project HR pinned in Settings → Projects, with
-- its distance and radius at the time of the punch.
--
-- A punch is status New until HR decides. Only HR's Accept in the portal
-- writes a time into Daily Manpower, and only into an empty cell; applied
-- records what it wrote.
--
-- Photos are kept: nothing deletes a punch or its picture automatically
-- (Jeffrey, 8 Dec 2026: "keep photos in database").
--
-- No anon or authenticated access: only the time-clock Netlify function
-- reads and writes, with the service role. The photos sit in the private
-- bucket hr-time-punches and are shown to HR through short-lived signed
-- links.

create table if not exists public.hr_time_punches (
  id text primary key,
  emp_id text not null,
  emp_no text not null default '',
  emp_name text not null default '',
  emp_project text not null default '',
  no_check boolean not null default false,
  kind text not null,
  punched_at timestamptz not null default now(),
  work_date date not null,
  taken_at timestamptz,
  phone_time timestamptz,
  lat double precision,
  lng double precision,
  accuracy_m double precision,
  gps_error text not null default '',
  near_site text not null default '',
  near_site_m double precision,
  near_site_radius_m double precision,
  photo_path text not null default '',
  photo_bytes integer not null default 0,
  ip text not null default '',
  user_agent text not null default '',
  status text not null default 'New',
  decided_at timestamptz,
  decided_by text not null default '',
  decision_note text not null default '',
  applied jsonb not null default '{}'::jsonb,
  constraint hr_time_punches_kind check (kind in ('in', 'out')),
  constraint hr_time_punches_status check (status in ('New', 'Accepted', 'Rejected'))
);

create index if not exists hr_time_punches_day_idx on public.hr_time_punches (work_date, emp_id, punched_at);
create index if not exists hr_time_punches_status_idx on public.hr_time_punches (status, work_date);

alter table public.hr_time_punches enable row level security;
revoke all on table public.hr_time_punches from anon, authenticated;

-- Private bucket for the selfies (about 100 KB each, JPEG only).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hr-time-punches', 'hr-time-punches', false, 1048576, array['image/jpeg'])
on conflict (id) do nothing;
