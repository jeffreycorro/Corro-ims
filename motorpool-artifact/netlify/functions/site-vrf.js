"use strict";

/**
 * Site VRF requests, decided in the motorpool portal (2026-11-27). Jeffrey: "can you find a way to connect the request to
 * the portal of motorpool so that motorpool will not have to open the webapp?"
 *
 * Sites file VRFs on their PSRF (fuel, repairs); they land on the PSRF Dashboard behind the Corro Materials web app.
 * This function lets signed-in motorpool staff see and decide them here. It talks to the web app's narrow motorpool door
 * (corro-webapp src/Motorpool Link.js), signed with CASH_LINK_SECRET — the same shared key as cash-link.js.
 *
 * GET  ?view=queue&project=     VRF lines waiting for a decision (+ remembered route per project, approvers)
 * GET  ?view=approved&project=&q=   approved VRFs and how each is paid
 * GET  ?view=suppliers          Supplier List names (the fuel station for a P.O.)
 * POST { action:"decide", rows, decision, qtys, route }     route = { payBy: "P.O."|"Fuel reserve"|"GCash"|"Petty Cash"|"Cash", supplier }
 * POST { action:"route", psrf, project, to, opts }           change how an approved VRF is paid
 * POST { action:"hold", rows, mpVrf }                       the site's lines were made into this VRF / RSV (2026-11-28)
 * POST { action:"decide", …, mpVrf }                         on Jeffrey's Approve / Reject of that VRF
 * The decision carries the signed-in person's own name (profile full_name). No name, no decision.
 */

const crypto = require("crypto");
const { json, requireSession } = require("../lib/session");

const LIVE = "https://script.google.com/macros/s/AKfycbyWf0uIFZBFOvQt5zioOiHSNFsha4UJwkhtZUStBUCvvKUFqH3wFXDyAdbJRsWj3iAn/exec";

function key() { return String(process.env.CASH_LINK_SECRET || "").trim(); }
function webappUrl() { return String(process.env.WEBAPP_URL || LIVE).trim(); }

async function callWebapp(fn, args, by, deps) {
  const k = deps.key != null ? deps.key : key();
  if (!k) { const e = new Error("The link to the web app is not set up."); e.statusCode = 503; throw e; }
  const p = JSON.stringify({ fn, args: args || [], by: by || "", ts: Date.now() });
  const sig = crypto.createHmac("sha256", k).update(p, "utf8").digest("hex");
  const doFetch = deps.fetch || fetch;
  const r = await doFetch(deps.url || webappUrl(), {
    method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ src: "motorpool", p, sig }), redirect: "follow",
  });
  let body = {};
  try { body = await r.json(); } catch (e) { const err = new Error("The web app did not answer."); err.statusCode = 502; throw err; }
  if (!body.ok) { const err = new Error(body.error || "The web app refused it."); err.statusCode = 400; throw err; }
  return body.result;
}

function createHandler(deps) {
  deps = deps || {};
  return async function handler(event) {
    try {
      if (event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
      const session = deps.session || requireSession(event);
      const by = String((session && session.name) || "").trim();
      if (event.httpMethod === "GET") {
        const q = event.queryStringParameters || {};
        const view = String(q.view || "queue");
        if (view === "approved") return json(200, { ok: true, me: by, data: await callWebapp("mp_approved", [q.project || "", q.q || ""], by, deps) });
        if (view === "suppliers") return json(200, { ok: true, data: await callWebapp("mp_suppliers", [], by, deps) });
        return json(200, { ok: true, me: by, data: await callWebapp("mp_queue", [q.project || ""], by, deps) });
      }
      if (event.httpMethod === "POST") {
        if (!by) return json(403, { error: "Sign in with your own account to decide — the decision carries your name." });
        let body = {};
        try { body = JSON.parse(event.body || "{}"); } catch (e) { return json(400, { error: "Expected JSON" }); }
        if (body.action === "decide") {
          const rows = (Array.isArray(body.rows) ? body.rows : []).map(Number).filter((n) => n > 1);
          if (!rows.length) return json(400, { error: "Tick at least one VRF line." });
          if (["Approved", "Rejected", "On Hold", "Hold"].indexOf(String(body.decision)) < 0) return json(400, { error: "Approve, hold or reject?" });
          return json(200, { ok: true, data: await callWebapp("mp_decide", [rows, String(body.decision), body.qtys || [], body.route || null, String(body.mpVrf || "")], by, deps) });
        }
        if (body.action === "hold") {
          const rows = (Array.isArray(body.rows) ? body.rows : []).map(Number).filter((n) => n > 1);
          if (!rows.length || !body.mpVrf) return json(400, { error: "Which lines, and which VRF?" });
          return json(200, { ok: true, data: await callWebapp("mp_hold", [rows, String(body.mpVrf)], by, deps) });
        }
        if (body.action === "route") {
          return json(200, { ok: true, data: await callWebapp("mp_route", [String(body.psrf || ""), String(body.project || ""), String(body.to || ""), body.opts || {}], by, deps) });
        }
        return json(400, { error: "Unknown action" });
      }
      return json(405, { error: "Method not allowed" });
    } catch (err) {
      const status = err && err.statusCode ? err.statusCode : 500;
      return json(status >= 400 && status < 600 ? status : 500, { error: status < 500 || status === 502 || status === 503 ? err.message : "Site VRF request failed" });
    }
  };
}

exports.handler = require("../lib/claude-view").guard(createHandler(), { get: true });
exports.createHandler = createHandler;
exports.callWebapp = callWebapp;
