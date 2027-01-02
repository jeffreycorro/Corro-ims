"use strict";

/**
 * Explicit WS-number backfill for approved fuel-reserve VRFs that still
 * have a blank wsNo. Dry-run unless the body says apply:true.
 * Jeffrey James M. Corro or Carmel only. Never runs on deploy.
 */

const { json, requireSession } = require("../lib/session");
const { resolveActor } = require("../../public/vrf-correct");
const { loadApprovedMissing, planFromLoaded, applyPlan } = require("../lib/ws-backfill");

exports.handler = async (event) => {
  try {
    if (event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
    if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
    const session = requireSession(event);
    const actor = resolveActor(session.name || session.full_name || "");
    if (!actor.ok) return json(403, { error: actor.error, code: actor.code });
    const body = JSON.parse(event.body || "{}");
    const loaded = await loadApprovedMissing();
    const plan = planFromLoaded(loaded, {
      allApproved: true,
      includeClosed: body.includeClosed === true,
    });
    if (body.apply !== true) {
      return json(200, { dryRun: true, plan: plan });
    }
    await applyPlan(loaded, plan);
    return json(200, { dryRun: false, plan: plan });
  } catch (err) {
    return json(err.statusCode || 500, { error: err.message || "backfill failed" });
  }
};
