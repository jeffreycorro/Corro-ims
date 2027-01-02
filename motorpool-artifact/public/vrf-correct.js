"use strict";

/**
 * Admin VRF correction rules. Nothing here writes a record.
 * Only Jeffrey James M. Corro or Carmel may liquidate, correct, or cancel.
 * A bare "api" actor is rejected. A reason is required. The audit trail
 * stores who, when, old value, and new value.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.VrfCorrect = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  var approvers = (root && root.MotorpoolApprovers) ||
    (typeof require === "function" ? require("./approvers.js") : null);

  function resolveActor(input) {
    var raw = String(input == null ? "" : input).trim();
    if (!raw) {
      return { ok: false, code: "actor_required", error: "Sign in as Jeffrey James M. Corro or Carmel." };
    }
    if (raw.toLowerCase() === "api") {
      return { ok: false, code: "approver_not_allowed", error: 'A bare "api" actor is rejected.' };
    }
    if (approvers && approvers.resolveApprover) {
      var hit = approvers.resolveApprover(raw);
      if (hit && hit.ok) return { ok: true, name: hit.name };
      return { ok: false, code: hit.code || "approver_not_allowed", error: hit.error };
    }
    if (raw === "Jeffrey James M. Corro" || raw === "Jeffrey" || raw === "Carmel") {
      return { ok: true, name: raw === "Carmel" ? "Carmel" : "Jeffrey James M. Corro" };
    }
    return { ok: false, code: "approver_not_allowed", error: "Only Jeffrey James M. Corro or Carmel may correct a VRF." };
  }

  function planCorrection(spec) {
    spec = spec || {};
    var actor = resolveActor(spec.actor);
    if (!actor.ok) return actor;
    var action = String(spec.action || "").trim().toLowerCase();
    if (action !== "liquidate" && action !== "correct" && action !== "cancel") {
      return { ok: false, code: "bad_action", error: "Action must be liquidate, correct, or cancel." };
    }
    var reason = String(spec.reason || "").trim();
    if (reason.length < 3) {
      return { ok: false, code: "reason_required", error: "A reason is required." };
    }
    var vrf = String(spec.vrf || "").replace(/\D/g, "");
    if (!vrf) return { ok: false, code: "vrf_required", error: "Name the VRF." };
    var evidence = String(spec.evidence || spec.evidenceRef || "").trim();
    if (action === "liquidate" && evidence.length < 2) {
      return { ok: false, code: "evidence_required", error: "Liquidation needs an evidence note or reference." };
    }
    if (action === "correct" && spec.amount == null && spec.liters == null && spec.litres == null) {
      return { ok: false, code: "value_required", error: "Give the corrected amount or litres." };
    }
    var current = spec.current || {};
    if (action === "correct" && Number(current.lines) > 1) {
      return { ok: false, code: "many_lines", error: "This VRF has " + current.lines + " lines, so one amount would be written on each of them. Nothing was changed." };
    }
    var status = String(current.status || current.vstatus || "").trim();
    if (action === "liquidate" && status && status !== "Approved" && status !== "Open" && status !== "Flagged") {
      return { ok: false, code: "not_approved", error: "Only an Approved or Open VRF can be marked liquidated." };
    }
    return {
      ok: true,
      actor: actor.name,
      action: action,
      vrf: vrf,
      reason: reason,
      evidence: evidence,
      amount: spec.amount != null ? spec.amount : null,
      liters: spec.liters != null ? spec.liters : spec.litres,
      at: spec.at || null,
      oldValue: {
        status: status,
        amount: current.amount != null ? current.amount : current.total,
        liters: current.liters != null ? current.liters : current.litres,
        wsNo: current.wsNo || ""
      }
    };
  }

  function auditEntry(plan, next) {
    return {
      vrf: plan.vrf,
      action: plan.action,
      actor: plan.actor,
      at: plan.at,
      reason: plan.reason,
      evidence: plan.evidence || "",
      oldValue: plan.oldValue,
      newValue: next || {}
    };
  }

  return {
    resolveActor: resolveActor,
    planCorrection: planCorrection,
    auditEntry: auditEntry
  };
});
