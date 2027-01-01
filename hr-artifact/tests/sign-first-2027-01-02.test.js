"use strict";
/* 2027-01-02 — memos, notices and certificates are signed online by Jeffrey
   before they can be printed, and the time of the request is kept in the
   portal only. */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const appr = require("../public/hr-approver");
const sf = require("../public/hr-sign-first");
const docs = require("../public/hr-doc-approval");
const req = require("../netlify/lib/sign-request");

const JEFF = "data:image/png;base64,JEFFREY";
const MARIAN = "data:image/png;base64,MARIAN";
const settings = () => ({ hrHead: "Ana Head", explainDays: 5, hrSigs: { signatory: { data: JEFF }, admin: { data: MARIAN } } });
const memo = (x) => Object.assign({ id: "m1", no: "C.M. 2027 - 01", subject: "Site time", body: "Start at 7.", date: "2027-01-02", audience: "All", status: "Issued" }, x);
const reg = (x) => Object.assign({ id: "d1", no: "C.M. 2027 - 01", seriesKey: "CM", refId: "m1", module: "memo", status: "Issued", title: "Site time", date: "2027-01-02" }, x);
const store = (d, m) => ({ settings: settings(), employees: {}, leaves: {}, advances: {}, nte: {}, discipline: {}, memos: { m1: m || memo() }, docreg: { d1: d }, ui: {} });

function signed(S, rec) {
  const r = appr.approveRecord(rec, { kind: "doc", signature: JEFF, adminSignature: MARIAN, on: "2027-01-02", at: "2027-01-02T09:00:00" }).record;
  r.paperKey = appr.paperKey(S, r);
  return r;
}

function page(S) {
  const log = { printed: [], saved: [], toasts: [], modal: null };
  const host = {
    S, hrApprover: appr, log,
    toast: (m) => log.toasts.push(m),
    pfHead: () => "<head>",
    openModal: (o) => { log.modal = o; },
    printDoc: (no) => { log.printed.push(no); return true; },
    savePDF: async (no) => { log.saved.push(no); return "pdf"; },
    printCompanyMemo(m, no) {
      const body = host.pfHead() + m.body;
      host.openModal({ body: '<div class="pf-sheet">' + body + "</div>", foot: "" });
      host.draw = body;
      host.sigs = host.__hrDocSigs;
    },
    previewMemo(m) { host.printCompanyMemo._orig ? host.printCompanyMemo._orig(m, m.no) : host.printCompanyMemo(m, m.no); },
    viewMemos: () => "<p>memos</p>",
  };
  docs.attach.call(null, host);
  sf.attach(host);
  return host;
}

describe("no print before he signs", () => {
  it("draft, waiting, returned: refused; signed: allowed; old papers: as before", async () => {
    for (const d of [reg({ status: "Draft" }), reg({ approverStatus: "For approval" }), reg({ approverStatus: "Rejected", approverNote: "Wrong date" })]) {
      const h = page(store(d));
      h.printCompanyMemo(memo(), memo().no);
      assert.equal(h.printDoc("x", h.draw), false);
      assert.equal(await h.savePDF("x", h.draw), null);
      assert.deepEqual([h.log.printed, h.log.saved], [[], []]);
      assert.match(h.log.modal.body, /data-sf-note/);
    }
    const S = store(null);
    S.docreg.d1 = signed(S, reg({ approverStatus: "For approval" }));
    const h = page(S);
    h.printCompanyMemo(memo(), memo().no);
    assert.equal(h.printDoc("x", h.draw), true);
    assert.equal(await h.savePDF("x", h.draw), "pdf");
    assert.doesNotMatch(h.log.modal.body, /data-sf-note/);

    const old = page(store(reg()));
    old.printCompanyMemo(memo(), memo().no);
    assert.equal(old.printDoc("x", old.draw), true, "issued before this flow");
  });

  it("a memo with no number yet, and wording changed on the screen, are not signed", () => {
    const S = store(null);
    S.docreg = {};
    let h = page(S);
    h.previewMemo({ id: "new", body: "x" });
    assert.equal(h.printDoc("x", h.draw), false);
    S.docreg.d1 = signed(S, reg({ approverStatus: "For approval" }));
    h = page(S);
    h.previewMemo(memo({ body: "Start at 6." }));
    assert.equal(h.sigs.approved, false);
    assert.equal(h.printDoc("x", h.draw), false);
  });

  it("other papers print while an unsigned one is open", () => {
    const h = page(store(reg({ approverStatus: "For approval" })));
    h.printCompanyMemo(memo(), memo().no);
    assert.equal(h.printDoc("CAF2027-0001", h.pfHead() + "cash advance"), true);
  });
});

describe("the signature is for the wording he saw", () => {
  it("a saved change shows as changed, and Send again takes the signature off", () => {
    const S = store(null);
    const ok = (S.docreg.d1 = signed(S, reg({ approverStatus: "For approval" })));
    assert.equal(sf.stateOf(S, ok, appr), "ready");
    S.memos.m1 = memo({ body: "Start at 6." });
    assert.equal(sf.stateOf(S, ok, appr), "changed");
    assert.equal(appr.docSigsFor(S, ok).approved, false);
    const again = appr.sendAgain(ok);
    assert.equal(again.approverStatus, "For approval");
    assert.equal(again.signatureStamp, undefined);
    assert.equal(appr.applyEvaluatorGate("docreg", Object.assign(again, { _fromApprover: true }), ok, S).pdfIncludesSignature, false);
  });

  it("a notice signed later is issued on that day, with the same days to answer", () => {
    const S = store(null);
    S.nte.n1 = { id: "n1", no: "NTE2027 - 01", issued: "2027-01-02", due: "2027-01-07" };
    const r = { id: "d2", seriesKey: "NTE", refId: "n1", no: "NTE2027 - 01" };
    assert.deepEqual(appr.noticeDates(S, r, "2027-01-05"), Object.assign({}, S.nte.n1, { issued: "2027-01-05", due: "2027-01-10" }));
    assert.equal(appr.noticeDates(S, r, "2027-01-02"), null);
    S.nte.n1.explainedOn = "2027-01-04";
    assert.equal(appr.noticeDates(S, r, "2027-01-05"), null);
  });
});

describe("when it was requested", () => {
  const at = "2027-01-02T07:19:05+08:00";
  it("the server writes it once, and a browser cannot set or change it", () => {
    const first = req.stamp(null, reg({ approverStatus: "For approval", requestedAt: "1999-01-01" }), { at, by: "HR Person" });
    assert.equal(first.requestedAt, at);
    assert.equal(first.requestedBy, "HR Person");
    const later = req.stamp(first, reg({ approverStatus: "For approval", requestedAt: "x" }), { at: "2027-01-03T08:00:00+08:00", by: "Other" });
    assert.equal(later.requestedAt, at);
    const back = req.stamp(first, reg({ approverStatus: "Rejected" }), { at: "z" });
    const again = req.stamp(back, reg({ approverStatus: "For approval" }), { at: "2027-01-03T08:00:00+08:00", by: "HR Person" });
    assert.equal(again.requestedAt, "2027-01-03T08:00:00+08:00");
    assert.equal(again.requestLog.length, 2);
  });
  it("an issued memo is sent even if the page did not say so; drafts, scans and older ones are not", () => {
    assert.equal(req.stamp(reg({ status: "Draft" }), reg(), { at }).approverStatus, "For approval");
    assert.equal(req.stamp(null, reg({ status: "Draft" }), { at }).approverStatus, undefined);
    assert.equal(req.stamp(null, reg({ tags: ["filed"] }), { at }).approverStatus, undefined);
    assert.equal(req.stamp(reg(), reg({ notes: "x" }), { at }).approverStatus, undefined);
  });
  it("is shown to Jeffrey and HR, never on the paper", () => {
    const d = reg({ approverStatus: "For approval", requestedAt: at, requestedBy: "HR Person" });
    const h = page(store(d));
    assert.match(appr.approverHtml(h, h.S), /Requested 2 Jan 2027, 7:19 AM by HR Person/);
    assert.match(h.viewMemos(), /2 Jan 2027, 7:19 AM/);
    h.printCompanyMemo(memo(), memo().no);
    assert.doesNotMatch(h.draw, /7:19/);
  });
});

