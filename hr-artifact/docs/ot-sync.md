# Daily Manpower OT sync

OT hours on Daily Manpower come from signed Morning OT Reports. The OT hrs box is read-only. Absent, late, half day, undertime, time in, time out, day credit, holiday, reason, and area still save the way they do today.

A nightly job and a signed-in manual call write only the OT fields (`ot`, and `otHours` / `overtime` when those aliases already hold a number, plus `otSynced`). Everything else on the day is left as it is.

## Rules

For one date, each person already on that day's Daily Manpower document (`daily` / `dYYYYMMDD`):

- Hours come from Morning OT Reports (`otreps`) whose OT date is that day and whose signed copy is on file (`signedCopy.url` or `signedLink`).
- The report row matches the manpower row by employee id. A blank employee id can match the employee number. The report site and the manpower site must be the same area after spacing and hyphens are ignored. If either site is blank, the employee match is enough.
- Typed report hours win. Otherwise the clock span is used, including overnight. A row marked No OT, or a whole report marked No OT, contributes 0.
- No signed report entry for that person and site means 0.
- Unsigned reports are ignored.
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

Override list for approval, JSON or CSV: Daily Manpower → **OT overrides**, or `POST` `{ "op": "list", "from": "2026-11-26", "to": "2026-12-02" }`. The JSON has current overrides and the append-only audit. `csv` is the same rows as text.
