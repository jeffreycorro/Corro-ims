"use strict";

/**
 * ORF out of an approved VRF, 2026-12-09 — see public/vrf-orf.js for why.
 *
 * Staff (signed in):
 *   GET  ?vrf=6601                         the VRF's ORF (or orf:null) and where it stands in the web app (mp_orfs)
 *   POST { action:"file", vrf, payBy, payTo }   file the ORF of an APPROVED VRF, Cash or Check, through the web app's
 *                                          motorpool door (corro-webapp src/Motorpool ORF.js, mp_orf). One ORF per VRF:
 *                                          a second call answers the same ORF; a rejected or cancelled one may be filed again.
 * The web app answers the same ORF when it is asked twice, so a call that timed out is simply sent again.
 * Records are motorpool_docs rows ops/vrf-orf-<vrf>.
 */

const { json, requireSession } = require("../lib/session");
const sb = require("../lib/supabase");
const { resolveApprover } = require("../lib/approvers");
const VO = require("../../public/vrf-orf.js");

const recId = (vrf) => "vrf-orf-" + String(vrf);
function cleanVrf(v) { const s = String(v == null ? "" : v).trim(); return /^\d{3,6}$/.test(s) ? s : ""; }
function cleanText(v, n) { return String(v == null ? "" : v).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n || 120); }
function err(status, message) { const e = new Error(message); e.statusCode = status; return e; }
function manilaNow() { return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 19); }

async function readRec(io, vrf) {
  const rec = await io.getDoc("ops", recId(vrf)).catch(() => null);
  return rec && rec.data ? { data: rec.data, updated_at: rec.updated_at || null } : null;
}

async function approvedReserve(io, vrf) {
  const slice = await io.readApproveSlice({ kind: "vrf", no: vrf, bareNumber: false });
  const list = (slice && slice.reserves) || [];
  return list.find((x) => x && String(x.vrfNo || "") === vrf) || null;
}

async function statusOf(deps, orfNo, by) {
  if (!orfNo) return null;
  const call = deps.callWebapp || require("./site-vrf").callWebapp;
  const res = await call("mp_orfs", [[orfNo]], by, deps);
  return (res && res[String(orfNo).toUpperCase()]) || null;
}

async function fileOrf(io, deps, vrf, pay, payTo, by) {
  const have = await readRec(io, vrf);
  if (have && have.data.orfNo) {
    let st = null;
    try { st = await statusOf(deps, have.data.orfNo, by); } catch (e) { st = null; }
    if (!st || !VO.dead(st.status)) return { orf: have.data, status: st, made: false };
  }
  /* station fuel paid by a Fuel Purchase Slip is on the station's account: never also an ORF (Jeffrey, 9 Dec 2026) */
  const slip = await io.getDoc("ops", "fuel-slip-" + vrf).catch(() => null);
  if (slip && slip.data && slip.data.no) throw err(409, "VRF " + vrf + " has Fuel Purchase Slip " + slip.data.no + " — it is paid on the station's account, not by ORF.");
  const reserve = await approvedReserve(io, vrf);
  if (!reserve) throw err(404, "VRF " + vrf + " was not found.");
  if (!resolveApprover(reserve.approvedBy).ok) throw err(409, "VRF " + vrf + " carries no approval by Jeffrey or Carmel.");
  const c = VO.check(reserve);
  if (!c.ok) throw err(409, "VRF " + vrf + ": " + c.why);
  const body = VO.payload(reserve, pay, payTo == null || payTo === "" ? undefined : cleanText(payTo, 160));
  const call = deps.callWebapp || require("./site-vrf").callWebapp;
  const res = await call("mp_orf", [body], by, deps);
  if (!res || !res.orfNo) throw err(502, "The web app did not give an ORF no.");
  const history = (have && have.data && Array.isArray(have.data.history) ? have.data.history.slice() : []);
  if (have && have.data.orfNo && have.data.orfNo !== res.orfNo) history.push({ orfNo: have.data.orfNo, payBy: have.data.payBy, at: have.data.madeAt });
  const rec = {
    vrf, orfNo: String(res.orfNo), payBy: body.payBy, payTo: body.payTo, total: Number(res.total) || c.total, lines: c.lines.length,
    project: String(res.project || body.project || ""), psrf: reserve.site ? String(reserve.site.psrf || "") : "",
    madeBy: by, madeAt: manilaNow(), siteError: cleanText(res.siteError, 200), history,
  };
  await io.setDoc("ops", recId(vrf), rec);
  return { orf: rec, status: res.status || null, made: !!res.made };
}

function createHandler(deps) {
  deps = deps || {};
  const io = deps.io || sb;
  return async function handler(event) {
    try {
      if (event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
      const session = deps.session || requireSession(event);
      const by = String((session && session.name) || "").trim();
      const q = event.queryStringParameters || {};
      if (event.httpMethod === "GET") {
        const vrf = cleanVrf(q.vrf);
        if (!vrf) return json(400, { error: "Which VRF?" });
        const have = await readRec(io, vrf);
        if (!have) return json(200, { ok: true, orf: null });
        let status = null, statusError = "";
        try { status = await statusOf(deps, have.data.orfNo, by); } catch (e) { statusError = cleanText(e && e.message, 200); }
        return json(200, { ok: true, orf: have.data, status, statusError });
      }
      if (event.httpMethod === "POST") {
        if (!by) return json(403, { error: "Sign in with your own account — the ORF carries your name." });
        let body = {};
        try { body = JSON.parse(event.body || "{}"); } catch (e) { return json(400, { error: "Expected JSON" }); }
        const vrf = cleanVrf(body.vrf);
        if (!vrf) return json(400, { error: "Which VRF?" });
        if (body.action === "file") {
          const pay = VO.normPay(body.payBy);
          if (!pay) return json(400, { error: "Paid by Cash or Check?" });
          const out = await fileOrf(io, deps, vrf, pay, body.payTo, by);
          return json(200, { ok: true, made: out.made, orf: out.orf, status: out.status });
        }
        return json(400, { error: "Unknown action" });
      }
      return json(405, { error: "Method not allowed" });
    } catch (e) {
      const status = e && e.statusCode ? e.statusCode : 500;
      return json(status >= 400 && status < 600 ? status : 500, { error: status < 500 || status === 502 ? e.message : "ORF failed: " + ((e && e.message) || "") });
    }
  };
}

exports.handler = require("../lib/claude-view").guard(createHandler(), { get: true });
exports.createHandler = createHandler;
