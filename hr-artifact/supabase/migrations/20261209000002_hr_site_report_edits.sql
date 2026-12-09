-- CorConDev HR — HR's edits of who is on a site report (build 2026-12-09g).
-- Run this in the Supabase SQL editor for the HR project
-- (kfflyzprxcidmsdjhuej, "Corcondev Portal" in the dashboard, branch main).
-- A deploy does not run it. Until it runs, the Site Reports screen reads
-- and accepts as before, and "Edit who is here" says the database update
-- is needed first. Nothing else waits on it.
--
-- Jeffrey, 9 Dec 2026: "let also HR edit the reports to match" → who is
-- here, plus names. HR ticks or unticks people and adds or removes names on
-- a waiting report before Accept. people holds the list as HR left it;
-- edits keeps every change: [{at, by, before, after}], where the first
-- one's before is the list the phone sent (the last 10 changes are kept,
-- always with the first).

alter table public.hr_site_reports
  add column if not exists edits jsonb not null default '[]'::jsonb;

notify pgrst, 'reload schema';
