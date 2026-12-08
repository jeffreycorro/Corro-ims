-- CorConDev HR — employee e-signature links for approved documents.
-- Run this in the Supabase SQL editor for the HR project
-- (kfflyzprxcidmsdjhuej, the same project as SUPABASE_URL on corcondev-hr).
-- A deploy does not run it. It only adds one new table; nothing existing
-- (employees, docreg, payroll, attendance) is changed.
--
-- One row per link HR sends. id is the SHA-256 of the link token, so the
-- token itself is never stored. snapshot is the approved form exactly as the
-- employee saw it, doc_sha256 its fingerprint. When the employee signs, the
-- row keeps the typed name, the drawn signature (PNG data URL), the server
-- time, the IP and the browser.
--
-- No anon or authenticated access: only the doc-sign Netlify function writes
-- and reads it, with the service role.

create table if not exists public.hr_doc_sign (
  id text primary key,
  reg_id text not null,
  series text not null default '',
  doc_no text not null default '',
  emp_id text not null default '',
  emp_name text not null default '',
  title text not null default '',
  needs_signature boolean not null default false,
  snapshot jsonb not null default '{}'::jsonb,
  doc_sha256 text not null default '',
  status text not null default 'Sent',
  created_at timestamptz not null default now(),
  created_by text not null default '',
  expires_at timestamptz not null,
  opened_at timestamptz,
  signed_at timestamptz,
  signed_name text not null default '',
  signature text not null default '',
  via text not null default '',
  ip text not null default '',
  user_agent text not null default '',
  constraint hr_doc_sign_status check (status in ('Sent', 'Signed', 'Replaced', 'Revoked'))
);

create index if not exists hr_doc_sign_reg_idx on public.hr_doc_sign (reg_id, created_at desc);

alter table public.hr_doc_sign enable row level security;
revoke all on table public.hr_doc_sign from anon, authenticated;
