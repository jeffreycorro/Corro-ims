"use strict";

/**
 * Everything the page needs to open, in one answer (2026-12-31).
 *
 * Opening used to be about 65 calls, one for each list and each month. Each
 * call goes Cebu, Ohio, Mumbai and back, so it took some 20 seconds. Here the
 * lists are read side by side, next to each other on the server.
 *
 * docs["ledger/2026-10"] and the others hold exactly what op "get" gives as
 * data for that path, or null when there is no such document. The same
 * builders make both (supabase.js), so the two cannot drift apart.
 */

const zlib = require("zlib");

const OPS = ["receipts", "breakdowns", "mechanic", "tasks", "photoindex", "papers"];
const WANTED = [
  "master/vehicles", "master/parts", "master/suppliers", "master/projects", "master/drivers", "master/worktypes", "master/items",
  "fuel/purchases", "fuel/withdrawals",
  "config/app", "config/requesters", "config/esigs", "config/vrf-audit",
  "reserves/index", "ledger/index",
].concat(OPS.map((id) => "ops/" + id));

const PAGE = 500;

/* Pages of one kind, asked for together. Null when the pages do not fit
   together (the database gave less than a full page before the last one):
   the caller then uses the old way instead of showing a list with a hole. */
async function readKind(rest, kind, together) {
  const byId = new Map();
  for (let start = 0; start < 40; start += together) {
    const pages = await Promise.all(Array.from({ length: together }, (_, i) => rest({
      method: "GET",
      path: "/rest/v1/motorpool_records",
      query: `kind=eq.${kind}&select=id,kind,reserve_no,vrf_no,live,year,month,data,updated_at&order=id.asc&limit=${PAGE}&offset=${(start + i) * PAGE}`,
    })));
    let ended = false;
    for (const page of pages) {
      const rows = Array.isArray(page) ? page : [];
      if (ended && rows.length) return null;
      rows.forEach((row) => byId.set(row.id, row));
      if (rows.length < PAGE) ended = true;
    }
    if (ended) return Array.from(byId.values());
  }
  return null;
}

async function bootPack({ rest, build, staff }) {
  const docsOf = (query) => rest({ method: "GET", path: "/rest/v1/motorpool_docs", query: query + "&select=collection,id,data,updated_at" });
  const [ledger, reserves, issued, lists, months, ops, years, people] = await Promise.all([
    readKind(rest, "ledger", 6),
    readKind(rest, "reserve", 2),
    readKind(rest, "issued", 2),
    docsOf("collection=in.(master,fuel,config)"),
    docsOf("collection=eq.ledger"),
    docsOf(`collection=eq.ops&id=in.(${OPS.join(",")})`),
    /* The year document is a 9 MB leftover. The records hold the reserves, so only names and the index are read. */
    Promise.all([
      rest({ method: "GET", path: "/rest/v1/motorpool_docs", query: "collection=eq.reserves&select=id" }),
      docsOf("collection=eq.reserves&id=eq.index"),
    ]),
    staff ? staff().catch((e) => { console.warn("[boot] staff list", e && e.message); return null; }) : null,
  ]);
  if (!ledger || !reserves || !issued || !reserves.length) return null;

  const byPath = {};
  [lists, months, ops, years[1]].forEach((rows) => (rows || []).forEach((row) => { byPath[row.collection + "/" + row.id] = row; }));
  const docs = {};
  WANTED.forEach((path) => { docs[path] = byPath[path] ? byPath[path].data : null; });
  docs["config/issued"] = build.issued(byPath["config/issued"], issued).data;

  const group = (rows, key) => {
    const out = {};
    rows.forEach((row) => { const k = String(row[key] || ""); (out[k] = out[k] || []).push(row); });
    return out;
  };
  const recMonths = group(ledger, "month");
  const recYears = group(reserves, "year");
  const ledgerIds = (months || []).map((row) => String(row.id)).sort();
  const reserveIds = (years[0] || []).map((row) => String(row.id)).sort();
  const indexed = (path, key) => ((docs[path] && docs[path][key]) || []).map(String);
  new Set(ledgerIds.concat(Object.keys(recMonths), indexed("ledger/index", "months"))).forEach((id) => {
    if (/^\d{4}-\d{2}$/.test(id)) docs["ledger/" + id] = build.month(id, recMonths[id] || [], byPath["ledger/" + id] || null).data;
  });
  new Set(reserveIds.concat(Object.keys(recYears), indexed("reserves/index", "years"))).forEach((id) => {
    if (/^\d{4}$/.test(id)) docs["reserves/" + id] = build.year(id, recYears[id] || []).data;
  });
  return { docs, ids: { ledger: ledgerIds, reserves: reserveIds }, staff: people || null };
}

/* A function's answer may be 6 MB at most, and the workbook is near that as plain text. */
function zipped(handler) {
  return async (event, context) => {
    const out = await handler(event, context);
    const accepts = String((event.headers && (event.headers["accept-encoding"] || event.headers["Accept-Encoding"])) || "");
    if (!out || typeof out.body !== "string" || out.isBase64Encoded || out.body.length < 200000 || !/\bgzip\b/.test(accepts)) return out;
    return Object.assign({}, out, {
      headers: Object.assign({}, out.headers, { "content-encoding": "gzip", vary: "accept-encoding" }),
      body: zlib.gzipSync(out.body, { level: 5 }).toString("base64"),
      isBase64Encoded: true,
    });
  };
}

module.exports = { WANTED, bootPack, readKind, zipped };
