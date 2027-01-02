"use strict";

/**
 * Admin-only VRF correction. Jeffrey James M. Corro or Carmel may:
 *   liquidate an Approved/Open VRF with an evidence note
 *   correct amount / litres
 *   cancel a VRF
 * Each write needs a reason and stores an audit row. Nothing runs unless
 * this endpoint is called. Print gates and approval rules are unchanged.
 */

const { json, requireSession } = require("../lib/session");
const { planCorrection } = require("../../public/vrf-correct");
const { adminCorrect } = require("../lib/fuel-ledger-store");
const { formatManilaIso } = require("../lib/manila");
const { readRecord } = require("../lib/supabase");

function sessionActor(session) {
  return (session && (session.name || session.full_name || "")) || "";
}

exports.handler = async (event) => {
  try {
    if (event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
    if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
    const session = requireSession(event);
    const body = JSON.parse(event.body || "{}");
    const actorName = sessionActor(session);
    let current = {};
    const vrf = String(body.vrf || "").replace(/\D/g, "");
    if (vrf) {
      try {
        const ledger = await readRecord("ledger:" + vrf);
        const row = ledger && ledger.data && Array.isArray(ledger.data.rows) ? ledger.data.rows[0] : null;
        if (row) {
          current = {
            status: row.vstatus || "",
            amount: row.total,
            liters: row.liters,
            wsNo: row.wsNo || "",
            lines: ledger.data.rows.length,
          };
        }
      } catch (e) {
        current = {};
      }
    }
    const plan = planCorrection({
      actor: actorName,
      action: body.action,
      vrf: body.vrf,
      reason: body.reason,
      evidence: body.evidence || body.evidenceRef,
      amount: body.amount,
      liters: body.liters != null ? body.liters : body.litres,
      at: formatManilaIso(),
      current: current,
    });
    if (!plan.ok) return json(403, { error: plan.error, code: plan.code });
    const result = await adminCorrect({
      actor: plan.actor,
      action: plan.action,
      vrf: plan.vrf,
      reason: plan.reason,
      evidence: plan.evidence,
      amount: plan.amount,
      liters: plan.liters,
      at: plan.at,
    });
    return json(200, Object.assign({ ok: true, plan: plan }, result || {}));
  } catch (err) {
    const status = err.statusCode || 500;
    return json(status, { error: err.message || "correction failed", code: err.code || "" });
  }
};
