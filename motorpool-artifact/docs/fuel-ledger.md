# Fuel tank stock ledger, sheet import, and VRF corrections

Build **2027-01-02 a**. Owner Jeffrey approved retiring the Motorpool Report workbook and moving fuel activity and audit into this portal.

## Apply the migration before deploy

Run this file in the Supabase SQL editor **before** the Motorpool site that reads the new tables is deployed:

`motorpool-artifact/supabase/migrations/20270102000001_motorpool_fuel_ledger.sql`

The PR does **not** apply it. The file:

- creates `motorpool_fuel_stock`, `motorpool_fuel_fills`, and `motorpool_vrf_audit`
- enables **and forces** RLS
- grants nothing to `anon` or `authenticated`
- does not rewrite `motorpool_records` or `motorpool_docs`
- does not assign withdrawal-slip numbers
- does not import workbook rows

The Fuel tank ledger tab can still compute live VRF stock from existing records if the migration is late, but imported history, fill history, and the correction audit trail need the new tables. Apply first.

## Ledger tab

Office → Fuel figures → **Fuel tank ledger**.

- Stock received: bulk purchases (date, supplier, litres, price per litre, amount, VRF and/or bill reference)
- Withdrawals: each tied to a VRF and a `WS-xxxx` slip when one is stored
- Running litre balance and FIFO cost (oldest purchase layers first)
- Remaining stock value
- Date-range filters
- **Export CSV** for the 1–2 week parallel run against the workbook

Voided slips stay on the ledger marked **VOID**. The number is never deleted and never reassigned.

Print gates are unchanged: `FuelAudit.mayPrint`, the variance print gate, the 50% gate. Approvers remain **Jeffrey James M. Corro** or **Carmel**. A bare `api` approver stays rejected.

## Withdrawal-slip backfill (manual)

Approving a reserve VRF (`FUEL-RES` / `reserve-hold`) still assigns the next `WS-xxxx` from the monotonic counter.

To number Approved reserve VRFs that still have a blank `wsNo`:

```bash
cd motorpool-artifact
# dry-run (default)
SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… node scripts/backfill-ws-numbers.mjs
# write
SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… node scripts/backfill-ws-numbers.mjs --apply
```

`--include-closed` also numbers Closed / Flagged fuel-reserve rows that never received a slip. `--legacy-four` keeps the original 6453 / 6469 / 6473 / 6476 set.

Office → Data health also has **Preview WS backfill** / **Assign missing WS numbers**. Nothing runs on deploy.

## One-time workbook import (manual, not CI)

Do **not** commit the exports. This is a public repository.

1. Open the Motorpool Report workbook.
2. For each tab below: File → Download → Comma-separated values (`.csv`). Keep the tab name as the file name.
3. Put the files in a folder, for example `motorpool-artifact/sheet-export/` (gitignored as `exports/` is not this folder — keep it outside the repo or untracked).
4. Dry-run, then apply only after the migration is in place.

```bash
cd motorpool-artifact
node scripts/import-motorpool-sheet.mjs --dir /path/to/sheet-export
SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… node scripts/import-motorpool-sheet.mjs --dir /path/to/sheet-export --apply
```

### Tabs to export

| File name | Workbook tab | Goes to |
| --- | --- | --- |
| `FUEL RESERVE Purchases.csv` | FUEL RESERVE Purchases | stock ledger (purchases) |
| `FUEL RESERVE Withdrawals.csv` | FUEL RESERVE Withdrawals | stock ledger (withdrawals) |
| `Motorpool May 2026.csv` … `Motorpool December 2026.csv` | monthly logs | fill history (fuel rows only) |
| `JAN Fuel.csv` `JAN Main.csv` | JAN Fuel / JAN Main | fill history |
| `FEB Fuel.csv` `FEB Main.csv` | FEB Fuel / FEB Main | fill history |
| `MAR Fuel.csv` `MAR Main.csv` | MAR Fuel / MAR Main | fill history |
| `APR Fuel.csv` `APR Main.csv` | APR Fuel / APR Main | fill history |
| `NOV Fuel Expense.csv` `NOV Main.csv` | NOV Fuel Expense / NOV Main | fill history |
| `DEC Fuel.csv` `DEC Main.csv` | DEC Fuel / DEC Main | fill history |

JSON exports of the same tabs are accepted. Header names may vary (`VRF Number` / `VRF No.` / `VRF`, `Liters (Auto)` / `Liters` / `Litres`, `Price / Liter` / `Unit Price`, `Log Date` / `Date`).

### Expected columns

**FUEL RESERVE Purchases** (header is usually the third row):  
Date, VRF Number, Supplier, Fuel Type, Containers, Liters (Auto), Price / Liter, Total Cost, Received By, Remarks

**FUEL RESERVE Withdrawals**:  
Date, VRF No., Vehicle Code, Project, Fuel Type, Containers, Liters (Auto), Cost (FIFO, Auto), Rate / Liter, Remarks

**Motorpool May–December 2026**:  
Log Date, VRF No., ID, Name (Year), Part Category, Sub-Category, Category, Item Name, Qty, Unit Price, Total (PHP), Supplier, Project Tag, Liters, Odometer, Prev Odo, Prev Liters, KM / L, Notes

**JAN–APR Fuel / DEC Fuel**:  
Log Date, ID, Name (Year), Category, Sub-Category, VRF No., Liters, Purpose, Tolls PHP, Notes

**NOV Fuel Expense**:  
Log Date, ID, Name (Year), Category, VRF No., Liters, Purpose, Tolls PHP, Notes

**Main tabs**:  
Log Date, ID, Name (Year), Category, Sub-Category, VRF No., Purpose, Tolls PHP, Notes  
Non-fuel rows are skipped.

The importer upserts by a stable key that includes the sheet row number, so two fills on the same VRF stay distinct. A second run does not duplicate. It never PATCHes `motorpool_records`, so portal VRF amounts and statuses stay as they are.

The tab year comes from the tab name or a title token for that same month, otherwise from the year most parseable dates use. Slash dates are decided per row: a part above 12 fixes the order; an ambiguous date uses the reading that lands in the tab month. Reserve tabs have no single month, so an ambiguous date keeps chronological order. A row outside the tab month, or with a year outside 2025–2027, is rejected. Empty formula rows are skipped. Files that are not expected tabs are ignored. Fill litres above Qty, above 500 L, or equal to the peso amount are rejected. Only fuel categories count as fills. Older tabs use **Tolls PHP** as the amount only when no proper amount column exists.

Dry-run prints every flagged row, the tank balance, the amount column used on each tab, collisions, and overlaps with live portal VRFs. Without Supabase credentials it prints `VRF not checked (offline)`.

## Admin VRF corrections (manual)

Office → Data health → **VRF correction**. Only a signed-in **Jeffrey James M. Corro** or **Carmel** can:

1. Mark an Approved / Open VRF liquidated, with an evidence note or reference
2. Correct amount and/or litres, only on a VRF with one line (one amount would otherwise be written on every line)
3. Cancel a VRF

Each action needs a reason. The audit trail stores who, when, old value, and new value. Nothing is auto-applied. Cancel keeps the WS number and marks the ledger row VOID.
