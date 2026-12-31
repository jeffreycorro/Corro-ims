"use strict";

const { ledgerMonthFromParts } = require("../../public/vrf-report");
const { normalizeLedgerRows, normalizeReserve } = require("./project-name");
const saveGuard = require("../../public/vrf-save-guard");
const VrfLiquidation = require("../../public/vrf-liquidation");
const { guardRecordWrite: guardLiquidationWrite } = require("./liquidation-guard");
const { assertPhotoBatch, photoDataQuery } = require("../../public/photo-batch");
const { fitPhotoPayload } = require("./photo-fit");
const slipNo = require("../../public/ws-number");
const { bootPack } = require("./boot-pack");

function supabaseUrl() {
  return (
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    ""
  ).replace(/\/$/, "");
}

function serviceRole() {
  return (
    process.env.SUPABASE_SERVICE_ROLE ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ""
  );
}

function anonKey() {
  return (
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ""
  );
}

function requireServiceConfig() {
  const url = supabaseUrl();
  const key = serviceRole();
  if (!url || !key) {
    const err = new Error(
      "SUPABASE_URL and SUPABASE_SERVICE_ROLE must be set on this Netlify site"
    );
    err.statusCode = 500;
    throw err;
  }
  return { url, key };
}

async function rest({ method, path, query, body, prefer }) {
  const { url, key } = requireServiceConfig();
  const qs = query ? `?${query}` : "";
  const headers = {
    apikey: key,
    authorization: `Bearer ${key}`,
    "content-type": "application/json",
    accept: "application/json",
  };
  if (prefer) headers.prefer = prefer;
  const res = await fetch(`${url}${path}${qs}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
  }
  if (!res.ok) {
    const err = new Error(
      (json && (json.message || json.error_description || json.error)) ||
        `Supabase ${res.status}`
    );
    err.statusCode = res.status >= 400 && res.status < 600 ? res.status : 502;
    err.details = json;
    if (/vrf_changed_elsewhere/.test(err.message) || (json && json.code === "P0409")) {
      /* Raised by the motorpool_records_stale_guard trigger. */
      err.statusCode = 409;
      err.code = "vrf_changed_elsewhere";
      err.message = String(err.message).replace(/^vrf_changed_elsewhere:\s*/, "This VRF was approved/changed elsewhere. ");
    }
    throw err;
  }
  return json;
}

const LIST_BYTE_CAP = 450000;
let recordsPrimaryCache = false;

function isMissingRelation(err) {
  const details = err && err.details;
  const code = details && (details.code || "");
  const msg = String((err && err.message) || "") + " " + String((details && details.message) || "");
  return code === "42P01" || code === "PGRST205" || /could not find the table|could not find the relation|schema cache/i.test(msg);
}

function isMissingRpc(err) {
  const details = err && err.details;
  const code = details && (details.code || "");
  const msg = String((err && err.message) || "");
  return code === "PGRST202" || (err && err.statusCode === 404) || /could not find the function|schema cache/i.test(msg);
}

function isReloadPage(err) {
  return /Reload the page/i.test(String((err && err.message) || ""));
}

function isYearOrMonth(collection, id) {
  if (collection === "reserves" && /^\d{4}$/.test(String(id))) return true;
  if (collection === "ledger" && /^\d{4}-\d{2}$/.test(String(id))) return true;
  return false;
}

function stripSigObject(row) {
  if (!row || typeof row !== "object") return row;
  const copy = Object.assign({}, row);
  ["preparedSig", "checkedSig", "approvedSig"].forEach((key) => {
    if (typeof copy[key] === "string" && copy[key].length > 80) {
      if (!copy[key + "Ref"]) copy[key + "Ref"] = copy[key + "Name"] || key;
      delete copy[key];
    }
  });
  return copy;
}

function stripLongStrings(value) {
  if (Array.isArray(value)) return value.map(stripLongStrings);
  if (!value || typeof value !== "object") {
    if (typeof value === "string" && value.length > 2000) return "";
    return value;
  }
  const out = {};
  Object.keys(value).forEach((key) => {
    out[key] = stripLongStrings(value[key]);
  });
  return out;
}

function slimDocData(collection, data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return data;
  if (collection === "photos") return data;
  let copy;
  try {
    copy = JSON.parse(JSON.stringify(data));
  } catch (e) {
    return data;
  }
  if (Array.isArray(copy.rows)) copy.rows = copy.rows.map(stripSigObject);
  if (Buffer.byteLength(JSON.stringify(copy)) > LIST_BYTE_CAP) {
    copy = stripLongStrings(copy);
    copy.slimmed = true;
  }
  return copy;
}

async function fetchDoc(collection, id) {
  const rows = await rest({
    method: "GET",
    path: "/rest/v1/motorpool_docs",
    query: `collection=eq.${encodeURIComponent(collection)}&id=eq.${encodeURIComponent(id)}&select=collection,id,data,updated_at`,
  });
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

async function recordsProbe(query) {
  return rest({
    method: "GET",
    path: "/rest/v1/motorpool_records",
    query,
  });
}

async function recordsAvailable() {
  if (recordsPrimaryCache) return true;
  try {
    await recordsProbe("select=id&limit=1");
    return true;
  } catch (err) {
    if (isMissingRelation(err)) return false;
    throw err;
  }
}

async function recordsPrimary() {
  if (recordsPrimaryCache) return true;
  try {
    const rows = await recordsProbe("kind=eq.reserve&select=id&limit=1");
    if (Array.isArray(rows) && rows.length) {
      recordsPrimaryCache = true;
      return true;
    }
    return false;
  } catch (err) {
    if (isMissingRelation(err)) return false;
    throw err;
  }
}

async function listRecordPage(filter) {
  const rows = [];
  const page = 200;
  for (let offset = 0; offset < 20000; offset += page) {
    const batch = await rest({
      method: "GET",
      path: "/rest/v1/motorpool_records",
      query: `${filter}&select=id,kind,reserve_no,vrf_no,live,year,month,data,updated_at&order=id.asc&limit=${page}&offset=${offset}`,
    });
    const list = Array.isArray(batch) ? batch : [];
    list.forEach((row) => rows.push(row));
    if (list.length < page) break;
  }
  return rows;
}

function maxUpdated(rows) {
  let max = null;
  (rows || []).forEach((row) => {
    const at = row && row.updated_at;
    if (at && (!max || String(at) > String(max))) max = at;
  });
  return max;
}

function issuedIdentity(entry) {
  if (!entry || typeof entry !== "object") return "";
  if (entry.reserveNo) return String(entry.reserveNo);
  const snap = entry.snapshot;
  if (snap && snap.reserve && snap.reserve.no != null && String(snap.reserve.no) !== "") {
    return String(snap.reserve.no);
  }
  return "";
}

function reserveYearDoc(id, recs) {
  return {
    collection: "reserves",
    id,
    data: { year: String(id), rows: recs.map((rec) => rec.data).filter(Boolean) },
    updated_at: maxUpdated(recs),
  };
}

function issuedDoc(blob, recs) {
  const numbers = Object.assign({}, (blob && blob.data && blob.data.numbers) || {});
  recs.forEach((rec) => {
    const entry = (rec && rec.data) || {};
    const no = String(entry.no || rec.vrf_no || "").trim();
    const reserveNo = String(entry.reserveNo || rec.reserve_no || "").trim();
    if (!no) return;
    const compound = reserveNo ? no + "@" + reserveNo : no;
    const current = numbers[no];
    const currentReserve = issuedIdentity(current);
    if (current && currentReserve && reserveNo && currentReserve !== reserveNo) {
      if (!numbers[compound]) numbers[compound] = entry;
      return;
    }
    if (!numbers[compound]) numbers[compound] = entry;
    if (!numbers[no]) numbers[no] = entry;
  });
  return {
    collection: "config",
    id: "issued",
    data: { numbers },
    updated_at: maxUpdated(recs) || (blob && blob.updated_at) || null,
  };
}

/* The page's whole first load in one answer. Null: use the single reads. */
function readBootPack(staff) {
  return bootPack({ rest, staff, build: { month: ledgerMonthFromParts, year: reserveYearDoc, issued: issuedDoc } });
}

async function docFromRecords(collection, id) {
  if (collection === "reserves" && /^\d{4}$/.test(String(id))) {
    const recs = await listRecordPage("kind=eq.reserve&year=eq." + encodeURIComponent(id));
    return reserveYearDoc(id, recs);
  }
  if (collection === "ledger" && /^\d{4}-\d{2}$/.test(String(id))) {
    const recs = await listRecordPage("kind=eq.ledger&month=eq." + encodeURIComponent(id));
    let blob = null;
    try {
      blob = await fetchDoc("ledger", id);
    } catch (err) {
      blob = null;
    }
    /* Read-only. Rows that live only on the month document (older sheet
       imports) are merged in for this response and are not written back. */
    return ledgerMonthFromParts(id, recs, blob);
  }
  if (collection === "config" && String(id) === "issued") {
    const blob = await fetchDoc("config", "issued");
    const recs = await listRecordPage("kind=eq.issued");
    return issuedDoc(blob, recs);
  }
  return null;
}

/* Photo reads are primary-key lookups on motorpool_docs. They are not rows
   in motorpool_records, so a picture get must not probe that table first.
   The probe used to run once per attachment, in front of the blob. */
function readsRecordStore(collection) {
  return collection !== "photos";
}

async function getDoc(collection, id) {
  if (readsRecordStore(collection) && (await recordsPrimary())) {
    const made = await docFromRecords(collection, id);
    if (made) return made;
  }
  const row = await fetchDoc(collection, id);
  if (!row) return null;
  if (collection === "reserves" || collection === "ledger") {
    return Object.assign({}, row, { data: slimDocData(collection, row.data) });
  }
  return row;
}

const PATCH_KEEP = {
  no: true,
  vrfNo: true,
  preparedSig: true,
  checkedSig: true,
  approvedSig: true,
  renumberNote: true,
  printedAs: true,
};

async function readRecord(id) {
  const rows = await rest({
    method: "GET",
    path: "/rest/v1/motorpool_records",
    query: `id=eq.${encodeURIComponent(id)}&select=id,kind,reserve_no,vrf_no,live,year,month,data,updated_at`,
  });
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

function canon(value) {
  if (Array.isArray(value)) return value.map(canon);
  if (value && typeof value === "object") {
    const out = {};
    Object.keys(value)
      .sort()
      .forEach((key) => {
        if (value[key] !== undefined) out[key] = canon(value[key]);
      });
    return out;
  }
  return value;
}

function comparableData(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return data;
  const copy = Object.assign({}, data);
  ["preparedSig", "checkedSig", "approvedSig"].forEach((key) => {
    if (typeof copy[key] === "string" && copy[key].length > 80) delete copy[key];
  });
  /* The record revision is bookkeeping, not content. */
  delete copy.rev;
  if (Array.isArray(copy.rows)) {
    copy.rows = copy.rows.map((row) => {
      if (!row || typeof row !== "object" || row.rev === undefined) return row;
      const r = Object.assign({}, row);
      delete r.rev;
      return r;
    });
  }
  return copy;
}

function sameJson(a, b) {
  return JSON.stringify(canon(comparableData(a))) === JSON.stringify(canon(comparableData(b)));
}

function col(value) {
  return value == null ? "" : String(value);
}

function sameStoredRecord(existing, next) {
  if (!existing || !next) return false;
  if (col(existing.vrf_no) !== col(next.vrf_no)) return false;
  if (Boolean(existing.live) !== Boolean(next.live)) return false;
  if (col(existing.year) !== col(next.year)) return false;
  if (col(existing.month) !== col(next.month)) return false;
  if (col(existing.reserve_no) !== col(next.reserve_no)) return false;
  return sameJson(existing.data, next.data);
}

function isDuplicate(err) {
  const details = err && err.details;
  const code = details && details.code;
  return code === "23505" || (err && err.statusCode === 409);
}

function reserveIsLive(row) {
  const status = String((row && row.status) || "");
  return !(status === "Rejected" || status === "Archived" || (row && row.archived === true));
}

/**
 * The row that would be stored for one reserve. Long signatures are left off
 * the write. An existing vrf number, audit trail, and renumber note are kept
 * when the incoming copy is thinner.
 */
function nextReserveWrite(row, year, existing) {
  if (!row || row.no == null || String(row.no) === "") return null;
  const id = "reserve:" + row.no;
  if (existing) {
    const prev = existing.data || {};
    const next = Object.assign({}, prev);
    Object.keys(row).forEach((key) => {
      if (PATCH_KEEP[key]) return;
      next[key] = row[key];
    });
    next.no = prev.no != null ? prev.no : row.no;
    next.vrfNo =
      prev.vrfNo != null && String(prev.vrfNo) !== "" ? prev.vrfNo : existing.vrf_no || row.vrfNo || "";
    if ((prev.audit || []).length > (next.audit || []).length) next.audit = prev.audit;
    if (prev.renumberNote) next.renumberNote = prev.renumberNote;
    if (prev.printedAs) next.printedAs = prev.printedAs;
    ["preparedSig", "checkedSig", "approvedSig"].forEach((key) => {
      if (typeof next[key] === "string" && next[key].length > 80) delete next[key];
    });
    return {
      id,
      kind: "reserve",
      reserve_no: String(existing.reserve_no || next.no),
      vrf_no: String(next.vrfNo || existing.vrf_no || ""),
      live: reserveIsLive(next),
      year: String(year || existing.year || ""),
      month: existing.month == null ? null : existing.month,
      data: next,
    };
  }
  const fresh = stripSigObject(Object.assign({}, row));
  return {
    id,
    kind: "reserve",
    reserve_no: String(fresh.no),
    vrf_no: String(fresh.vrfNo || ""),
    live: reserveIsLive(fresh),
    year: String(year || ""),
    month: null,
    data: fresh,
  };
}

function nextLedgerWrite(vrf, month, rows, existing, reserveNo) {
  const data = { month: String(month), vrf: String(vrf), rows: rows || [] };
  const linked = reserveNo || (existing && existing.reserve_no) || null;
  return {
    id: "ledger:" + vrf,
    kind: "ledger",
    reserve_no: linked == null || linked === "" ? null : String(linked),
    vrf_no: String(vrf),
    live: false,
    year: String(month).slice(0, 4),
    month: String(month),
    data,
  };
}

function ledgerRowIsStaleHold(row) {
  if (!row) return false;
  if (row.held || row.src === "reserve-hold") return true;
  const vs = String(row.vstatus || "").trim().toLowerCase();
  return vs === "requested" || vs === "for approval" || vs === "sent for approval";
}

function ledgerIsOnlyStaleHold(rows) {
  return Array.isArray(rows) && rows.length > 0 && rows.every(ledgerRowIsStaleHold);
}

function ledgerUnchanged(existing, next) {
  if (!existing || !next) return false;
  if (col(existing.month) !== col(next.month)) return false;
  if (col(existing.vrf_no) !== col(next.vrf_no)) return false;
  return sameJson(existing.data, next.data);
}

/**
 * Which per-record rows a year or month document would actually change.
 * Callers that still save a whole document use this so an untouched VRF
 * is not patched and its updated_at stays put.
 */
function planCollectionWrites(collection, id, data, existingRecs) {
  const payload = data && typeof data === "object" ? data : {};
  const existing = existingRecs || [];
  const writes = [];
  if (collection === "reserves") {
    const byNo = {};
    existing.forEach((rec) => {
      if (rec && rec.reserve_no != null && String(rec.reserve_no) !== "") byNo[String(rec.reserve_no)] = rec;
    });
    const rows = Array.isArray(payload.rows) ? payload.rows : [];
    rows.forEach((row) => {
      const prev = byNo[String(row && row.no)];
      const next = nextReserveWrite(row, id, prev);
      if (!next) return;
      if (prev && sameStoredRecord(prev, next)) return;
      writes.push(next);
    });
    return writes;
  }
  if (collection === "ledger") {
    const byVrf = {};
    existing.forEach((rec) => {
      const vrf = String((rec && (rec.vrf_no || (rec.data && rec.data.vrf))) || "").trim();
      if (vrf) byVrf[vrf] = rec;
    });
    const groups = {};
    (Array.isArray(payload.rows) ? payload.rows : []).forEach((row) => {
      const vrf = String((row && row.vrf) || "").trim();
      if (!vrf) return;
      (groups[vrf] = groups[vrf] || []).push(row);
    });
    Object.keys(groups).forEach((vrf) => {
      const prev = byVrf[vrf];
      const reserveNo = (groups[vrf][0] && groups[vrf][0].reserve) || (prev && prev.reserve_no) || null;
      const next = nextLedgerWrite(vrf, id, groups[vrf], prev, reserveNo);
      if (ledgerUnchanged(prev, next)) return;
      writes.push(next);
    });
  }
  return writes;
}

/**
 * Stale-save guard (2026-11-01). Refuses a write that would put an
 * approved/Open/Closed/Cancelled VRF back to Requested or draft, or that was
 * based on an older revision than the stored record. Throws a 409
 * vrf_changed_elsewhere error the browser shows as "reload".
 */
function guardRecordWrite(existing, next, mode) {
  if (!existing || !next) return;
  let ref = null;
  if (next.kind === "reserve") ref = saveGuard.checkReserveWrite(existing.data, next.data);
  else if (next.kind === "ledger") ref = saveGuard.checkLedgerWrite(existing.data, next.data && next.data.rows, mode);
  if (ref) throw saveGuard.toError(ref);
}

function storedRev(existing) {
  if (!existing || !existing.data) return 0;
  const d = existing.data;
  let rev = saveGuard.revOf(d.rev);
  (Array.isArray(d.rows) ? d.rows : []).forEach((r) => {
    rev = Math.max(rev, saveGuard.revOf(r && r.rev));
  });
  return rev;
}

/** Stamp the next revision on a record (and on each ledger line). */
function bumpRev(next, existing) {
  const rev = storedRev(existing) + 1;
  const data = Object.assign({}, next.data, { rev });
  if (next.kind === "ledger" && Array.isArray(data.rows)) {
    data.rows = data.rows.map((r) => (r && typeof r === "object" ? Object.assign({}, r, { rev }) : r));
  }
  return Object.assign({}, next, { data });
}

async function writeRecord(row, exists, expectUpdatedAt) {
  await require("./cancel-guard").guardCancelWrite(row, { readRecord });
  /* Liquidation proof: refuses a write that newly sets a VRF Liquidated
     without receipts / after-fueling photo (see liquidation-guard.js). */
  await guardLiquidationWrite(row, {
    readRecord,
    listPhotoMeta,
    getDoc: (collection, id) => fetchDoc(collection, id),
  });
  if (exists) {
    const cas = expectUpdatedAt ? `&updated_at=eq.${encodeURIComponent(expectUpdatedAt)}` : "";
    const out = await rest({
      method: "PATCH",
      path: "/rest/v1/motorpool_records",
      query: `id=eq.${encodeURIComponent(row.id)}${cas}`,
      prefer: cas ? "return=representation" : "return=minimal",
      body: {
        data: row.data,
        live: row.live,
        vrf_no: row.vrf_no,
        reserve_no: row.reserve_no,
        year: row.year,
        month: row.month,
      },
    });
    if (cas && Array.isArray(out) && out.length === 0) {
      /* Someone else wrote this record between our read and this write. */
      throw saveGuard.toError({
        code: saveGuard.CODE,
        reason: "updated_at",
        vrf: row.vrf_no || "",
        message: saveGuard.message(row.vrf_no || "", ""),
      });
    }
    return;
  }
  await rest({
    method: "POST",
    path: "/rest/v1/motorpool_records",
    prefer: "return=minimal",
    body: row,
  });
}

async function upsertReserveRecord(row, year) {
  if (!row || row.no == null || String(row.no) === "") return { wrote: false };
  row = normalizeReserve(row);
  const existing = await readRecord("reserve:" + row.no);
  const next = nextReserveWrite(row, year, existing);
  if (!next) return { wrote: false };
  if (existing && sameStoredRecord(existing, next)) {
    return {
      wrote: false,
      id: next.id,
      data: next.data,
      reserveNo: next.reserve_no,
      vrfNo: next.vrf_no,
    };
  }
  guardRecordWrite(existing, next);
  const stamped = existing ? bumpRev(next, existing) : next;
  await writeRecord(stamped, !!existing, existing && existing.updated_at);
  return { wrote: true, id: stamped.id, data: stamped.data, reserveNo: stamped.reserve_no, vrfNo: stamped.vrf_no };
}

async function upsertLedgerRecord(vrf, month, rows, reserveNo) {
  const existing = await readRecord("ledger:" + vrf);
  const have = existing && existing.data && Array.isArray(existing.data.rows) ? existing.data.rows : [];
  /* Lines already posted stay as they are. A leftover Requested reserve-hold
     is not posted: replace it with the Open lines this approve carries. */
  if (have.length && !ledgerIsOnlyStaleHold(have)) return { wrote: false, ledgerLines: have.length };
  const next = nextLedgerWrite(vrf, month, rows, existing, reserveNo);
  if (ledgerUnchanged(existing, next)) return { wrote: false, ledgerLines: have.length };
  try {
    await writeRecord(next, !!existing);
  } catch (err) {
    if (!existing && isDuplicate(err)) return { wrote: false, ledgerLines: (rows || []).length };
    throw err;
  }
  return { wrote: true, ledgerLines: (rows || []).length, id: next.id };
}

async function upsertBlobRows(collection, id, data) {
  if (collection !== "reserves" && collection !== "ledger") return;
  const filter =
    collection === "reserves"
      ? "kind=eq.reserve&year=eq." + encodeURIComponent(id)
      : "kind=eq.ledger&month=eq." + encodeURIComponent(id);
  const existing = await listRecordPage(filter);
  const writes = planCollectionWrites(collection, id, data, existing);
  for (let i = 0; i < writes.length; i++) {
    const row = writes[i];
    const prev = existing.find((rec) => rec && rec.id === row.id) || null;
    guardRecordWrite(prev, row);
    await writeRecord(prev ? bumpRev(row, prev) : row, !!prev, prev && prev.updated_at);
  }
}

function approveReserveFilter(key) {
  const no = encodeURIComponent(String(key.no));
  if (key.kind === "reserve") return "kind=eq.reserve&reserve_no=eq." + no;
  return "kind=eq.reserve&vrf_no=eq." + no;
}

function unionRecords(left, right) {
  const byId = {};
  (left || []).concat(right || []).forEach((rec) => {
    if (rec && rec.id) byId[rec.id] = rec;
  });
  return Object.keys(byId).map((id) => byId[id]);
}

async function queryReserves(key) {
  if (!key) return [];
  if (key.kind === "reserve") return listRecordPage(approveReserveFilter(key));
  const byVrf = await listRecordPage(approveReserveFilter(key));
  if (byVrf.length || !key.bareNumber) return byVrf;
  return listRecordPage("kind=eq.reserve&reserve_no=eq." + encodeURIComponent(String(key.no)));
}

function monthFromReserve(rec) {
  const date = rec && rec.data && rec.data.date;
  const match = /^(\d{4})-(\d{2})/.exec(String(date || ""));
  return match ? match[1] + "-" + match[2] : null;
}

/**
 * The one reserve (plus any other reserve that claims the same VRF) and the
 * one ledger row. Approving must not download the rest of the year.
 */
async function readApproveSlice(key) {
  if (!key) return null;
  let primary = false;
  try {
    primary = await recordsPrimary();
  } catch (err) {
    if (isMissingRelation(err)) return null;
    throw err;
  }
  if (!primary) return null;

  let reserveRecs = await queryReserves(key);
  let vrf = key.kind === "vrf" ? String(key.no) : "";
  if (!vrf && reserveRecs.length === 1) {
    vrf = String(reserveRecs[0].vrf_no || (reserveRecs[0].data && reserveRecs[0].data.vrfNo) || "");
  }
  if (vrf && key.kind === "reserve") {
    const claimants = await queryReserves({ kind: "vrf", no: vrf, bareNumber: false });
    reserveRecs = unionRecords(reserveRecs, claimants);
  }
  const ledgerRec = vrf ? await readRecord("ledger:" + vrf) : null;
  const ledgerRows =
    ledgerRec && ledgerRec.data && Array.isArray(ledgerRec.data.rows) ? ledgerRec.data.rows : [];
  const month = (ledgerRec && ledgerRec.month) || monthFromReserve(reserveRecs[0]);
  const [vehiclesRec, partsRec] = await Promise.all([
    fetchDoc("master", "vehicles"),
    fetchDoc("master", "parts"),
  ]);
  const ledgerByMonth = {};
  if (month) ledgerByMonth[month] = ledgerRows.slice();
  return {
    reserves: reserveRecs.map((rec) => rec && rec.data).filter(Boolean),
    ledgerRows: ledgerRows.slice(),
    ledgerByMonth,
    ledgerMonths: month ? [month] : [],
    ledgerIndexDirty: false,
    vehicles: (vehiclesRec && vehiclesRec.data) || { rows: [] },
    parts: (partsRec && partsRec.data) || { rows: [] },
    records: true,
  };
}

async function allocWsNo(count) {
  const n = Number(count) > 0 ? Math.floor(Number(count)) : 1;
  try {
    return await rest({
      method: "POST",
      path: "/rest/v1/rpc/motorpool_alloc_ws_no",
      body: { p_count: n },
    });
  } catch (err) {
    if (isMissingRpc(err)) err.code = "missing_rpc";
    throw err;
  }
}

async function allocSlipNo(series, count) {
  const n = Number(count) > 0 ? Math.floor(Number(count)) : 1;
  try {
    return await rest({
      method: "POST",
      path: "/rest/v1/rpc/motorpool_alloc_slip_no",
      body: { p_series: String(series || ""), p_count: n },
    });
  } catch (err) {
    if (isMissingRpc(err)) err.code = "missing_rpc";
    throw err;
  }
}

/**
 * The reserve document and the ledger lines for one VRF, used to decide
 * whether a fuel-reserve approval still needs a slip number. A number
 * already stored here is kept.
 */
async function slipPriors(reserveNo, vrf) {
  const out = { reserve: null, rows: [] };
  const no = String(reserveNo || "").trim();
  const num = String(vrf || "").trim();
  try {
    if (no) {
      const rec = await readRecord("reserve:" + no);
      if (rec && rec.data) out.reserve = rec.data;
    }
    if (num) {
      const led = await readRecord("ledger:" + num);
      if (led && led.data && Array.isArray(led.data.rows)) out.rows = led.data.rows.slice();
    }
  } catch (err) {
    if (!isMissingRelation(err)) throw err;
  }
  return out;
}

async function approveVrfRecord(spec) {
  try {
    return await rest({
      method: "POST",
      path: "/rest/v1/rpc/motorpool_approve_vrf",
      body: { p_spec: spec || {} },
    });
  } catch (err) {
    if (isMissingRpc(err)) {
      const missing = new Error((err && err.message) || "motorpool_approve_vrf is not installed");
      missing.code = "missing_rpc";
      missing.statusCode = err.statusCode || 404;
      throw missing;
    }
    throw err;
  }
}

async function putLedgerRecord(spec) {
  const vrf = String((spec && spec.vrf) || "").trim();
  const month = String((spec && spec.month) || "").trim();
  const rows = (spec && spec.rows) || [];
  if (!vrf || !month) {
    const err = new Error("VRF number and month are required");
    err.statusCode = 409;
    err.code = "vrf_mismatch";
    throw err;
  }
  return upsertLedgerRecord(vrf, month, rows, spec.reserveNo || null);
}

function ledgerWriteError(message) {
  const err = new Error(message);
  err.statusCode = 409;
  err.code = "vrf_mismatch";
  return err;
}

/**
 * One ledger row, addressed by VRF number. Replace writes the lines this save
 * carries. Append adds them to the lines already stored for that VRF, unless
 * those incoming lines are a liquidation and this VRF already has lines.
 * That second case replaces. VRF 6521 (2026-12-09) was liquidated twice from
 * a stale page: seed/append concatenated a second copy of the same fuel line.
 * An empty replace clears a month only while the stored row still says that
 * month, so a header move cannot wipe the lines it just wrote.
 */
async function saveLedgerVrf(spec) {
  const vrf = String((spec && spec.vrf) || "").trim();
  const month = String((spec && spec.month) || "").trim();
  const requested = spec && spec.mode === "append" ? "append" : "replace";
  let mode = requested;
  const incoming = normalizeLedgerRows(Array.isArray(spec && spec.rows) ? spec.rows : []);
  if (!vrf || !/^\d{4}-\d{2}$/.test(month)) throw ledgerWriteError("VRF number and month are required");
  incoming.forEach((row) => {
    if (!row || String(row.vrf) !== vrf) {
      throw ledgerWriteError(
        `Refusing to write VRF ${row && row.vrf} while saving VRF ${vrf}`
      );
    }
  });
  const existing = await readRecord("ledger:" + vrf);
  if (!incoming.length && mode === "replace") {
    if (!existing || String(existing.month || "") !== month) {
      return { ok: true, kind: "ledger", vrf, store: "records", wrote: false };
    }
    const cleared = nextLedgerWrite(vrf, month, [], existing, existing.reserve_no);
    await rest({
      method: "PATCH",
      path: "/rest/v1/motorpool_records",
      query:
        `id=eq.${encodeURIComponent(cleared.id)}` +
        `&month=eq.${encodeURIComponent(month)}`,
      prefer: "return=minimal",
      body: {
        data: cleared.data,
        live: cleared.live,
        vrf_no: cleared.vrf_no,
        reserve_no: cleared.reserve_no,
        year: cleared.year,
        month: cleared.month,
      },
    });
    return { ok: true, kind: "ledger", vrf, store: "records", wrote: true };
  }
  const have = existing && existing.data && Array.isArray(existing.data.rows) ? existing.data.rows : [];
  const keptWs = slipNo.readWsNo({ rows: have });
  if (keptWs) {
    have.forEach((row) => { if (row) row.wsNo = keptWs; });
    incoming.forEach((row) => { if (row) row.wsNo = keptWs; });
  }
  ["iwsNo", "rsNo", "frsNo"].forEach((field) => {
    let kept = "";
    have.forEach((row) => {
      if (!kept && row && row[field]) kept = String(row[field]);
    });
    if (!kept) return;
    have.forEach((row) => { if (row) row[field] = kept; });
    incoming.forEach((row) => { if (row) row[field] = kept; });
  });
  /* Guard with the mode the client asked for. A stale seed sends append and
     carries no current rev; switching the check to replace would refuse the
     correction the second liquidation is allowed to make. The stored rows
     are still the replacement, not a second copy. */
  mode = VrfLiquidation.ledgerLiquidationWriteMode(have, incoming, requested);
  const rows = mode === "append" ? have.concat(incoming) : incoming.slice();
  const reserveNo =
    (incoming[0] && incoming[0].reserve) || (existing && existing.reserve_no) || null;
  const next = nextLedgerWrite(vrf, month, rows, existing, reserveNo);
  if (ledgerUnchanged(existing, next)) {
    return { ok: true, kind: "ledger", vrf, store: "records", wrote: false, mode };
  }
  guardRecordWrite(existing, Object.assign({}, next, { data: Object.assign({}, next.data, { rows: incoming }) }), requested);
  const stamped = existing ? bumpRev(next, existing) : next;
  await writeRecord(stamped, !!existing, existing && existing.updated_at);
  if (spec && spec.ensureIndex) await ensureLedgerMonthIndexed(month);
  return { ok: true, kind: "ledger", vrf, store: "records", wrote: true, mode, rev: stamped.data.rev || 0 };
}

async function ensureLedgerMonthIndexed(month) {
  const row = await fetchDoc("ledger", "index");
  const data = (row && row.data) || { months: [] };
  const months = Array.isArray(data.months) ? data.months.slice() : [];
  if (months.indexOf(month) >= 0) return;
  months.push(month);
  months.sort();
  await setDoc("ledger", "index", { months });
}

async function putReserveRecord(spec) {
  if (!spec || !spec.reserve) return { wrote: false };
  const out = await upsertReserveRecord(spec.reserve, spec.year);
  if (!out || out.reserveNo == null || String(out.reserveNo) === "") return out || { wrote: false };
  return Object.assign(
    {
      ok: true,
      kind: "reserve",
      store: "records",
      reserve: out.data,
      reserveNo: String(out.reserveNo),
      vrfNo: out.vrfNo == null ? "" : String(out.vrfNo),
    },
    out
  );
}

async function putIssuedOnce(entry) {
  if (!entry || typeof entry !== "object") return { wrote: false };
  const no = String(entry.no || entry.vrf || "").trim();
  if (!no) return { wrote: false };
  const reserveNo = String(entry.reserveNo || "").trim();
  const id = "issued:" + no + "@" + (reserveNo || "number");
  const existing = await readRecord(id);
  if (existing) return { wrote: false };
  try {
    await writeRecord(
      {
        id,
        kind: "issued",
        reserve_no: reserveNo || null,
        vrf_no: no,
        live: false,
        year: null,
        month: null,
        data: entry,
      },
      false
    );
  } catch (err) {
    if (isDuplicate(err)) return { wrote: false };
    throw err;
  }
  return { wrote: true, id };
}

async function issueRecord(spec, build) {
  return rest({
    method: "POST",
    path: "/rest/v1/rpc/motorpool_issue_record",
    body: { p_spec: spec || {}, p_build: build == null ? "" : String(build) },
  });
}

async function listIds(collection) {
  const rows = await rest({
    method: "GET",
    path: "/rest/v1/motorpool_docs",
    query: `collection=eq.${encodeURIComponent(collection)}&select=id&order=id.asc`,
  });
  return (Array.isArray(rows) ? rows : [])
    .map((row) => String((row && row.id) || ""))
    .filter(Boolean);
}

/**
 * Names and sizes of pictures for one VRF or reserve.
 * The image itself is the JSON key `data` (a base64 data URL). This select
 * reads the other keys only, so the Approvals screen can list pictures
 * without downloading them.
 */
function photoMetaSelect() {
  return [
    "id",
    "vrf:data->>vrf",
    "idx:data->>idx",
    "caption:data->>caption",
    "kind:data->>kind",
    "linkKind:data->>linkKind",
    "url:data->>url",
    "w:data->>w",
    "h:data->>h",
    "bytes:data->>bytes",
    "mime:data->>mime",
    "by:data->>by",
    "at:data->>at",
    "link:data->>link",
    "thumb:data->>thumb",
    "role:data->>role",
    "fuelRole:data->>fuelRole",
  ].join(",");
}

/**
 * Photo ids are `vrf-{owner}__{n}` (same rule as photoKey in the page).
 * Keep the character class in step with that function.
 */
function photoIdPrefix(owner) {
  const safe = String(owner == null ? "" : owner).replace(/[^A-Za-z0-9_.~:@+-]/g, "_");
  return "vrf-" + safe + "__";
}

/** Exclusive upper bound so `id >= prefix AND id < upper` is that owner's photos. */
function photoIdUpper(prefix) {
  const last = String(prefix || "").charCodeAt(String(prefix || "").length - 1);
  if (!prefix || !Number.isFinite(last)) return String(prefix || "") + "\uffff";
  return String(prefix).slice(0, -1) + String.fromCharCode(last + 1);
}

/**
 * Lookup by primary key (collection, id). Filtering `data->>vrf` instead
 * seq-scans every photo and detoasts the image blobs (~144MB) before it
 * can return the three pictures on one VRF.
 */
function photoMetaQuery(owner) {
  const select = photoMetaSelect();
  const prefix = photoIdPrefix(owner);
  const upper = photoIdUpper(prefix);
  return (
    "collection=eq.photos" +
    "&id=gte." +
    encodeURIComponent(prefix) +
    "&id=lt." +
    encodeURIComponent(upper) +
    "&select=" +
    encodeURIComponent(select) +
    "&order=id.asc"
  );
}

function photoIdRangeQuery(owner) {
  const prefix = photoIdPrefix(owner);
  const upper = photoIdUpper(prefix);
  return (
    "&id=gte." +
    encodeURIComponent(prefix) +
    "&id=lt." +
    encodeURIComponent(upper)
  );
}

function photoMetaRow(row) {
  if (!row || typeof row !== "object") return null;
  const out = {};
  ["id", "vrf", "idx", "caption", "kind", "linkKind", "url", "w", "h", "bytes", "mime", "by", "at", "link", "thumb", "role", "fuelRole"].forEach(
    (key) => {
      if (row[key] != null && row[key] !== "") out[key] = row[key];
    }
  );
  return out.id ? out : null;
}

async function listPhotoData(ids, fit) {
  const name = fit === "print" ? "print" : "thumb";
  const clean = assertPhotoBatch(ids, name);
  if (!clean.length) return [];
  const rows = await rest({
    method: "GET",
    path: "/rest/v1/motorpool_docs",
    query: photoDataQuery(clean),
  });
  return (Array.isArray(rows) ? rows : [])
    .map((row) => {
      const raw = row && row.data != null ? String(row.data) : "";
      return { id: row && row.id, data: raw ? fitPhotoPayload(raw, name) : "" };
    })
    .filter((row) => row.id);
}

async function listPhotoMeta(owner) {
  const select = photoMetaSelect();
  if (select.split(",").indexOf("data") !== -1) {
    const err = new Error("photo meta must not select the image blob");
    err.statusCode = 500;
    throw err;
  }
  const rows = await rest({
    method: "GET",
    path: "/rest/v1/motorpool_docs",
    query: photoMetaQuery(owner),
  });
  return (Array.isArray(rows) ? rows : []).map(photoMetaRow).filter(Boolean);
}

/**
 * Write only when updated_at is still the value we just read.
 * The response is the new timestamp, not the document, so a large month
 * is not echoed back over the wire.
 */
async function setDocIfUpdatedAt(collection, id, data, updatedAt) {
  if ((await recordsPrimary()) && isYearOrMonth(collection, id)) {
    await upsertBlobRows(collection, id, data);
    return { updated_at: new Date().toISOString() };
  }
  const rows = await rest({
    method: "PATCH",
    path: "/rest/v1/motorpool_docs",
    query:
      `collection=eq.${encodeURIComponent(collection)}` +
      `&id=eq.${encodeURIComponent(id)}` +
      `&updated_at=eq.${encodeURIComponent(updatedAt)}` +
      "&select=updated_at",
    prefer: "return=representation",
    body: { data },
  });
  if (!Array.isArray(rows) || !rows.length) {
    const err = new Error("The workbook changed while this VRF was saving.");
    err.code = "conflict";
    err.statusCode = 409;
    throw err;
  }
  return rows[0];
}

async function setDoc(collection, id, data, { merge = false } = {}) {
  if ((await recordsPrimary()) && isYearOrMonth(collection, id)) {
    await upsertBlobRows(collection, id, data);
    const made = await docFromRecords(collection, id);
    return made || { collection, id, data, updated_at: new Date().toISOString() };
  }
  let payload = data;
  if (merge) {
    const existing = await getDoc(collection, id);
    payload = {
      ...(existing && existing.data && typeof existing.data === "object"
        ? existing.data
        : {}),
      ...data,
    };
  }
  const rows = await rest({
    method: "POST",
    path: "/rest/v1/motorpool_docs",
    query: "on_conflict=collection,id",
    prefer: "resolution=merge-duplicates,return=representation",
    body: {
      collection,
      id,
      data: payload,
    },
  });
  return Array.isArray(rows) ? rows[0] : rows;
}

async function deleteDoc(collection, id) {
  await rest({
    method: "DELETE",
    path: "/rest/v1/motorpool_docs",
    query: `collection=eq.${encodeURIComponent(collection)}&id=eq.${encodeURIComponent(id)}`,
  });
  return { ok: true };
}

async function listCollection(collection, filters) {
  const { listFilterQuery, rowMatchesFilters, normalizeListFilters } = require("./collections");
  const norm = normalizeListFilters(filters);
  let extra = listFilterQuery(filters);
  /* One VRF's pictures, by id. data->>vrf would read every photo blob. */
  if (
    collection === "photos" &&
    norm.length === 1 &&
    norm[0].field === "vrf" &&
    norm[0].op === "eq" &&
    norm[0].value
  ) {
    extra = photoIdRangeQuery(norm[0].value);
  }
  const rows = await rest({
    method: "GET",
    path: "/rest/v1/motorpool_docs",
    query: `collection=eq.${encodeURIComponent(collection)}&select=collection,id,data,updated_at&order=id.asc${extra}`,
  });
  const list = Array.isArray(rows) ? rows : [];
  const matched = extra ? list.filter((row) => rowMatchesFilters(row, filters)) : list;
  if (collection === "photos") return matched;
  return matched.map((row) => {
    if (!row || row.data == null) return row;
    return Object.assign({}, row, { data: slimDocData(collection, row.data) });
  });
}

async function acquireLock(collection, id, holder, ttlSeconds) {
  const json = await rest({
    method: "POST",
    path: "/rest/v1/rpc/acquire_motorpool_doc_lock",
    body: {
      p_collection: collection,
      p_id: id,
      p_holder: holder,
      p_ttl_seconds: ttlSeconds || 20,
    },
  });
  return json;
}

async function verifySupabasePassword(email, password) {
  const url = supabaseUrl();
  const key = anonKey();
  if (!url || !key) {
    const err = new Error("Supabase Auth is not configured");
    err.statusCode = 500;
    throw err;
  }
  const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: {
      apikey: key,
      "content-type": "application/json",
    },
    body: JSON.stringify({ email, password }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.error_description || json.msg || "Invalid credentials");
    err.statusCode = 401;
    throw err;
  }
  return json;
}

async function verifySupabaseJwt(accessToken) {
  const url = supabaseUrl();
  const key = anonKey();
  if (!url || !key || !accessToken) return null;
  const res = await fetch(`${url}/auth/v1/user`, {
    headers: {
      apikey: key,
      authorization: `Bearer ${accessToken}`,
    },
  });
  if (!res.ok) return null;
  return res.json();
}

async function fetchProfileWithUserJwt(userId, accessToken) {
  const url = supabaseUrl();
  const key = anonKey();
  if (!url || !key || !userId || !accessToken) return null;
  const res = await fetch(
    `${url}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=id,full_name,department,role`,
    {
      headers: {
        apikey: key,
        authorization: `Bearer ${accessToken}`,
        accept: "application/json",
      },
    }
  );
  if (!res.ok) return null;
  const rows = await res.json().catch(() => []);
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

async function getProfile(userId, accessToken) {
  if (!userId) return null;
  try {
    const rows = await rest({
      method: "GET",
      path: "/rest/v1/profiles",
      query: `id=eq.${encodeURIComponent(userId)}&select=id,full_name,department,role`,
    });
    if (Array.isArray(rows) && rows[0]) return rows[0];
  } catch {
    // Service role may be missing in Auth-only local tests; fall back to the user JWT.
  }
  return fetchProfileWithUserJwt(userId, accessToken);
}

module.exports = {
  acquireLock,
  readBootPack,
  allocWsNo,
  allocSlipNo,
  bumpRev,
  guardRecordWrite,
  anonKey,
  approveReserveFilter,
  approveVrfRecord,
  deleteDoc,
  fetchProfileWithUserJwt,
  getDoc,
  getProfile,
  isMissingRpc,
  isReloadPage,
  issueRecord,
  listCollection,
  listIds,
  listPhotoMeta,
  listPhotoData,
  photoIdPrefix,
  photoIdRangeQuery,
  photoIdUpper,
  photoMetaQuery,
  photoMetaRow,
  photoMetaSelect,
  planCollectionWrites,
  ledgerRowIsStaleHold,
  ledgerIsOnlyStaleHold,
  putIssuedOnce,
  putLedgerRecord,
  putReserveRecord,
  readApproveSlice,
  readRecord,
  saveLedgerVrf,
  recordsAvailable,
  recordsPrimary,
  readsRecordStore,
  rest,
  serviceRole,
  setDoc,
  setDocIfUpdatedAt,
  slipPriors,
  slimDocData,
  supabaseUrl,
  verifySupabaseJwt,
  verifySupabasePassword,
};
