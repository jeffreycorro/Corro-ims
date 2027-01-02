#!/usr/bin/env node
/**
 * One-time import of Motorpool Report workbook exports.
 *
 * Reads CSV or JSON files from --dir (default ./sheet-export). Expected
 * files, one per tab, named after the tab:
 *
 *   FUEL RESERVE Purchases.csv
 *   FUEL RESERVE Withdrawals.csv
 *   Motorpool May 2026.csv … Motorpool December 2026.csv
 *   JAN Fuel.csv  JAN Main.csv  FEB Fuel.csv  FEB Main.csv
 *   MAR Fuel.csv  MAR Main.csv  APR Fuel.csv  APR Main.csv
 *   NOV Fuel Expense.csv  NOV Main.csv  DEC Fuel.csv  DEC Main.csv
 *
 * Dry-run is the default. It prints counts, litre totals, amount totals,
 * and rows that cannot be matched. --apply upserts the ledger and fill
 * history tables. Existing portal VRF amounts and statuses are never
 * overwritten. This script is run by the operator. It is not part of CI
 * or deploy.
 *
 * Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY only for --apply, and
 * only after migration 20270102000001_motorpool_fuel_ledger.sql is applied.
 */

import { createRequire } from "node:module";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const sheet = require("../public/sheet-import.js");

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] || "" : "";
}
function has(name) {
  return process.argv.indexOf(name) >= 0;
}
function envUrl() {
  return String(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/$/, "");
}
function envKey() {
  return String(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE || "").trim();
}

async function rest(url, key, method, path, body) {
  const res = await fetch(url + path, {
    method,
    headers: {
      apikey: key,
      authorization: "Bearer " + key,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  if (text) {
    try { json = JSON.parse(text); } catch (e) { json = { raw: text }; }
  }
  if (!res.ok) {
    const err = new Error((json && (json.message || json.error)) || ("Supabase " + res.status));
    err.statusCode = res.status;
    throw err;
  }
  return json;
}

function loadDir(dir) {
  const files = [];
  const ignored = [];
  readdirSync(dir).forEach((name) => {
    const full = join(dir, name);
    if (!statSync(full).isFile()) return;
    if (!/\.(csv|json)$/i.test(name)) return;
    if (!sheet.expectedTab(name)) {
      ignored.push(name);
      return;
    }
    files.push({
      name: name,
      tab: name.replace(/\.(csv|json)$/i, ""),
      text: readFileSync(full, "utf8"),
    });
  });
  files.ignored = ignored;
  return files;
}

async function loadPortalVrfs(url, key) {
  const rows = await rest(
    url,
    key,
    "GET",
    "/rest/v1/motorpool_records?kind=eq.reserve&select=vrf_no,data"
  );
  return (Array.isArray(rows) ? rows : []).map((rec) => ({
    vrf: rec.vrf_no,
    status: rec.data && rec.data.status,
    amount: rec.data && rec.data.budget,
    liters: rec.data && rec.data.litres,
    date: rec.data && rec.data.date,
  }));
}

async function loadPortalLedger(url, key) {
  const rows = await rest(
    url,
    key,
    "GET",
    "/rest/v1/motorpool_records?kind=eq.ledger&select=vrf_no,data"
  );
  const out = [];
  (Array.isArray(rows) ? rows : []).forEach((rec) => {
    const lines = rec.data && Array.isArray(rec.data.rows) ? rec.data.rows : [];
    const first = lines[0] || {};
    out.push({
      vrf: rec.vrf_no || first.vrf,
      date: first.date || "",
    });
  });
  return out;
}

async function main() {
  const apply = has("--apply");
  const dir = resolve(arg("--dir") || "sheet-export");
  let files = [];
  try {
    files = loadDir(dir);
  } catch (err) {
    console.log("No export directory at " + dir + ". Nothing was read or written.");
    console.log("Export the workbook tabs as CSV into that folder, then run again.");
    process.exit(apply ? 2 : 0);
  }
  if (!files.length) {
    console.log("No CSV or JSON files in " + dir + ". Nothing was read or written.");
    process.exit(apply ? 2 : 0);
  }
  const url = envUrl();
  const key = envKey();
  let portal = { vrfs: [], ledger: [], checked: false };
  if (url && key) {
    try {
      portal.vrfs = await loadPortalVrfs(url, key);
      portal.ledger = await loadPortalLedger(url, key);
      portal.checked = true;
    } catch (err) {
      console.log("Could not read portal VRFs (" + (err.message || err) + "). VRF not checked (offline).");
    }
  } else {
    console.log("No Supabase credentials in the environment. VRF not checked (offline).");
  }
  const plan = sheet.planImport(files, portal);
  plan.ignoredFiles = (plan.ignoredFiles || []).concat(files.ignored || []);
  console.log(sheet.summarize(plan));
  if (!apply) {
    console.log("");
    console.log("Dry run. Nothing was written. Pass --apply to upsert the ledger and fill history.");
    return;
  }
  if (!url || !key) {
    console.log(" --apply needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Nothing was written.");
    process.exit(2);
  }
  if (plan.stock.length) {
    await rest(url, key, "POST", "/rest/v1/rpc/motorpool_fuel_ledger_upsert", { p: plan.stock });
  }
  if (plan.fills.length) {
    await rest(url, key, "POST", "/rest/v1/rpc/motorpool_fuel_fill_upsert", { p: plan.fills });
  }
  console.log("Upserted " + plan.stock.length + " ledger rows and " + plan.fills.length + " fills.");
  console.log("Portal VRF amounts and statuses were not changed.");
}

main().catch((err) => {
  console.error(err && err.message ? err.message : err);
  process.exit(1);
});
