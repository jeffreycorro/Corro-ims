"use strict";

/**
 * Fuel Purchase Slips (FPS-####), 2026-12-09 — see public/fuel-slip.js for why.
 *
 * Staff (signed in):
 *   GET  ?vrf=6501                  the slip of that VRF (or slip:null)
 *   GET  ?no=FPS-0001&print=1       the slip as one printable page (phone or paper at the station)
 *   POST { action:"make", vrf }     make the slip of an APPROVED station fuel VRF (a site VRF paid by P.O., or Motorpool's
 *                                   own FUEL-STN VRF) that nothing else pays: no live ORF out, no Petty Cash / GCash voucher
 *                                   naming it (web app mp_paid), no voucher no. on it. One slip per VRF: a second call
 *                                   returns the same slip. Then closes a site VRF's PSRF lines in the web app (mp_slip).
 *   POST { action:"settle", vrf }   retry closing the PSRF lines when the web app did not answer the first time.
 * Finance (the company portal, header X-Cash-Link-Secret = CASH_LINK_SECRET, the same key as cash-link.js):
 *   GET  ?view=list&days=60         slips with their liquidation (actual liters / amount, receipts) and booked Bill
 *   GET  ?view=files&vrf=6501       every attachment for the Bill: receipts, then the VRF's photos (one listing)
 *   GET  ?view=file&vrf=6501&id=…   one of them, print-fitted bytes (one per call keeps each answer small)
 *   POST { action:"booked", no, billId, billNo, amount, by }   the Bill was made — shown on the slip
 *   POST { action:"over-ok", no, by, note }                    Jeffrey's OK on a liquidation over the slip
 *
 * Slips are motorpool_docs rows ops/fuel-slip-<vrf>; the counter is config/fps-counter (compare-and-set).
 */

const { json, requireSession, safeEqual } = require("../lib/session");
const sb = require("../lib/supabase");
const { resolveApprover } = require("../lib/approvers");
const FS = require("../../public/fuel-slip.js");
const VO = require("../../public/vrf-orf.js");

const COUNTER = "fps-counter";
const slipId = (vrf) => "fuel-slip-" + String(vrf);
function cleanVrf(v) { const s = String(v == null ? "" : v).trim(); return /^\d{3,6}$/.test(s) ? s : ""; }
function cleanText(v, n) { return String(v == null ? "" : v).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n || 120); }
function err(status, message) { const e = new Error(message); e.statusCode = status; return e; }
function manilaNow() { return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 19); }

function linkSecret() { return String(process.env.CASH_LINK_SECRET || "").trim(); }
function linkProvided(event) {
  const h = (event && event.headers) || {};
  for (const k of Object.keys(h)) if (k.toLowerCase() === "x-cash-link-secret") return String(h[k] || "").trim();
  return "";
}

async function readSlip(io, vrf) {
  const rec = await io.getDoc("ops", slipId(vrf)).catch(() => null);
  return rec && rec.data ? { data: rec.data, updated_at: rec.updated_at || null } : null;
}

/* next FPS number: compare-and-set on config/fps-counter, so two approvals never share one */
async function nextNo(io) {
  for (let i = 0; i < 10; i++) {
    const rec = await io.getDoc("config", COUNTER).catch(() => null);
    const seq = (rec && rec.data && Number(rec.data.seq)) || 0;
    const data = { seq: seq + 1 };
    if (rec && rec.updated_at) {
      try { await io.setDocIfUpdatedAt("config", COUNTER, data, rec.updated_at); return FS.formatNo(seq + 1); }
      catch (e) { if (e && (e.code === "conflict" || e.statusCode === 409)) continue; throw e; }
    }
    await io.setDoc("config", COUNTER, data);
    return FS.formatNo(seq + 1);
  }
  throw err(409, "Could not assign a slip number. Try again.");
}

async function approvedReserve(io, vrf) {
  const slice = await io.readApproveSlice({ kind: "vrf", no: vrf, bareNumber: false });
  const list = (slice && slice.reserves) || [];
  const r = list.find((x) => x && String(x.vrfNo || "") === vrf) || list[0] || null;
  return { reserve: r, vehicles: ((slice && slice.vehicles && slice.vehicles.rows) || []), ledgerRows: (slice && slice.ledgerRows) || [] };
}

/* the station price the web app's P.O. forms used (QuickBooks station bills, FUEL PRICES tab) when the request has none */
async function priceHint(deps, reserve, station, by) {
  try {
    const call = deps.callWebapp || require("./site-vrf").callWebapp;
    const lines = (reserve.draftLines || []).filter((l) => l && FS.isFuelCat(l.cat))
      .map((l) => ({ item: l.item || l.cat, liters: Number(l.liters) || Number(l.qty) || 0, unit: "liters", price: 0 }));
    const p = await call("mp_pof_preview", [[], [], station, { no: String(reserve.vrfNo || ""), lines }], by, deps);
    const l = ((p && p.lines) || []).find((x) => Number(x.price) > 0);
    return l ? Number(l.price) : 0;
  } catch (e) { return 0; }
}

/* the site's PSRF lines: approved and closed as "FUEL SLIP FPS-…" in the web app (Motorpool Link.js mp_slip) */
async function settleSite(deps, slip, reserve, by) {
  const site = reserve && reserve.site;
  if (!site || !Array.isArray(site.rows) || !site.rows.length) return { skipped: "not a site request" };
  const call = deps.callWebapp || require("./site-vrf").callWebapp;
  return call("mp_slip", [site.rows, site.qtys || [], slip.no, slip.station, slip.vrf,
    { liters: slip.liters, price: slip.price, ceiling: slip.ceiling, project: slip.project, approvedBy: slip.approvedBy }], by, deps);
}

/* Is this VRF already paid another way? (Jeffrey, 9 Dec 2026: "yes all station fuel VRFs with the check", "there are no
   payments made in relation to motorpool without a vrf".) A live ORF out, a Petty Cash / GCash voucher naming the VRF in
   the web app, or a voucher no. on the request or its liquidation. Answers { vrf: ["ORF ORF-0712 (Cash)", …] }.
   The web app's answer is required: when it cannot be read, this throws, and no slip or Bill goes ahead. */
async function paidElsewhere(io, deps, items, by) {
  const out = {};
  if (!items.length) return out;
  items.forEach((it) => { out[it.vrf] = []; });
  const call = deps.callWebapp || require("./site-vrf").callWebapp;
  await Promise.all(items.map(async (it) => {
    const orf = await io.getDoc("ops", "vrf-orf-" + it.vrf).catch(() => null);
    if (!(orf && orf.data && orf.data.orfNo)) return;
    let st = null;
    try { const res = await call("mp_orfs", [[orf.data.orfNo]], by, deps); st = (res && res[String(orf.data.orfNo).toUpperCase()]) || null; } catch (e) { st = null; }
    if (!st || !VO.dead(st.status)) out[it.vrf].push("ORF " + orf.data.orfNo + (orf.data.payBy ? " (" + orf.data.payBy + ")" : ""));
  }));
  const paid = await call("mp_paid", [items.map((it) => it.vrf)], by, deps);
  const byVrf = (paid && paid.byVrf) || {};
  items.forEach((it) => {
    (byVrf[it.vrf] || []).forEach((v) => out[it.vrf].push((v.fund || "Voucher") + " " + v.no));
    (it.vouchers || []).forEach((no) => { if (no && !out[it.vrf].some((x) => x.indexOf(no) >= 0)) out[it.vrf].push("voucher " + no); });
  });
  return out;
}

async function makeSlip(io, deps, vrf, by) {
  const have = await readSlip(io, vrf);
  if (have) return { slip: have.data, made: false };
  const { reserve, vehicles } = await approvedReserve(io, vrf);
  if (!reserve) throw err(404, "VRF " + vrf + " was not found.");
  if (String(reserve.status || "") !== "Approved" && !reserve.liquidatedAt) throw err(409, "VRF " + vrf + " is not approved yet — the slip comes with the approval.");
  if (!resolveApprover(reserve.approvedBy).ok) throw err(409, "VRF " + vrf + " carries no approval by Jeffrey or Carmel.");
  if (!FS.isStation(reserve)) throw err(400, "VRF " + vrf + " is not station fuel — no purchase slip.");
  let other;
  try { other = await paidElsewhere(io, deps, [{ vrf, vouchers: [reserve.voucherNo] }], by); }
  catch (e) { throw err(503, "Could not check the cash desks for VRF " + vrf + " (" + cleanText(e && e.message, 120) + "). Nothing was made — try again."); }
  if (other[vrf].length) throw err(409, "VRF " + vrf + " is already paid by " + other[vrf].join(", ") + " — no purchase slip, so it is not paid twice.");
  const station = FS.stationOf(reserve);
  let hint = 0;
  const probe = FS.buildSlip(reserve, vehicles, {});
  if (!(probe.price > 0) && station) hint = await priceHint(deps, reserve, station, by);
  const no = await nextNo(io);
  const slip = FS.buildSlip(reserve, vehicles, { no, date: manilaNow().slice(0, 10), priceHint: hint, priceFrom: "QuickBooks station price" });
  slip.madeBy = by; slip.madeAt = manilaNow();
  /* a second approval racing this one: keep the first slip, the number just made stays unused (logged on the slip) */
  const again = await readSlip(io, vrf);
  if (again) return { slip: again.data, made: false };
  await io.setDoc("ops", slipId(vrf), slip);
  return { slip, made: true, reserve };
}

async function saveSlip(io, vrf, patch) {
  const have = await readSlip(io, vrf);
  if (!have) throw err(404, "No slip for VRF " + vrf + ".");
  const next = Object.assign({}, have.data, patch);
  if (have.updated_at) await io.setDocIfUpdatedAt("ops", slipId(vrf), next, have.updated_at);
  else await io.setDoc("ops", slipId(vrf), next);
  return next;
}

/* ----------------------------------------------------------------------------- liquidation, for Finance */

function liqOf(rows) {
  const live = (rows || []).filter((r) => r && !r.notBought && String(r.src || "") !== "reserve-hold");
  const stamped = live.filter((r) => r.liq && r.liq.at);
  if (!stamped.length) return null;
  const fuel = stamped.filter((r) => FS.isFuelCat(r.cat));
  const lit = fuel.reduce((n, r) => n + (/^lit/i.test(String(r.unit || "")) ? Number(r.qty) || 0 : Number(r.liters) || Number(r.qty) || 0), 0);
  const amount = stamped.reduce((n, r) => n + (Number(r.total) || (Number(r.qty) || 0) * (Number(r.price) || 0)), 0);
  const liq = stamped[0].liq || {};
  const proof = liq.proof || {};
  return {
    at: String(liq.at || ""), by: String(liq.by || ""), date: String(proof.date || "").slice(0, 10),
    liters: Math.round(lit * 100) / 100, amount: Math.round(amount * 100) / 100,
    price: lit > 0 ? Math.round(amount / lit * 100) / 100 : 0,
    voucherNo: String(liq.voucherNo || ""), note: cleanText(liq.note, 200),
    variancePending: !!liq.variancePending,
    lines: stamped.map((r) => ({ item: String(r.item || r.cat || ""), qty: Number(r.qty) || 0, unit: String(r.unit || ""), price: Number(r.price) || 0, total: Number(r.total) || 0 })),
  };
}

async function ledgerFor(io, vrfs) {
  const out = {};
  if (!vrfs.length) return out;
  const ids = vrfs.map((v) => "ledger:" + v);
  const rows = await io.rest({ method: "GET", path: "/rest/v1/motorpool_records",
    query: "id=in.(" + ids.map((x) => encodeURIComponent('"' + x + '"')).join(",") + ")&select=id,data" });
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    const v = String(row.id || "").replace(/^ledger:/, "");
    out[v] = (row.data && Array.isArray(row.data.rows)) ? row.data.rows : [];
  });
  return out;
}

async function listSlips(io, days, deps, by) {
  const ids = (await io.listIds("ops")).filter((id) => /^fuel-slip-\d+$/.test(id));
  const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const docs = await Promise.all(ids.map((id) => io.getDoc("ops", id).catch(() => null)));
  const slips = docs.map((d) => d && d.data).filter((s) => s && s.no && String(s.date || "9999") >= since);
  const ledger = await ledgerFor(io, slips.map((s) => s.vrf));
  const metas = await Promise.all(slips.map((s) => io.listPhotoMeta("LIQ-" + s.vrf).catch(() => [])));
  const rows = slips.map((s, i) => {
    const liq = liqOf(ledger[s.vrf]);
    const receipts = (metas[i] || []).map((m) => ({ id: m.id, kind: m.kind || "photo", url: m.url || "", mime: m.mime || "", caption: cleanText(m.caption, 160) }));
    return Object.assign({}, s, { liq, receipts, check: liq ? FS.limit(s, liq) : null });
  });
  /* before any Bill: the same "paid another way" check as at the slip, for each liquidated slip not booked yet
     (an ORF or a voucher may have come after the slip). A failed check is passed on, and the portal makes no Bill. */
  const due = rows.filter((s) => s.liq && !(s.bill && s.bill.id));
  if (due.length) {
    try {
      const other = await paidElsewhere(io, deps || {}, due.map((s) => ({ vrf: s.vrf, vouchers: [s.liq.voucherNo] })), by || "Finance");
      due.forEach((s) => { s.paidElsewhere = other[s.vrf] || []; });
    } catch (e) { due.forEach((s) => { s.paidCheckError = cleanText(e && e.message, 200) || "the cash desks could not be read"; }); }
  }
  return rows.sort((a, b) => FS.seqOf(b.no) - FS.seqOf(a.no));
}

/* every picture / PDF that goes on the QuickBooks Bill (Jeffrey, 9 Dec 2026: "it will include all attachments in QBO, right?"):
   the liquidation receipts (LIQ-<vrf>) first, then the VRF's own photos (gauge, odometer) under the VRF no. and RSV-<no>.
   RSV and VRF copies are the same bytes, so a picture is listed once. Links (cash-desk Drive files) cannot be attached:
   they come back as url for the Bill memo. */
function ownersOf(slip) {
  return ["LIQ-" + slip.vrf, String(slip.vrf)].concat(slip.reserve ? ["RSV-" + slip.reserve] : []);
}
async function fileList(io, slip) {
  const owners = ownersOf(slip);
  const metas = await Promise.all(owners.map((o) => io.listPhotoMeta(o).catch(() => [])));
  const seen = new Set(), out = [];
  metas.forEach((list, i) => (list || []).forEach((m) => {
    if (!m || !m.id) return;
    const fp = m.url ? "url:" + m.url : [m.bytes || "", m.w || "", m.h || "", m.caption || ""].join("|");
    if (seen.has(m.id) || (fp !== "|||" && seen.has(fp))) return;
    seen.add(m.id); if (fp !== "|||") seen.add(fp);
    out.push({ id: m.id, role: i === 0 ? "receipt" : "request", kind: m.kind || "photo", mime: m.mime || "",
      caption: cleanText(m.caption, 160), url: m.url || "", at: m.at || "" });
  }));
  return out;
}
async function oneFile(io, slip, id) {
  const ok = ownersOf(slip).some((o) => String(id).indexOf(io.photoIdPrefix ? io.photoIdPrefix(o) : "vrf-" + o + "__") === 0);
  if (!ok) throw err(403, "That file is not on VRF " + slip.vrf + ".");
  const data = await io.listPhotoData([id], "print");
  const raw = String((data[0] && data[0].data) || "");
  const m = /^data:([^;,]+);base64,(.*)$/.exec(raw);
  if (!m) throw err(404, "That file has no stored bytes (a link, or moved).");
  return { id, mime: m[1], b64: m[2] };
}

/* ----------------------------------------------------------------------------- handler */

function createHandler(deps) {
  deps = deps || {};
  const io = deps.io || sb;
  return async function handler(event) {
    try {
      if (event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
      const q = event.queryStringParameters || {};
      const linked = !!linkProvided(event);
      if (linked) {
        const expected = deps.secret != null ? String(deps.secret) : linkSecret();
        if (!expected) return json(503, { error: "The link is not configured.", code: "not_configured" });
        if (!safeEqual(linkProvided(event), expected)) return json(401, { error: "Unauthorized", code: "unauthorized" });
        if (event.httpMethod === "GET") {
          if (q.view === "files" || q.view === "file") {
            const vrf = cleanVrf(q.vrf);
            const have = vrf ? await readSlip(io, vrf) : null;
            if (!have) return json(404, { error: "No slip for that VRF." });
            if (q.view === "file") return json(200, Object.assign({ ok: true }, await oneFile(io, have.data, String(q.id || ""))));
            return json(200, { ok: true, vrf, files: await fileList(io, have.data) });
          }
          return json(200, { ok: true, slips: await listSlips(io, Math.max(1, Math.min(400, Number(q.days) || 60)), deps, "Finance") });
        }
        if (event.httpMethod === "POST") {
          let body = {};
          try { body = JSON.parse(event.body || "{}"); } catch (e) { return json(400, { error: "Expected JSON" }); }
          const vrf = cleanVrf(body.vrf) || cleanVrf(String(body.vrfNo || ""));
          const have = vrf ? await readSlip(io, vrf) : null;
          if (!have || (body.no && String(have.data.no) !== String(body.no))) return json(404, { error: "That slip was not found." });
          if (body.action === "booked") {
            const bill = { id: cleanText(body.billId, 30), no: cleanText(body.billNo, 40), amount: Number(body.amount) || 0, by: cleanText(body.by, 60), at: manilaNow() };
            if (!bill.id) return json(400, { error: "Which Bill?" });
            if (have.data.bill && have.data.bill.id && have.data.bill.id !== bill.id) return json(409, { error: have.data.no + " is already booked as Bill " + have.data.bill.no + "." });
            return json(200, { ok: true, slip: await saveSlip(io, vrf, { bill }) });
          }
          if (body.action === "over-ok") {
            const who = resolveApprover(body.by);
            if (!who.ok || !/jeffrey/i.test(who.name)) return json(403, { error: "Only Jeffrey approves a liquidation over the slip." });
            return json(200, { ok: true, slip: await saveSlip(io, vrf, { overOk: { by: who.name, at: manilaNow(), note: cleanText(body.note, 200) } }) });
          }
          return json(400, { error: "Unknown action" });
        }
        return json(405, { error: "Method not allowed" });
      }

      const session = deps.session || requireSession(event);
      const by = String((session && session.name) || "").trim();
      if (event.httpMethod === "GET") {
        if (q.no) {
          const no = String(q.no).trim().toUpperCase();
          const vrf = cleanVrf(q.vrf);
          let slip = vrf ? ((await readSlip(io, vrf)) || {}).data : null;
          if (!slip) {
            const ids = (await io.listIds("ops")).filter((id) => /^fuel-slip-\d+$/.test(id));
            for (const id of ids.reverse()) { const d = await io.getDoc("ops", id).catch(() => null); if (d && d.data && d.data.no === no) { slip = d.data; break; } }
          }
          if (!slip || slip.no !== no) return json(404, { error: no + " was not found." });
          if (q.print) return { statusCode: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }, body: FS.printHtml(slip) };
          return json(200, { ok: true, slip });
        }
        const vrf = cleanVrf(q.vrf);
        if (!vrf) return json(400, { error: "Which VRF?" });
        const have = await readSlip(io, vrf);
        return json(200, { ok: true, slip: have ? have.data : null });
      }
      if (event.httpMethod === "POST") {
        if (!by) return json(403, { error: "Sign in with your own account — the slip carries your name." });
        let body = {};
        try { body = JSON.parse(event.body || "{}"); } catch (e) { return json(400, { error: "Expected JSON" }); }
        const vrf = cleanVrf(body.vrf);
        if (!vrf) return json(400, { error: "Which VRF?" });
        if (body.action === "make") {
          const out = await makeSlip(io, deps, vrf, by);
          let slip = out.slip;
          if (out.made || !slip.settled) {
            const reserve = out.reserve || (await approvedReserve(io, vrf)).reserve;
            try {
              const res = await settleSite(deps, slip, reserve, by);
              slip = await saveSlip(io, vrf, { settled: res && !res.skipped ? manilaNow() : "", settleError: "" });
            } catch (e) {
              slip = await saveSlip(io, vrf, { settleError: cleanText(e && e.message, 200) || "web app not updated" });
            }
          }
          return json(200, { ok: true, made: out.made, slip });
        }
        if (body.action === "settle") {
          const have = await readSlip(io, vrf);
          if (!have) return json(404, { error: "No slip for VRF " + vrf + "." });
          const { reserve } = await approvedReserve(io, vrf);
          try {
            const res = await settleSite(deps, have.data, reserve, by);
            return json(200, { ok: true, slip: await saveSlip(io, vrf, { settled: res && !res.skipped ? manilaNow() : "", settleError: "" }) });
          } catch (e) {
            return json(200, { ok: false, error: e.message, slip: await saveSlip(io, vrf, { settleError: cleanText(e && e.message, 200) }) });
          }
        }
        return json(400, { error: "Unknown action" });
      }
      return json(405, { error: "Method not allowed" });
    } catch (e) {
      const status = e && e.statusCode ? e.statusCode : 500;
      return json(status >= 400 && status < 600 ? status : 500, { error: status < 500 ? e.message : "Fuel slip failed: " + ((e && e.message) || "") });
    }
  };
}

exports.handler = require("../lib/claude-view").guard(createHandler(), { get: true });
exports.createHandler = createHandler;
exports.liqOf = liqOf;
