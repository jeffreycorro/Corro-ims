# Daily Manpower OT sync

OT hours on Daily Manpower come from signed Morning OT Reports. The OT hrs box is read-only. Absent, late, half day, undertime, time in, time out, day credit, holiday, reason, and area still save the way they do today.

A nightly job and a signed-in manual call write only the OT fields (`ot`, and `otHours` / `overtime` when those aliases already hold a number, plus `otSynced`). Everything else on the day is left as it is.

## Rules

For one date, each person already on that day's Daily Manpower document (`daily` / `dYYYYMMDD`):

- A report counts when both in-portal signatures are on: `deptSign.signed` (department head) and `hrSign.signed` (HR). Those are the checkboxes on the Morning OT Report. A scanned copy (`signedCopy.url` or `signedLink`) is required only when Settings `otSignedCopyRequired` is on. A missing flag stays off, which is the portal default, so a report with both signatures and no scan still counts.
- The report row matches the manpower row by employee id. A blank employee id can match the employee number. The report site and the manpower site must be the same area after spacing and hyphens are ignored. If either site is blank, the employee match is enough. If that employee is on the day's manpower at exactly one site, the employee match is enough even when the site text differs.
- Two filings of the same shift (same employee, same OT date, same clock span, or the same hours when one filing has no clock) count once. Separate spans still add, so 18:00–22:00 plus 22:00–23:00 is 5 hours.
- Typed report hours win. Otherwise the clock span is used, including overnight. A row marked No OT, or a whole report marked No OT, contributes 0.
- No signed report entry for that person means 0.
- A report missing either portal signature is ignored. When the signed-copy setting is on, a report with both signatures but no scan is ignored too.
- People who are not already on the manpower day are not added.

`otSynced` stores that number. `ot` stores the hours payroll pays.

## Overrides

Override on a row asks for hours and a reason. The server records the signed-in user, the time, the previous effective hours, the new hours, and the reason. Each override or clear is appended to `otAudit` on that row. A later sync updates `otSynced` and does not remove the override or the audit.

Effective hours = override hours when an override is present, otherwise `otSynced`. Payroll reads that effective number.

Clearing an override also requires a reason. The row then pays `otSynced` again.

## Schedule

Netlify scheduled function `ot-sync-daily` runs at 14:00 UTC (22:00 Asia/Manila) every day. It syncs today and the previous two Manila dates. Scheduled functions run on the published production deploy.

## Backup

Before a sync or override changes a day, the previous Daily Manpower document is written to collection `otbak`. The id looks like `dYYYYMMDD-<timestamp>`. `data.prior` is the full day from before the write. The API response includes that id and does not include the prior document.

Apply `supabase/migrations/20261204000001_hr_ot_backups.sql` in the HR Supabase SQL editor before the first write. A dry run does not write and does not need the migration. Until `otbak` is allowed, a write stops instead of changing the day.

## Manual dry run and backfill

Sign in to the HR portal, then call `POST /.netlify/functions/ot-sync` with the session cookie.

Dry run for 26 Nov–2 Dec 2026:

```json
{ "op": "dry-run", "from": "2026-11-26", "to": "2026-12-02" }
```

Each row is `{ employee, empId, date, site, oldHours, newHours, syncedHours, overrideHours, effectiveHours, overridden }`. Nothing is written.

Write that range (backs up each day that actually changes):

```json
{ "op": "sync", "from": "2026-11-26", "to": "2026-12-02" }
```

From the browser console while signed in:

```javascript
await fetch("/.netlify/functions/ot-sync", {
  method: "POST",
  credentials: "include",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ op: "dry-run", from: "2026-11-26", to: "2026-12-02" })
}).then(function (r) { return r.json(); })
```

Replace `dry-run` with `sync` to write.

Override list for approval, JSON or CSV: Daily Manpower → **OT overrides**, or `POST` `{ "op": "list", "from": "2026-11-26", "to": "2026-12-02" }`. The JSON has current overrides, Morning OT Report edits, and the append-only audit. `csv` is the same rows as text. A Daily Manpower override has type `Daily Manpower override`. A change made with Edit OT on a signed Morning OT Report has type `report edit`.

## Edit one person on a signed Morning OT Report

On Morning OT Report, each person on a signed report has **Edit OT**. That changes that person’s OT start, OT end, and/or hours. A reason is required. Typed hours are used when they are more than 0. Otherwise the clock span is used, including overnight.

`POST /.netlify/functions/ot-sync` with the session cookie:

```json
{
  "op": "edit-report",
  "reportId": "otr…",
  "empId": "e1",
  "timeFrom": "18:00",
  "timeTo": "22:00",
  "hours": "",
  "reason": "Clock was wrong"
}
```

Leave `hours` blank to use the clock. The call is signed-in HR, the same session check as the other ops on this function.

Before the report is written, the previous report document is copied to `otbak` with `sourceCollection` `otreps`. Only that person’s OT entry changes. An audit entry is appended on the row (`otEditLog`: who, when, old start/end/hours, new start/end/hours, reason). `deptSign` and `hrSign` are not cleared, and a later save of that signed report does not clear them or put the old hours back over this edit. The row shows **edited** and the log.

The report’s OT date is then synced into Daily Manpower with the same rules as the nightly sync. `otSynced` becomes the new hours. An override already on the manpower row still wins.

No further SQL is required. Report backups use the `otbak` collection from `supabase/migrations/20261204000001_hr_ot_backups.sql`. Apply that migration once if it is not already in the HR Supabase project. A new migration is not part of this change.

## Filing page

Payroll → OT Reports files an Afternoon Plan (`otplans`) or a Morning Report (`otreps`) for one project and one date. The morning report uses the same document the sync already reads: `otDate`, `site`, `rows[].empId`, hours, `timeFrom`, `timeTo`, `noOt`, `deptSign`, and `hrSign`. Edit OT still changes one person on a signed report.

`attachments` is a list of `{ url, title, on, by }` on that same document. Files are uploaded through the existing Drive `create_file` path (the private file bucket when Drive refuses). A Morning Report saved from this page needs at least one attachment. A report that has none shows “no attachment”. Attachments do not change which reports count. Both in-portal signatures still count, and the signed copy is still required only when `otSignedCopyRequired` is on.

No new collection and no new SQL. `otplans` and `otreps` are already allowed.
