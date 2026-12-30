-- CorConDev HR — paperless hiring: application form, exam, interview and
-- onboarding on one kind of link.
-- Run this in the Supabase SQL editor for the HR project
-- (kfflyzprxcidmsdjhuej). A deploy does not run it. It only adds one new
-- table; nothing existing (applicants, employees, exams) is changed.
--
-- One row per link. token_hash is the SHA-256 of the link token; token_cipher
-- is the token sealed with AES-256-GCM so a signed-in HR user can show the QR
-- again. payload is what the person is shown, plus the answer key of an exam,
-- which the hire function never sends out. progress is the draft and the
-- uploaded files, result the finished answers and the signature.
-- Uploaded files are in the existing private bucket hr-uploads, under hire/.
--
-- No anon or authenticated access: only the hire Netlify function reads and
-- writes this, with the service role.

create table if not exists public.hr_hire_links (
  id text primary key,
  token_hash text not null unique,
  token_cipher text not null,
  kind text not null,
  ref_id text not null default '',
  person_name text not null default '',
  title text not null default '',
  payload jsonb not null default '{}'::jsonb,
  progress jsonb not null default '{}'::jsonb,
  result jsonb not null default '{}'::jsonb,
  status text not null default 'Open',
  rev integer not null default 1,
  created_at timestamptz not null default now(),
  created_by text not null default '',
  expires_at timestamptz not null,
  opened_at timestamptz,
  started_at timestamptz,
  deadline_at timestamptz,
  done_at timestamptz,
  filed_at timestamptz,
  ip text not null default '',
  user_agent text not null default '',
  constraint hr_hire_links_kind check (kind in ('apply', 'exam', 'interview', 'onboard')),
  constraint hr_hire_links_status check (status in ('Open', 'Started', 'Done', 'Stopped'))
);

create index if not exists hr_hire_links_ref_idx on public.hr_hire_links (ref_id, created_at desc);
create index if not exists hr_hire_links_new_idx on public.hr_hire_links (created_at desc);

alter table public.hr_hire_links enable row level security;
alter table public.hr_hire_links force row level security;
revoke all on table public.hr_hire_links from public, anon, authenticated;
