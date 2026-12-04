-- CorConDev HR — backup copies of Daily Manpower before an OT sync or override.
-- Run this in the Supabase SQL editor for the HR project (the same project
-- as SUPABASE_URL on the corcondev-hr Netlify site). It is additive: it only
-- inserts one collection name. It does not change or delete existing rows,
-- payroll, attendance, or OT reports.
--
-- The OT sync writes one backup document per Daily Manpower day it changes
-- (collection "otbak"). docs.collection references hr_allowed_collections,
-- so those backups are rejected until this name exists. data.prior is the
-- full Daily Manpower document from before the write.

insert into public.hr_allowed_collections (name)
values
  ('otbak')
on conflict (name) do nothing;
