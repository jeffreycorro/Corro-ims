-- CorConDev HR — phone time clock, build 2026-12-08j: punches from sites
-- with no signal. Run in the Supabase SQL editor of the HR project
-- (kfflyzprxcidmsdjhuej, named "Corcondev Portal" in the dashboard), after
-- 20261208000002_hr_time_punches.sql. A deploy does not run it.
--
-- Jeffrey, 8 Dec 2026: a punch that reaches the server late (made with no
-- signal) counts at the time of its picture ("Picture time, checked"); the
-- page opens with no signal ("Yes, works offline"); no location, no punch
-- ("Require + fix steps").
--
--   counted_at       the time the punch counts at: the arrival, or for a
--                    late one the picture time (the phone's clock corrected
--                    by the server's clock from the page's last signal)
--   offline          true when the punch arrived more than 10 minutes after
--                    its picture
--   sent_phone_time  the phone's clock when it sent the punch
--   clock_check      '' | no_sync | changed | moved_back | future | too_old
--                    (HR sees a flag for each)
--
-- work_date is the date of counted_at in Manila. punched_at stays the
-- arrival. Until this runs, the site still saves punches without these
-- columns, and the HR screen works the time out from taken_at.

alter table public.hr_time_punches add column if not exists counted_at timestamptz;
alter table public.hr_time_punches add column if not exists offline boolean not null default false;
alter table public.hr_time_punches add column if not exists sent_phone_time timestamptz;
alter table public.hr_time_punches add column if not exists clock_check text not null default '';

notify pgrst, 'reload schema';
