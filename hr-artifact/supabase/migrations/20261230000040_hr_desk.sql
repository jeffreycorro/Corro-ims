-- CorConDev HR — message desk: requests, concerns, ideas and complaints from
-- staff to management, with a name or anonymous (2026-12-30).
-- Run this in the Supabase SQL editor for the HR project
-- (kfflyzprxcidmsdjhuej). A deploy does not run it. It only adds one new table.
--
-- An anonymous row must not lead back to a person:
--   * the desk_anonymous check refuses a name or ID number on it;
--   * there is no created_at, IP or device column. show_at and the "at" of an
--     anonymous message are the next 8 AM, 12 NN or 5 PM, never the time sent;
--   * code_hash is the SHA-256 of the private code. The code is not stored.
-- Do not add a created_at, an audit trigger or a sequence to this table.
--
-- No anon or authenticated access: only the desk Netlify function reads and
-- writes this, with the service role.

create table if not exists public.hr_desk (
  id text primary key,
  code_hash text not null unique,
  kind text not null,
  topic text not null default '', -- not used
  about_hr boolean not null, -- not used: Jeffrey reads all
  named boolean not null,
  emp_no text not null default '',
  emp_name text not null default '',
  emp_match boolean,
  signed_in boolean not null default false,
  messages jsonb not null default '[]'::jsonb,
  show_at timestamptz not null,
  seen_at timestamptz,
  closed_at timestamptz,
  rev integer not null default 1,
  constraint hr_desk_kind check (kind in ('request', 'concern', 'idea', 'complaint')),
  constraint hr_desk_anonymous check (named or (emp_no = '' and emp_name = '' and emp_match is null and not signed_in))
);

create index if not exists hr_desk_show_idx on public.hr_desk (show_at desc);

alter table public.hr_desk enable row level security;
alter table public.hr_desk force row level security;
revoke all on table public.hr_desk from public, anon, authenticated;
