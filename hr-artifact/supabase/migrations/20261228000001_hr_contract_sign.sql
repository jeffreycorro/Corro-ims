-- CorConDev HR — contracts signed in order: employee, president, witness.
-- Run this in the Supabase SQL editor for the HR project. A deploy does not
-- run it. It only adds one table and one private photo bucket; nothing
-- existing is changed.
--
-- One row per signing. signers holds the three people in order, each with the
-- SHA-256 of their own link token, the token sealed with AES-256-GCM, and
-- once signed the typed name, drawn signature, server time, IP and browser.
-- snapshot is the contract as shown and doc_sha256 its fingerprint; neither
-- changes after the row is made. photo points to the picture taken after the
-- employee signed: an attachment, never part of the contract's own pages.
--
-- No anon or authenticated access: only the contract-sign Netlify function
-- reads and writes these, with the service role.

create table if not exists public.hr_contract_signs (
  id text primary key,
  reg_id text not null,
  doc_no text not null default '',
  emp_id text not null default '',
  title text not null default '',
  snapshot jsonb not null default '{}'::jsonb,
  doc_sha256 text not null,
  signers jsonb not null,
  status text not null default 'Open',
  photo jsonb not null default '{}'::jsonb,
  rev integer not null default 1,
  created_at timestamptz not null default now(),
  created_by text not null default '',
  expires_at timestamptz not null,
  completed_at timestamptz,
  constraint hr_contract_signs_status check (status in ('Open', 'Signed', 'Stopped'))
);

-- One open or signed signing per contract. A stopped one stays on file.
create unique index if not exists hr_contract_signs_live_idx
  on public.hr_contract_signs (reg_id) where status <> 'Stopped';

alter table public.hr_contract_signs enable row level security;
alter table public.hr_contract_signs force row level security;
revoke all on table public.hr_contract_signs from public, anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hr-contract-photos', 'hr-contract-photos', false, 1048576, array['image/jpeg'])
on conflict (id) do nothing;
