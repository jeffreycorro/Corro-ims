-- CorConDev HR — requests staff file on the staff site: leave, cash advance
-- and other requests to HR.
-- Run this in the Supabase SQL editor for the HR project
-- (kfflyzprxcidmsdjhuej). A deploy does not run it. It only adds one new,
-- empty table; nothing existing is changed.
--
-- A row is what the person sent, with their signature. HR turns it into the
-- normal leave or cash advance record, whose id is record_id. That record is
-- the register; this table only shows the person where the request is.
--
-- No anon or authenticated access: only the staff Netlify function reads and
-- writes this, with the service role.

create table if not exists public.hr_staff_requests (
  id text primary key,
  emp_id text not null,
  person_name text not null default '',
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  signature text not null default '',
  status text not null default 'Sent',
  note text not null default '',
  record_id text not null default '',
  record_no text not null default '',
  taken_by text not null default '',
  taken_at timestamptz,
  handled_by text not null default '',
  handled_at timestamptz,
  rev integer not null default 1,
  created_at timestamptz not null default now(),
  ip text not null default '',
  user_agent text not null default '',
  constraint hr_staff_requests_kind check (kind in ('leave', 'ca', 'other')),
  constraint hr_staff_requests_status check (status in ('Sent', 'Taken', 'Filed', 'Returned', 'Done', 'Cancelled'))
);

create index if not exists hr_staff_requests_emp_idx on public.hr_staff_requests (emp_id, created_at desc);
create index if not exists hr_staff_requests_new_idx on public.hr_staff_requests (created_at desc);

alter table public.hr_staff_requests enable row level security;
alter table public.hr_staff_requests force row level security;
revoke all on table public.hr_staff_requests from public, anon, authenticated;
