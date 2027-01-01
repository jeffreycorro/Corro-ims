"use strict";

/* When a paper was asked of Jeffrey (2027-01-02).
   Jeffrey: "record the time and date making the request in portal, no need to
   show it in the memo / paper". The time is the server's, in Philippine time,
   not the clock of the computer that saved it, and a later save cannot change
   it. It is shown in the Approver and in HR's lists, never on a form. */

const appr = require("../../public/hr-approver");

const LOG_MAX = 50;

function applies(doc) {
  return !!doc && typeof doc === "object" && appr.isApprovalDoc(doc);
}

/* A scan filed from Drive is a paper already signed by hand. */
function isScan(doc) {
  return (doc.tags || []).indexOf("filed") >= 0 || /read from drive/i.test(String(doc.notes || ""));
}

function stamp(stored, doc, o) {
  const was = stored && typeof stored === "object" ? stored : null;
  const next = Object.assign({}, doc);
  const issuedNow = (next.status === "Issued" || next.status === "Acknowledged") &&
    (!was || (!was.approverStatus && (!was.status || was.status === "Draft")));
  if (appr.signsFirst(next.seriesKey) && issuedNow && !next.approverStatus && !isScan(next)) {
    next.approverStatus = appr.FOR_APPROVAL;
    next.approvalLabel = appr.LABEL_WAITING;
    next.evaluatedAt = next.evaluatedAt || String(o.at).slice(0, 19);
  }
  ["requestedAt", "requestedBy", "requestLog"].forEach((k) => {
    if (was && was[k]) next[k] = was[k];
    else delete next[k];
  });
  const sent = next.approverStatus === appr.FOR_APPROVAL && !(was && was.approverStatus === appr.FOR_APPROVAL && was.requestedAt);
  if (sent) {
    next.requestedAt = o.at;
    next.requestedBy = o.by || next.evaluatedBy || "";
    next.requestLog = (next.requestLog || []).concat([{ at: o.at, by: next.requestedBy }]).slice(-LOG_MAX);
  }
  return next;
}

module.exports = { applies, stamp };
