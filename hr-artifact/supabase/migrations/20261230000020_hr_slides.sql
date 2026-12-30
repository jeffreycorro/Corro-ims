-- CorConDev HR — presentations (onboarding, safety talks, new policies).
-- Run this in the Supabase SQL editor for the HR project
-- (kfflyzprxcidmsdjhuej). A deploy does not run it. It only adds one new,
-- empty table; nothing existing is changed.
--
-- One row per presentation. While its link is on, token_hash is the SHA-256 of
-- the link token and token_cipher the token sealed with AES-256-GCM, so a
-- signed-in HR user can open the link again. Turning the link off clears both.
-- Pictures are in the existing private bucket hr-uploads, under slides/.
--
-- No anon or authenticated access: only the slides Netlify function reads and
-- writes this, with the service role.

create table if not exists public.hr_slides (
  id text primary key,
  title text not null default '',
  slides jsonb not null default '[]'::jsonb,
  rev integer not null default 1,
  token_hash text unique,
  token_cipher text,
  created_at timestamptz not null default now(),
  created_by text not null default '',
  updated_at timestamptz not null default now(),
  updated_by text not null default '',
  removed_at timestamptz
);

create index if not exists hr_slides_updated_idx on public.hr_slides (updated_at desc);

alter table public.hr_slides enable row level security;
alter table public.hr_slides force row level security;
revoke all on table public.hr_slides from public, anon, authenticated;
