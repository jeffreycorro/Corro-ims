-- CorConDev HR — heads and engineers on the staff site: salary increase
-- recommendations and evaluation reports.
-- Run this in the Supabase SQL editor for the HR project
-- (kfflyzprxcidmsdjhuej), before the site is published. A deploy does not run
-- it. It adds one column and widens two checks; no row is changed.
--
-- Both kinds live in hr_staff_requests:
--   raise  emp_id is the head who recommends; record_id is the salary increase
--          form (docreg) HR put the person on
--   eval   emp_id is the supervisor who answers; Asked until they send it;
--          record_id is the Performance Evaluation in the register (docreg)

alter table public.hr_staff_access add column if not exists can_head boolean not null default false;

alter table public.hr_staff_requests drop constraint if exists hr_staff_requests_kind;
alter table public.hr_staff_requests add constraint hr_staff_requests_kind
  check (kind in ('leave', 'ca', 'other', 'raise', 'eval'));
alter table public.hr_staff_requests drop constraint if exists hr_staff_requests_status;
alter table public.hr_staff_requests add constraint hr_staff_requests_status
  check (status in ('Asked', 'Sent', 'Taken', 'Filed', 'Returned', 'Done', 'Cancelled'));
