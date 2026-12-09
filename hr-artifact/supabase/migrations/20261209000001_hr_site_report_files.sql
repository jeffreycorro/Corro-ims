-- CorConDev HR — files on site reports (build 2026-12-09d).
-- Run this in the Supabase SQL editor for the HR project
-- (kfflyzprxcidmsdjhuej, "Corcondev Portal" in the dashboard, branch main).
-- A deploy does not run it. Until it runs, reports with no files save as
-- before and a report with files is refused with a message (not lost: it
-- stays on the phone to remove the files and send again).
--
-- Jeffrey, 9 Dec 2026: "can they attach attachments ?" → "Yes, add files".
-- Up to 3 files on one report, PDF, Word, Excel, CSV or text, 3 MB in all.
-- files = [{path, name, type, bytes}]: path in the private bucket below,
-- name as the phone sent it (cleaned), type checked against the first bytes.
--
-- No anon or authenticated access: only the site-report Netlify function
-- reads and writes, with the service role; HR opens a file through a
-- short-lived signed link.

alter table public.hr_site_reports
  add column if not exists files jsonb not null default '[]'::jsonb;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hr-site-report-files', 'hr-site-report-files', false, 3145728, array[
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'text/plain'
])
on conflict (id) do nothing;

notify pgrst, 'reload schema';
