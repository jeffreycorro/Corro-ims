"use strict";

/**
 * Finish an approval that a save made without posting it.
 *
 * 12 and 14 Dec 2026: Grok approved VRF 6544 (RSV-530) and VRF 6545 (RSV-531)
 * by sending its own save through the db merge: status Approved, approvedBy,
 * approvedAt and a note, but no ledger lines. The page's Approve button posts
 * the lines in the same save; this save did not, so both VRFs had no lines and
 * no withdrawal slip number until they were repaired by hand.
 *
 * After a merge that turns a Requested reserve into Approved without posting
 * it, finishApproval posts the missing lines through the approve-vrf module
 * (approve-from-hold.js). That module also numbers a fuel-reserve withdrawal
 * slip and adds an audit line ("Posted missing ledger lines"). It acts only
 * when the record names Jeffrey or Carmel as the approver. The caller never
 * lets a failure here undo or fail the save that triggered it.
 */

const { resolveApprover } = require("./approvers");

function str(v) {
  return v == null ? "" : String(v).trim();
}

/**
 * The reserve number a merge may be approving, or "" when there is nothing
 * to check. The Approve button's own save (a bundle with its month and lines)
 * already posts, so it is left alone.
 */
function approvalCandidate(spec) {
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) return "";
  const kind = str(spec.kind);
  if (kind === "receipt" || kind === "issued" || kind === "ledger" || kind === "issue-ledger") return "";
  const r = spec.reserve;
  if (!r || typeof r !== "object" || Array.isArray(r)) return "";
  if (str(r.status) !== "Approved") return "";
  const no = str(r.no);
  if (!no) return "";
  if (kind === "bundle" && str(spec.month) && Array.isArray(spec.rows) && spec.rows.length) return "";
  return no;
}

/**
 * before: the reserve record as it was before the save (readRecord shape).
 * deps.readRecord(id) reads one motorpool_records row.
 * deps.approve(body) is approvePendingVrf with the live store.
 */
async function finishApproval(reserveNo, before, deps) {
  const no = str(reserveNo);
  if (!no) return { skipped: "no_reserve" };
  const prev = before && before.data;
  if (!prev || str(prev.status) !== "Requested") return { skipped: "was_not_requested" };
  const row = await deps.readRecord("reserve:" + no);
  const hold = row && row.data;
  if (!hold || str(hold.status) !== "Approved") return { skipped: "not_approved" };
  if (str(hold.liquidatedAt) || hold.archived === true) return { skipped: "closed" };
  const vrfNo = str(hold.vrfNo) || str(row.vrf_no);
  if (!vrfNo) return { skipped: "no_vrf_number" };
  if ((Array.isArray(hold.vrfs) ? hold.vrfs : []).some((x) => str(x) === vrfNo)) {
    return { skipped: "posted" };
  }
  const who = resolveApprover(hold.approvedBy);
  if (!who.ok) return { skipped: "approver_not_named" };
  const out = await deps.approve({ vrf: "RSV-" + no, approvedBy: who.name });
  if (out && out.already && !out.healed) return { skipped: "posted", vrf: vrfNo };
  return {
    posted: true,
    reserve: no,
    vrf: vrfNo,
    wsNo: str(out && out.wsNo),
    ledgerLines: out && out.ledgerLines != null ? out.ledgerLines : null,
  };
}

module.exports = { approvalCandidate, finishApproval };
