#!/usr/bin/env node
/**
 * Number currently Approved, not-yet-liquidated MOTORPOOL INVENTORY VRFs
 * with IWS-0001, IWS-0002, … in approval-date order.
 *
 * A VRF that already has an inventory withdrawal slip number is left as it is.
 * The IWS counter (motorpool_docs config/iws-counter) is never lowered.
 * Receipts are not backfilled. WS numbers are not touched.
 *
 * Dry-run is the default. Pass --apply to write.
 * This script does not contain a database URL or a key. Point it at a
 * database with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the
 * environment. Do not run it against live data from this repo task.
 *
 * A backup JSON of the rows it would change is written before any --apply
 * write. The backup goes to the system temp directory, not into the repo.
 */

import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const slip = require("../public/slip-number.js");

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
      prefer: method === "GET" ? "return=representation" : "return=representation,resolution=merge-duplicates",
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

function rowFromReserve(rec, ledgerRows) {
  const data = (rec && rec.data) || {};
  const lines = Array.isArray(ledgerRows) && ledgerRows.length
    ? ledgerRows
    : (Array.isArray(data.draftLines) ? data.draftLines : []);
  return {
    vrf: String(rec.vrf_no || data.vrfNo || "").replace(/\D/g, ""),
    vrfNo: String(rec.vrf_no || data.vrfNo || ""),
    no: data.no != null ? String(data.no) : String(rec.reserve_no || ""),
    status: data.status || "",
    approvedAt: data.approvedAt || "",
    liquidatedAt: data.liquidatedAt || "",
    cancelledAt: data.cancelledAt || "",
    cancelOutcome: data.cancelOutcome || "",
    iwsNo: slip.canonicalSlipNo("IWS", data.iwsNo) || slip.readNo("IWS", { rows: lines }),
    work: data.work || "",
    supplier: data.supplier || "",
    veh: data.veh || "",
    kind: data.kind || "",
    date: data.date || "",
    rows: lines,
    draftLines: data.draftLines || [],
  };
}

async function load(url, key) {
  const reserves = await rest(
    url,
    key,
    "GET",
    "/rest/v1/motorpool_records?kind=eq.reserve&data->>status=eq.Approved&select=id,reserve_no,vrf_no,data,updated_at"
  );
  const list = Array.isArray(reserves) ? reserves : [];
  const numbers = list.map((rec) => String(rec.vrf_no || "").replace(/\D/g, "")).filter(Boolean);
  let ledgers = [];
  if (numbers.length) {
    const filter = numbers.map((n) => "vrf_no.eq." + n).join(",");
    ledgers = await rest(
      url,
      key,
      "GET",
      "/rest/v1/motorpool_records?kind=eq.ledger&or=(" + filter + ")&select=id,vrf_no,data,updated_at"
    );
  }
  let counter = null;
  const counters = await rest(
    url,
    key,
    "GET",
    "/rest/v1/motorpool_docs?collection=eq.config&id=eq.iws-counter&select=collection,id,data,updated_at"
  );
  if (Array.isArray(counters) && counters[0]) counter = counters[0];
  const ledgerByVrf = {};
  (Array.isArray(ledgers) ? ledgers : []).forEach((rec) => {
    const no = String(rec.vrf_no || "").replace(/\D/g, "");
    const rows = rec.data && Array.isArray(rec.data.rows) ? rec.data.rows : [];
    if (no) ledgerByVrf[no] = rows;
  });
  const records = list.map((rec) => {
    const no = String(rec.vrf_no || "").replace(/\D/g, "");
    return rowFromReserve(rec, ledgerByVrf[no] || []);
  });
  return {
    reserves: list,
    ledgers: Array.isArray(ledgers) ? ledgers : [],
    records,
    counter,
  };
}

function printPlan(plan) {
  console.log("Inventory withdrawal slip backfill");
  console.log("Approved, unliquidated MOTORPOOL INVENTORY VRFs, in approval order.");
  console.log("Receipts are not numbered by this script.");
  console.log("");
  console.log("VRF      action   slip         approved at");
  plan.notes.forEach((note) => {
    const vrf = String(note.vrf || "").padEnd(8, " ");
    const action = String(note.action || "").padEnd(8, " ");
    const slipNo = String(note.iwsNo || note.reason || "").padEnd(12, " ");
    console.log(vrf + " " + action + " " + slipNo + " " + (note.approvedAt || note.status || ""));
  });
  console.log("");
  console.log("Counter before: " + plan.counterBefore);
  console.log("Counter after:  " + plan.counterAfter);
  console.log("Writes: " + plan.changes.length + (plan.counterChanges ? " plus the counter" : ""));
}

async function applyPlan(url, key, loaded, plan, backupPath) {
  const backup = {
    at: new Date().toISOString(),
    series: "IWS",
    reserves: loaded.reserves,
    ledgers: loaded.ledgers,
    counter: loaded.counter,
    plan: plan,
  };
  writeFileSync(backupPath, JSON.stringify(backup, null, 2));
  console.log("Backup: " + backupPath);
  const byVrf = {};
  loaded.reserves.forEach((rec) => {
    const no = String(rec.vrf_no || "").replace(/\D/g, "");
    if (no) byVrf[no] = rec;
  });
  const ledgerByVrf = {};
  loaded.ledgers.forEach((rec) => {
    const no = String(rec.vrf_no || "").replace(/\D/g, "");
    if (no) ledgerByVrf[no] = rec;
  });
  for (const change of plan.changes) {
    const reserve = byVrf[change.vrf];
    if (!reserve) throw new Error("VRF " + change.vrf + " disappeared before the write.");
    const data = Object.assign({}, reserve.data || {}, { iwsNo: change.iwsNo });
    if (Array.isArray(data.draftLines)) {
      data.draftLines = data.draftLines.map((row) => Object.assign({}, row, { iwsNo: change.iwsNo }));
    }
    await rest(url, key, "PATCH", "/rest/v1/motorpool_records?id=eq." + encodeURIComponent(reserve.id), { data: data });
    const ledger = ledgerByVrf[change.vrf];
    if (ledger && ledger.data) {
      const rows = Array.isArray(ledger.data.rows)
        ? ledger.data.rows.map((row) => Object.assign({}, row, { iwsNo: change.iwsNo }))
        : [];
      await rest(url, key, "PATCH", "/rest/v1/motorpool_records?id=eq." + encodeURIComponent(ledger.id), {
        data: Object.assign({}, ledger.data, { rows: rows }),
      });
    }
    console.log("Wrote " + change.iwsNo + " on VRF " + change.vrf);
  }
  if (plan.counterChanges || plan.counterAfter !== plan.counterBefore) {
    await rest(url, key, "POST", "/rest/v1/motorpool_docs?on_conflict=collection,id", {
      collection: "config",
      id: "iws-counter",
      data: { seq: plan.counterAfter },
    });
    console.log("Counter set to " + plan.counterAfter);
  }
}

async function main() {
  const apply = has("--apply");
  const url = envUrl();
  const key = envKey();
  if (!url || !key) {
    console.log("No Supabase credentials in the environment. Nothing was read or written.");
    console.log("Dry-run is the default. --apply writes only when SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set.");
    process.exit(apply ? 2 : 0);
  }
  const loaded = await load(url, key);
  const plan = slip.planIwsBackfill(loaded.records, loaded.counter && loaded.counter.data);
  printPlan(plan);
  if (!apply) {
    console.log("");
    console.log("Dry run. Nothing was written. Pass --apply to write.");
    return;
  }
  if (!plan.changes.length && !plan.counterChanges) {
    console.log("Nothing to write.");
    return;
  }
  const backupPath = arg("--backup") || join(tmpdir(), "iws-backfill-backup-" + Date.now() + ".json");
  await applyPlan(url, key, loaded, plan, backupPath);
  const after = await load(url, key);
  const check = slip.planIwsBackfill(after.records, after.counter && after.counter.data);
  console.log("");
  console.log("After:");
  printPlan(check);
}

main().catch((err) => {
  console.error(err && err.message ? err.message : err);
  process.exit(1);
});
