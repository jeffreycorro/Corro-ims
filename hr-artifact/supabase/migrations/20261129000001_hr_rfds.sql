-- CorConDev HR — allow a Request for Disbursement on a payrun.
-- Run this in the Supabase SQL editor for the HR project (the same project
-- as SUPABASE_URL on the corcondev-hr Netlify site). It is additive: it only
-- inserts one collection name. It does not change or delete existing rows,
-- payroll, leave, or attendance.
--
-- The portal writes one document per payrun (collection "rfds", id = the
-- payrun id). docs.collection references hr_allowed_collections, so that
-- save is rejected until this name exists. Payment method stays inside the
-- existing payrun document and does not need a new table.

insert into public.hr_allowed_collections (name)
values
  ('rfds')
on conflict (name) do nothing;
