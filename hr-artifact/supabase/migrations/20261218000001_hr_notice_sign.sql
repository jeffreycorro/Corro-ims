-- CorConDev HR — reusable notice and written-warning e-sign links.
-- Run this in the Supabase SQL editor for the HR project. A deploy does not
-- run it. It only adds one new table; nothing existing is changed.
--
-- One row per notice. token_hash is the SHA-256 hex of the raw link token.
-- token_cipher is the same token sealed with AES-256-GCM so a signed-in HR
-- user can open the office-iPad QR again. The raw token is never stored in
-- the clear, and it only travels in the page's #fragment.
--
-- No anon or authenticated access: only the notice-sign Netlify function
-- reads and writes this table, with the service role. Real notices are
-- inserted at runtime, never seeded from git.

create table if not exists public.hr_notice_signs (
  id text primary key,
  token_hash text not null,
  token_cipher text not null,
  title text not null,
  notice_date text,
  to_line text,
  from_line text,
  subject text,
  reference_line text,
  issuer_name text,
  issuer_title text,
  sections jsonb not null default '[]'::jsonb,
  prompts jsonb not null default '[]'::jsonb,
  responses jsonb not null default '{}'::jsonb,
  signers jsonb not null default '[]'::jsonb,
  status text not null default 'open',
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hr_notice_signs_token_hash_key unique (token_hash),
  constraint hr_notice_signs_status check (status in ('open', 'partially_signed', 'completed'))
);

create index if not exists hr_notice_signs_status_created_idx
  on public.hr_notice_signs (status, created_at desc);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'hr_notice_signs_token_hash_key'
      and conrelid = 'public.hr_notice_signs'::regclass
  ) then
    alter table public.hr_notice_signs
      add constraint hr_notice_signs_token_hash_key unique (token_hash);
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'hr_notice_signs_status'
      and conrelid = 'public.hr_notice_signs'::regclass
  ) then
    alter table public.hr_notice_signs
      add constraint hr_notice_signs_status
      check (status in ('open', 'partially_signed', 'completed'));
  end if;
end $$;

create or replace function public.hr_notice_signs_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists hr_notice_signs_set_updated_at on public.hr_notice_signs;
create trigger hr_notice_signs_set_updated_at
before update on public.hr_notice_signs
for each row
execute function public.hr_notice_signs_set_updated_at();

alter table public.hr_notice_signs enable row level security;
alter table public.hr_notice_signs force row level security;

revoke all on table public.hr_notice_signs from public, anon, authenticated;
revoke all on function public.hr_notice_signs_set_updated_at() from public, anon, authenticated;

-- No policies. anon and authenticated have no grant and no policy, so the
-- Data API cannot read or write this table. The Netlify function uses the
-- service role, which is the only path in.
