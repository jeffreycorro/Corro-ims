-- CorConDev HR — overtime in the site reports (build 2026-12-08p).
-- Run this in the Supabase SQL editor for the HR project
-- (kfflyzprxcidmsdjhuej, "Corcondev Portal" in the dashboard). A deploy does
-- not run it. It adds one column to hr_site_reports; nothing else changes.
--
-- Jeffrey, 8 Dec 2026: "just let them choose person who will OT ?", then
-- "Pick tonight, confirm AM". The afternoon report ticks who will do OT
-- tonight (until what time, the task, the reason); the next morning's report
-- says who really did OT and until when. HR's Accept makes the Afternoon OT
-- Plan and the Morning OT Report from them.
--
-- ot holds what the phone sent, checked by the site-report function:
--   afternoon {kind:"plan", start, task, reason, rows:[{empId, name, until, hours}]}
--   morning   {kind:"confirm", otDate, start, description, planIds,
--              rows:[{empId, name, planned, did, until, hours, noReason, noNote, notInPlanReason}]}
--   no overtime {}
-- Until this runs, reports still save without overtime; a report with
-- overtime ticked is refused with a message to try later.

alter table public.hr_site_reports
  add column if not exists ot jsonb not null default '{}'::jsonb;

notify pgrst, 'reload schema';
