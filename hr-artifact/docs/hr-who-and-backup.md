# Who did it, the edit log, and selfie backup

Build `2026-12-15c`. No new Netlify environment variable.

## Apply before deploy

In the Supabase SQL editor for project `kfflyzprxcidmsdjhuej`, run:

`hr-artifact/supabase/migrations/20261215000001_hr_operator_audit_selfie.sql`

A deploy does not run it. Until it is applied:

- The shared login `hr@corroconstruction.com` cannot confirm a person, so Accept, Reject, site-report decisions, and Daily Manpower or payroll saves from that login are refused.
- Personal logins still decide as themselves.
- Daily Manpower still shows the old on-the-day list when the new table is missing.
- Selfie backup has nothing to record, so the status line says it is not running. Photos stay in the `hr-time-punches` bucket.

## What HR sees

On the shared login, after sign-in and again after 30 idle minutes or when the Manila date changes, the screen asks **Who is working?** The person picks their name from the HR and admin employee list and enters a PIN. The first time, they choose the PIN. It is stored only as a scrypt hash. Jeffrey's own login, or any admin login, can reset a PIN.

The header shows **Working as** that name, with **Switch person**.

Time-clock and site-report decisions store the login email and that person's employee id and name. Daily Manpower's change history reads the append-only audit (paged). Days from before this build still show the old list kept on the day. A name typed on the device is not the record.

Phone Time Clock shows a line: last backup time, and how many selfies are backed up out of how many exist. The copy runs at 23:00 Manila time, a batch each night, into Netlify Blobs. Nothing is deleted from Supabase or from Blobs.

## Environment

Blobs credentials are injected into Netlify Functions. Do not add a secret for this. If Blobs is unavailable the backup run copies nothing and says so.
