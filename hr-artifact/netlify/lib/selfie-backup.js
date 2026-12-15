"use strict";

/**
 * Copy time-clock selfies from the private Supabase bucket hr-time-punches
 * into Netlify Blobs (a different provider). The blob key is the same path.
 * A row in hr_selfie_backups records that the path was copied, so the next
 * run skips it. Nothing is deleted on either side.
 *
 * Netlify injects the Blobs credentials inside a Function. No new env var.
 * If Blobs or Supabase is not available the run records that and copies nothing.
 */

const supabase = require("./supabase");

const BUCKET = "hr-time-punches";
const BLOB_STORE = "hr-time-punch-selfies";
const BATCH = 40;
const BUDGET_MS = 22000;

function str(v) {
  return v == null ? "" : String(v);
}

async function listPhotoPaths(rest) {
  const call = rest || supabase.rest.bind(supabase);
  const rows = await call({
    method: "GET",
    path: "/rest/v1/hr_time_punches",
    query: "select=photo_path&photo_path=not.is.null&photo_path=neq.&order=punched_at.asc&limit=10000",
  });
  const seen = {};
  const out = [];
  (Array.isArray(rows) ? rows : []).forEach(function (r) {
    const path = str(r && r.photo_path).trim();
    if (!path || seen[path]) return;
    seen[path] = true;
    out.push(path);
  });
  return out;
}

async function backedSet(rest) {
  const call = rest || supabase.rest.bind(supabase);
  const rows = await call({
    method: "GET",
    path: "/rest/v1/hr_selfie_backups",
    query: "select=photo_path&limit=10000",
  });
  const set = new Set();
  (Array.isArray(rows) ? rows : []).forEach(function (r) {
    const path = str(r && r.photo_path).trim();
    if (path) set.add(path);
  });
  return set;
}

async function markPath(path, bytes, rest) {
  const call = rest || supabase.rest.bind(supabase);
  await call({
    method: "POST",
    path: "/rest/v1/hr_selfie_backups",
    query: "on_conflict=photo_path",
    prefer: "resolution=ignore-duplicates,return=minimal",
    body: { photo_path: path, bytes: Number(bytes) || 0 },
  });
}

async function recordRun(row, rest) {
  const call = rest || supabase.rest.bind(supabase);
  await call({
    method: "POST",
    path: "/rest/v1/hr_selfie_backup_runs",
    prefer: "return=minimal",
    body: {
      copied: row.copied || 0,
      skipped: row.skipped || 0,
      total: row.total || 0,
      backed_up: row.backedUp || 0,
      note: str(row.note).slice(0, 300),
    },
  });
}

/**
 * deps: { rest, download(path)->Uint8Array|Buffer|null, blobs: { getMetadata, set }, now, budgetMs, batch }
 * blobs.set(key, bytes, { onlyIfNew: true }) -> { modified }
 * Never calls delete.
 */
async function backupBatch(deps) {
  deps = deps || {};
  const rest = deps.rest;
  const budget = deps.budgetMs == null ? BUDGET_MS : deps.budgetMs;
  const cap = deps.batch == null ? BATCH : deps.batch;
  const started = Date.now();
  let paths = [];
  let have = new Set();
  try {
    paths = await listPhotoPaths(rest);
    have = await backedSet(rest);
  } catch (err) {
    const note = "could not read selfies: " + str(err && err.message).slice(0, 180);
    try { await recordRun({ copied: 0, skipped: 0, total: 0, backedUp: 0, note: note }, rest); } catch (e) { /* ledger missing */ }
    return { ok: false, degraded: true, copied: 0, skipped: 0, total: 0, backedUp: 0, note: note };
  }
  const pending = paths.filter(function (p) { return !have.has(p); });
  let copied = 0;
  let skipped = 0;
  const blobs = deps.blobs;
  if (!blobs || typeof blobs.set !== "function") {
    const note = "Netlify Blobs is not available. Selfies stay in Supabase.";
    try { await recordRun({ copied: 0, skipped: 0, total: paths.length, backedUp: have.size, note: note }, rest); } catch (e) { /* ignore */ }
    return { ok: false, degraded: true, copied: 0, skipped: 0, total: paths.length, backedUp: have.size, note: note };
  }
  for (let i = 0; i < pending.length && copied + skipped < cap; i++) {
    if (Date.now() - started > budget) break;
    const path = pending[i];
    try {
      let exists = false;
      if (typeof blobs.getMetadata === "function") {
        const meta = await blobs.getMetadata(path);
        exists = !!meta;
      }
      if (exists) {
        await markPath(path, 0, rest);
        have.add(path);
        skipped += 1;
        continue;
      }
      const bytes = await deps.download(path);
      if (!bytes) {
        skipped += 1;
        continue;
      }
      const put = await blobs.set(path, bytes, { onlyIfNew: true });
      const len = bytes.length || bytes.byteLength || 0;
      await markPath(path, len, rest);
      have.add(path);
      if (put && put.modified === false) skipped += 1;
      else copied += 1;
    } catch (err) {
      skipped += 1;
    }
  }
  const note = "";
  try {
    await recordRun({
      copied: copied,
      skipped: skipped,
      total: paths.length,
      backedUp: have.size,
      note: note,
    }, rest);
  } catch (e) { /* status row is optional */ }
  return {
    ok: true,
    degraded: false,
    copied: copied,
    skipped: skipped,
    total: paths.length,
    backedUp: have.size,
    remaining: Math.max(0, pending.length - copied - skipped),
  };
}

async function readStatus(rest) {
  const call = rest || supabase.rest.bind(supabase);
  try {
    const [paths, backed, runs] = await Promise.all([
      listPhotoPaths(call),
      backedSet(call),
      call({
        method: "GET",
        path: "/rest/v1/hr_selfie_backup_runs",
        query: "select=at,copied,note&order=id.desc&limit=1",
      }),
    ]);
    const last = Array.isArray(runs) && runs[0] ? runs[0] : null;
    return {
      ok: true,
      configured: true,
      degraded: false,
      lastAt: last && last.at ? last.at : null,
      lastCopied: last ? Number(last.copied) || 0 : 0,
      note: last ? str(last.note) : "",
      backedUp: backed.size,
      total: paths.length,
    };
  } catch (err) {
    return {
      ok: false,
      configured: false,
      degraded: true,
      lastAt: null,
      backedUp: 0,
      total: 0,
      note: str(err && err.message).slice(0, 180),
    };
  }
}

function openBlobStore() {
  try {
    const { getStore } = require("@netlify/blobs");
    return getStore(BLOB_STORE);
  } catch (e) {
    return null;
  }
}

async function downloadPhoto(path) {
  const url = supabase.supabaseUrl();
  const key = supabase.serviceRole();
  if (!url || !key) return null;
  const res = await fetch(url + "/storage/v1/object/" + BUCKET + "/" + path.split("/").map(encodeURIComponent).join("/"), {
    headers: { apikey: key, authorization: "Bearer " + key },
  });
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  return buf.length ? buf : null;
}

async function runScheduled() {
  const blobs = openBlobStore();
  return backupBatch({
    download: downloadPhoto,
    blobs: blobs,
  });
}

module.exports = {
  BATCH,
  BLOB_STORE,
  BUCKET,
  BUDGET_MS,
  backupBatch,
  backedSet,
  downloadPhoto,
  listPhotoPaths,
  markPath,
  openBlobStore,
  readStatus,
  recordRun,
  runScheduled,
};
