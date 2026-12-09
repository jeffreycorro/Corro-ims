-- CorConDev HR — uploaded employment contracts and salary increase contracts
-- (build 2026-12-09i).
-- Run this in the Supabase SQL editor for the HR project
-- (kfflyzprxcidmsdjhuej, the same project as SUPABASE_URL on corcondev-hr).
-- A deploy does not run it. It only allows one collection name. It does not
-- change or delete existing rows.
--
-- Each upload is one document in collection "empcontracts": the employee,
-- Employment Contract or Salary Increase Contract, the effective date, and
-- where the paper has them the end date and the new rate. Who uploaded it
-- and when are stored on the row. Removing an upload keeps that log and
-- drops the file.
--
-- The file itself is in the private bucket hr-uploads, under contracts/.
-- It is not publicly readable. HR opens it through the files function,
-- which signs a short-lived link after checking the session. Only HR and
-- admin (the same people who can open this portal) can upload or open one.
-- docs.collection references hr_allowed_collections, so a save is rejected
-- until this name exists.

insert into public.hr_allowed_collections (name)
values
  ('empcontracts')
on conflict (name) do nothing;
