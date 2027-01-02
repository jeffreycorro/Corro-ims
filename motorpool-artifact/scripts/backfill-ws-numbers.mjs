#!/usr/bin/env node
/**
 * Assign WS-xxxx numbers to approved fuel-reserve VRFs that still have a
 * blank wsNo. Recent examples include any Approved FUEL-RES hold whose
 * slip was never stamped.
 *
 * Default targets: every Approved, not-yet-liquidated fuel-reserve VRF
 * with a blank number, in approval-date order. Pass --legacy-four to
 * number only the original 6453 / 6469 / 6473 / 6476 set. Pass
 * --include-closed to also number Closed / Flagged rows that never
 * received a slip.
 *
 * A VRF that already has a slip number is left as it is. VOID slips stay.
 * Numbers are never reused. The counter is never lowered.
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
const ws = require("../public/ws-number.js");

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

function rowFromReserve(rec) {
  const data = (rec && rec.data) || {};
  return {
    vrf: String(rec.vrf_no || data.vrfNo || "").replace(/\D/g, ""),
    vrfNo: String(rec.vrf_no || data.vrfNo || ""),
    no: data.no != null ? String(data.no) : String(rec.reserve_no || ""),
    status: data.status || "",
    approvedAt: data.approvedAt || "",
    liquidatedAt: data.liquidatedAt || "",
    cancelledAt: data.cancelledAt || "",
    cancelOutcome: data.cancelOutcome || "",
    wsNo: ws.canonicalWsNo(data.wsNo),
    work: data.work || "",
    supplier: data.supplier || "",
    kind: data.kind || "",
    date: data.date || "",
  };
}

async function load(url, key, legacyFour) {
  const path = legacyFour
    ? "/rest/v1/motorpool_records?kind=eq.reserve&or=(" + ws.BACKFILL_VRFS.map((n) => "vrf_no.eq." + n).join(",") + ")&select=id,reserve_no,vrf_no,data,updated_at"
    : "/rest/v1/motorpool_records?kind=eq.reserve&select=id,reserve_no,vrf_no,data,updated_at";
  const reserves = await rest(url, key, "GET", path);
  const ledgerPath = legacyFour
    ? "/rest/v1/motorpool_records?kind=eq.ledger&or=(" + ws.BACKFILL_VRFS.map((n) => "vrf_no.eq." + n).join(",") + ")&select=id,vrf_no,data,updated_at"
    : "/rest/v1/motorpool_records?kind=eq.ledger&select=id,vrf_no,data,updated_at";
  const ledgers = await rest(url, key, "GET", ledgerPath);
  let counter = null;
  const counters = await rest(
    url,
    key,
    "GET",
    "/rest/v1/motorpool_docs?collection=eq.config&id=eq.ws-counter&select=collection,id,data,updated_at"
  );
  if (Array.isArray(counters) && counters[0]) counter = counters[0];
  const ledgerWs = {};
  (Array.isArray(ledgers) ? ledgers : []).forEach((rec) => {
    const no = String(rec.vrf_no || "").replace(/\D/g, "");
    const rows = rec.data && Array.isArray(rec.data.rows) ? rec.data.rows : [];
    const found = ws.readWsNo({ rows: rows });
    if (no && found) ledgerWs[no] = found;
  });
  const records = (Array.isArray(reserves) ? reserves : []).map((rec) => {
    const row = rowFromReserve(rec);
    if (!row.wsNo && ledgerWs[row.vrf]) row.wsNo = ledgerWs[row.vrf];
    return row;
  }).filter((row) => legacyFour || ws.isReserveWithdrawal(row) || row.work === "FUEL-RES");
  return {
    reserves: Array.isArray(reserves) ? reserves : [],
    ledgers: Array.isArray(ledgers) ? ledgers : [],
    records,
    counter,
  };
}

function printPlan(plan) {
  console.log("Withdrawal slip backfill");
  console.log("Targets: " + (plan.targets || []).join(", "));
  console.log("");
  console.log("VRF      action   slip         approved at");
  plan.notes.forEach((note) => {
    const vrf = String(note.vrf || "").padEnd(8, " ");
    const action = String(note.action || "").padEnd(8, " ");
    const slip = String(note.wsNo || note.reason || "").padEnd(12, " ");
    console.log(vrf + " " + action + " " + slip + " " + (note.approvedAt || note.status || ""));
  });
  console.log("");
  console.log("Counter before: " + plan.counterBefore);
  console.log("Counter after:  " + plan.counterAfter);
  console.log("Writes: " + plan.changes.length + (plan.counterChanges ? " plus the counter" : ""));
}

async function applyPlan(url, key, loaded, plan, backupPath) {
  const backup = {
    at: new Date().toISOString(),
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
    const data = Object.assign({}, reserve.data || {}, { wsNo: change.wsNo });
    await rest(url, key, "PATCH", "/rest/v1/motorpool_records?id=eq." + encodeURIComponent(reserve.id), { data: data });
    const ledger = ledgerByVrf[change.vrf];
    if (ledger && ledger.data) {
      const rows = Array.isArray(ledger.data.rows) ? ledger.data.rows.map((row) => Object.assign({}, row, { wsNo: change.wsNo })) : [];
      await rest(url, key, "PATCH", "/rest/v1/motorpool_records?id=eq." + encodeURIComponent(ledger.id), {
        data: Object.assign({}, ledger.data, { rows: rows }),
      });
    }
    console.log("Wrote " + change.wsNo + " on VRF " + change.vrf);
  }
  if (plan.counterChanges || plan.counterAfter !== plan.counterBefore) {
    await rest(url, key, "POST", "/rest/v1/motorpool_docs?on_conflict=collection,id", {
      collection: "config",
      id: "ws-counter",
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
  const legacyFour = has("--legacy-four");
  const loaded = await load(url, key, legacyFour);
  const plan = ws.planBackfill(loaded.records, loaded.counter && loaded.counter.data, {
    allApproved: !legacyFour,
    includeClosed: has("--include-closed"),
  });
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
  const backupPath = arg("--backup") || join(tmpdir(), "ws-backfill-backup-" + Date.now() + ".json");
  await applyPlan(url, key, loaded, plan, backupPath);
  const after = await load(url, key, legacyFour);
  const check = ws.planBackfill(after.records, after.counter && after.counter.data, {
    allApproved: !legacyFour,
    includeClosed: has("--include-closed"),
  });
  console.log("");
  console.log("After:");
  printPlan(check);
}

main().catch((err) => {
  console.error(err && err.message ? err.message : err);
  process.exit(1);
});
