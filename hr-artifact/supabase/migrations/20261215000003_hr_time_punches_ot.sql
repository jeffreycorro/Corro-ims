-- CorConDev HR — OT in / OT out on the phone time clock (build 2026-12-15h).
-- Run this in the Supabase SQL editor for the HR project
-- (kfflyzprxcidmsdjhuej, the same project as SUPABASE_URL on corcondev-hr),
-- BEFORE the build is deployed. A deploy does not run it.
--
-- It only widens which kinds of punch the table accepts. No row changes.
-- Until it is run, Time in and Time out keep working, and OT in / OT out
-- answer "not open yet".
--
-- An overtime punch is evidence for the overtime reports. It never fills
-- Daily Manpower and never pays. work_date of an OT out is the date of the
-- OT in it closes, so overtime past midnight stays on its own night.

begin;
alter table public.hr_time_punches drop constraint if exists hr_time_punches_kind;
alter table public.hr_time_punches add constraint hr_time_punches_kind
  check (kind in ('in', 'out', 'ot_in', 'ot_out'));
commit;
