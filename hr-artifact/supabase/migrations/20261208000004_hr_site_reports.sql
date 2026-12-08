-- CorConDev HR — morning and afternoon site reports (build 2026-12-08k).
-- Run this in the Supabase SQL editor for the HR project
-- (kfflyzprxcidmsdjhuej, "Corcondev Portal" in the dashboard). A deploy does
-- not run it. It adds one table and one private Storage bucket; nothing
-- existing (employees, daily, payroll, attendance, time punches) changes.
--
-- Jeffrey, 8 Dec 2026: one person per site (the CORCONDEV Office included)
-- files a morning and an afternoon report from corcondev-hr.netlify.app/report
-- with the manpower list (who is at the site) and the work done with photos;
-- HR reviews them, Accept fills Daily Manpower, and HR prints a daily site
-- report.
--
-- One row per report. people holds [{empId, name, present}] as the filer
-- ticked it. counted_at is the time the report counts at: the server's
-- arrival time, or for a report sent late from a phone with no signal the
-- time it was made (the time clock's rule); work_date is that time's date in
-- Manila. A report is status New until HR decides; applied records what
-- Accept wrote into Daily Manpower.
--
-- Photos are kept: nothing deletes a report or its photos automatically.
-- No anon or authenticated access: only the site-report Netlify function
-- reads and writes, with the service role. HR sees the photos through
-- short-lived signed links.

create table if not exists public.hr_site_reports (
  id text primary key,
  work_date date not null,
  part text not null,
  site text not null,
  filer_emp_id text not null,
  filer_name text not null default '',
  people jsonb not null default '[]'::jsonb,
  present_count integer not null default 0,
  absent_count integer not null default 0,
  work_done text not null default '',
  photo_paths text[] not null default '{}',
  lat double precision,
  lng double precision,
  accuracy_m double precision,
  site_m double precision,
  site_radius_m double precision,
  submitted_at timestamptz not null default now(),
  counted_at timestamptz not null default now(),
  offline boolean not null default false,
  clock_check text not null default '',
  sent_phone_time timestamptz,
  ip text not null default '',
  user_agent text not null default '',
  status text not null default 'New',
  decided_at timestamptz,
  decided_by text not null default '',
  decision_note text not null default '',
  applied jsonb not null default '{}'::jsonb,
  constraint hr_site_reports_part check (part in ('am', 'pm')),
  constraint hr_site_reports_status check (status in ('New', 'Accepted', 'Rejected'))
);

create index if not exists hr_site_reports_day_idx on public.hr_site_reports (work_date, site, part);
create index if not exists hr_site_reports_status_idx on public.hr_site_reports (status, work_date);

alter table public.hr_site_reports enable row level security;
revoke all on table public.hr_site_reports from anon, authenticated;

-- Private bucket for the photos (about 150 KB each, JPEG only, up to 8 a report).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hr-site-reports', 'hr-site-reports', false, 1048576, array['image/jpeg'])
on conflict (id) do nothing;

notify pgrst, 'reload schema';
