"use strict";

/* 2026-12-08a — COE, Notice to Explain, Disciplinary and Company Memos and
   contracts wait for Jeffrey. Jeffrey, 7 Dec 2026: "once i approve it adds
   marian and my signature", "same goes with the notices", "everything should
   run in the portal for me to approve and no more physical paper if possible".
   His Approve puts Marian's (Administrative Head) and his own e-signature on;
   until then both lines are blank and the form says FOR APPROVAL. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const appr = require("../public/hr-approver");
const hrDoc = require("../public/hr-doc-approval");
const { createHandler } = require("../netlify/lib/hr-approve-action");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
const JEFF = "data:image/png;base64,JEFFREY";
const MARIAN = "data:image/png;base64,MARIAN";

function settings(withMarian) {
  const hrSigs = {
    approved: { data: "data:image/png;base64,DOMINGO", title: "domingo.jpg", slot: "approved" },
    signatory: { data: JEFF, name: "Jeffrey James M. Corro", title: "jeffrey.jpg", slot: "signatory" },
  };
  if (withMarian !== false) hrSigs.admin = { data: MARIAN, name: "Marian U. Corro", title: "Marian Corro.png", slot: "admin" };
  return {
    hrHead: "Domingo C. Monte Jr.",
    hrTitle: "HR Officer",
    signatory: "Jeffrey James M. Corro",
    signatoryTitle: "CEO / President",
    president: "Jeffrey James M. Corro",
    adminHead: "Marian U. Corro",
    adminTitle: "Administrative Head",
    hrSigs,
  };
}

function coe(extra) {
  return Object.assign(
    { id: "d1", no: "COE2026 - 05", seriesKey: "COE", kind: "contract", title: "Certificate of Employment — Ana Cruz", empId: "e1", status: "Issued", date: "2026-12-07" },
    extra || {}
  );
}

describe("2026-12-08a which documents wait for Jeffrey", () => {
  it("is build 2026-12-08l and loads the document-approval companion", () => {
    assert.match(html, /const BUILD = "2026-12-18c"/);
    const shim = fs.readFileSync(path.join(__dirname, "../public/claude-shim.js"), "utf8");
    assert.match(shim, /loadCompanion\("\/hr-doc-approval\.js", "data-hr-doc-approval"\)/);
    const toml = fs.readFileSync(path.join(__dirname, "../netlify.toml"), "utf8");
    assert.match(toml, /public\/hr-doc-approval\.js/);
  });

  it("covers contracts, COE, company memos and the notices only", () => {
    ["CON", "COE", "NTE", "DM", "CM", "NOD", "WW"].forEach((k) => assert.equal(appr.isApprovalDoc({ seriesKey: k, kind: "contract", title: "x" }), true, k));
    ["RM", "MEMO", "CLR", "PE", "OFR", "ALR"].forEach((k) => assert.equal(appr.isApprovalDoc({ seriesKey: k, title: "x" }), false, k));
    assert.equal(appr.isEmploymentContract(coe()), false, "a COE is not an employment contract");
  });

  it("sends a COE to For approval when it is issued, and leaves older issued ones alone", () => {
    const S = { settings: settings(), employees: {}, docreg: {} };
    const issued = appr.applyEvaluatorGate("docreg", coe(), null, S);
    assert.equal(issued.approverStatus, "For approval");
    assert.equal(issued.evaluatedBy, "Domingo C. Monte Jr.");
    assert.equal(issued.pdfIncludesSignature, undefined);

    const memoDraft = appr.applyEvaluatorGate("docreg", { id: "m", seriesKey: "CM", no: "CM2026-13", status: "Draft" }, null, S);
    assert.equal(memoDraft.approverStatus, undefined, "a draft memo does not wait yet");
    const memoIssued = appr.applyEvaluatorGate("docreg", Object.assign({}, memoDraft, { status: "Issued" }), memoDraft, S);
    assert.equal(memoIssued.approverStatus, "For approval");

    const legacy = coe({ status: "Issued" });
    const resaved = appr.applyEvaluatorGate("docreg", Object.assign({}, legacy, { tags: ["coe"] }), legacy, S);
    assert.equal(resaved.approverStatus, undefined, "issued before this build: not pulled into the queue");
  });

  it("lists a waiting COE as a COE / notice and approves it only with both signatures", () => {
    const waiting = coe({ approverStatus: "For approval", evaluatedBy: "Domingo C. Monte Jr." });
    const S = { settings: settings(), employees: { e1: { id: "e1", name: "Cruz, Ana" } }, leaves: {}, advances: {}, docreg: { d1: waiting } };
    const q = appr.queueItems(S);
    assert.equal(q.length, 1);
    assert.equal(q[0].kind, "doc");
    assert.equal(q[0].series, "COE");
    assert.equal(q[0].employee, "Cruz, Ana");

    const noMarian = appr.approveRecord(waiting, { kind: "doc", signature: JEFF });
    assert.equal(noMarian.ok, false);
    assert.match(noMarian.error, /Marian/);

    const done = appr.approveRecord(waiting, { kind: "doc", signature: JEFF, adminSignature: MARIAN, adminBy: "Marian U. Corro", on: "2026-12-08" });
    assert.equal(done.ok, true);
    assert.equal(done.record.approverStatus, "Approved");
    assert.equal(done.record.status, "Issued", "the register status is not touched");
    assert.equal(done.record.pdfIncludesSignature, true);
    assert.equal(done.record.signatureStamp, JEFF);
    assert.equal(done.record.adminStamp, MARIAN);
    assert.equal(done.record.adminBy, "Marian U. Corro");
    S.docreg.d1 = done.record;
    assert.equal(appr.queueItems(S).length, 0);

    /* a later save that drops the approval fields keeps both signatures */
    const later = Object.assign({}, done.record, { status: "Acknowledged" });
    delete later.approverStatus;
    delete later.pdfIncludesSignature;
    delete later.adminStamp;
    const kept = appr.applyEvaluatorGate("docreg", later, done.record, S);
    assert.equal(kept.pdfIncludesSignature, true);
    assert.equal(kept.adminStamp, MARIAN);
    assert.equal(kept.approverStatus, "Approved");
  });

  it("rejecting keeps the signatures off", () => {
    const r = appr.rejectRecord(coe({ approverStatus: "For approval" }), { kind: "doc", note: "wrong date" });
    assert.equal(r.record.approverStatus, "Rejected");
    assert.equal(r.record.pdfIncludesSignature, false);
    assert.equal(appr.docSigsFor({ settings: settings() }, r.record).approved, false);
  });
});

describe("2026-12-08a what the form draws", () => {
  it("docSigsFor: draft and waiting blank, approved both, older documents unchanged", () => {
    const S = { settings: settings() };
    assert.deepEqual(appr.docSigsFor(S, null, { series: "COE" }), { approved: false, draft: true });
    assert.equal(appr.docSigsFor(S, null, { series: "RM" }), null);
    assert.deepEqual(appr.docSigsFor(S, coe({ approverStatus: "For approval" })), { approved: false, waiting: true });
    const ok = appr.docSigsFor(S, coe({ approverStatus: "Approved", pdfIncludesSignature: true, signatureStamp: JEFF, adminStamp: MARIAN, approvedOn: "2026-12-08" }));
    assert.deepEqual(ok, { approved: true, signatory: JEFF, admin: MARIAN, on: "2026-12-08" });
    assert.equal(appr.docSigsFor(S, coe()), null, "an older COE prints as it always did");
    assert.equal(appr.docSigsFor(S, { id: "c", seriesKey: "CON", kind: "contract", title: "Employment Contract", status: "Issued" }), null);
    assert.deepEqual(appr.docSigsFor(S, coe({ status: "Void", approverStatus: "Approved", pdfIncludesSignature: true })), { approved: false });
  });

  it("withDocSigs sets the page state while drawing and always restores it", () => {
    const host = { S: { settings: settings(), docreg: {} } };
    let inside = null;
    appr.withDocSigs(host, coe({ approverStatus: "For approval" }), null, () => {
      inside = { sigs: host.__hrDocSigs, banner: host.__hrForApproval };
    });
    assert.deepEqual(inside, { sigs: { approved: false, waiting: true }, banner: true });
    assert.equal(host.__hrDocSigs, undefined);
    assert.equal(host.__hrForApproval, undefined);
    assert.throws(() => appr.withDocSigs(host, coe({ approverStatus: "For approval" }), null, () => { throw new Error("boom"); }), /boom/);
    assert.equal(host.__hrDocSigs, undefined);
  });

  it("never takes Marian's file for Jeffrey's, and finds hers by slot or by name", () => {
    const onlyMarian = { settings: { hrSigs: { x1: { data: MARIAN, name: "Marian U. Corro", title: "Marian Corro.png" } } } };
    assert.equal(appr.signatureSrc(onlyMarian), "");
    assert.equal(appr.adminSignatureSrc(onlyMarian), MARIAN);
    assert.equal(appr.adminSignatureSrc({ settings: settings() }), MARIAN);
    assert.equal(appr.adminSignatureSrc({ settings: settings(false) }), "");
    assert.equal(appr.signatureSrc({ settings: settings() }), JEFF);
  });
});

/* ---- index.html signature helpers, loaded the way esig-forms.test.js does ---- */
function extractFunction(src, name) {
  const needle = "function " + name + "(";
  const start = src.indexOf(needle);
  if (start < 0) throw new Error("missing " + name);
  let i = src.indexOf("{", start);
  let depth = 0;
  for (; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error("unclosed " + name);
}

function loadSigs() {
  const ctx = {
    S: { settings: settings(), employees: {}, ui: {}, templates: {} },
    TODAY: "2026-12-08",
    toast() {},
    dailyGet() { return null; },
    esc(s) {
      return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    },
    normNo(v) { return String(v == null ? "" : v).replace(/[^0-9]/g, ""); },
    flipName(n) {
      const p = String(n || "").split(",");
      return p.length > 1 ? p[1].trim() + " " + p[0].trim() : String(n || "");
    },
    nameLastFirst(n) {
      const s = String(n || "").trim();
      if (s.indexOf(",") >= 0) { const p = s.split(","); return { last: p[0].trim(), first: p.slice(1).join(",").trim() }; }
      const parts = s.split(/\s+/);
      return { last: parts[parts.length - 1] || "", first: parts.slice(0, -1).join(" ") };
    },
  };
  ctx.window = ctx;
  const names = [
    "hrSigSrc", "foldSigName", "hrSigSlotDefs", "matchHrSigFilename", "hrStaffName", "namesClose",
    "signatorySigRaw", "docSigCtx", "signatorySig", "adminSig", "adminLineSig", "docSignatoryLine",
    "cassieSig", "sigBlob", "employeeSigLine", "leaveCaEvaluators", "findHrSig", "leaveCaSig",
    "companySigForColumn", "companySigForChain", "companySigForPlain", "companyPrintBlocked",
    "blockCompanyPrint", "templateCompanySigNeeds", "pfSign", "pfSignPlain", "memoChain",
  ];
  vm.runInNewContext(names.map((n) => extractFunction(html, n)).join("\n"), ctx);
  return ctx;
}

const NTE_COLS = [
  ["Issued by", "Domingo C. Monte Jr.", "HR Officer"],
  ["Noted by", "Marian U. Corro", "Administrative Head"],
  ["Approved by", "Jeffrey James M. Corro", "CEO / President"],
];

function inks(h) {
  return h.match(/<td class="ink"[^>]*>[\s\S]*?<\/td>/g) || [];
}

describe("2026-12-08a Marian's and Jeffrey's lines on the portal forms", () => {
  it("NTE / memo columns: HR Officer always, Marian and Jeffrey only after Approve", () => {
    const ctx = loadSigs();
    ctx.__hrDocSigs = { approved: false, waiting: true };
    let cells = inks(ctx.pfSign(NTE_COLS));
    assert.equal(cells.length, 3);
    assert.match(cells[0], /base64,DOMINGO/);
    assert.doesNotMatch(cells[1], /base64/);
    assert.doesNotMatch(cells[2], /base64/);

    ctx.__hrDocSigs = { approved: true, signatory: JEFF, admin: MARIAN };
    cells = inks(ctx.pfSign(NTE_COLS));
    assert.match(cells[0], /base64,DOMINGO/);
    assert.match(cells[1], /base64,MARIAN/);
    assert.match(cells[2], /base64,JEFFREY/);

    ctx.__hrDocSigs = null;
    cells = inks(ctx.pfSign(NTE_COLS));
    assert.doesNotMatch(cells[1], /base64/, "outside an approval document Marian's line stays as before: blank");
    assert.doesNotMatch(cells[2], /base64/);
  });

  it("COE template chain: Noted by CEO and the Admin Head blank until approved", () => {
    const ctx = loadSigs();
    const chain = [
      ["Prepared by:", "Domingo C. Monte Jr.", "HR"],
      ["Approved by:", "Marian U. Corro", "Admin Head / Corp. Secretary"],
      ["Noted by:", "Jeffrey James M. Corro", "CEO"],
    ];
    ctx.__hrDocSigs = { approved: false, draft: true };
    let h = ctx.memoChain(chain);
    assert.match(h, /base64,DOMINGO/);
    assert.doesNotMatch(h, /base64,MARIAN|base64,JEFFREY/);

    ctx.__hrDocSigs = { approved: true, signatory: JEFF, admin: MARIAN };
    h = ctx.memoChain(chain);
    assert.match(h, /base64,DOMINGO/);
    assert.match(h, /base64,MARIAN/);
    assert.match(h, /base64,JEFFREY/);
    assert.ok(h.indexOf("base64,MARIAN") < h.indexOf("base64,JEFFREY"));
  });

  it("contract @SIGN lines: for the COMPANY and the Admin Head only after Approve, the employee never", () => {
    const ctx = loadSigs();
    const lines = [
      ["Jeffrey James M. Corro", "CEO / Corporate President — for the COMPANY"],
      ["Marian U. Corro", "Administrative Head"],
      ["Ana Cruz", "Name of Employee — the EMPLOYEE"],
    ];
    ctx.__hrDocSigs = { approved: false, waiting: true };
    assert.doesNotMatch(ctx.pfSignPlain(lines), /base64/);
    ctx.__hrDocSigs = { approved: true, signatory: JEFF, admin: MARIAN };
    const h = ctx.pfSignPlain(lines);
    assert.match(h, /base64,JEFFREY/);
    assert.match(h, /base64,MARIAN/);
    const emp = h.slice(h.indexOf("Ana Cruz") - 400);
    assert.doesNotMatch(emp.slice(emp.indexOf("base64,MARIAN") + 20), /base64/);
  });

  it("files Marian's specimen on her own slot and keeps Corro.jpg on Jeffrey's", () => {
    const ctx = loadSigs();
    assert.equal(ctx.matchHrSigFilename("Marian Corro.png").slot, "admin");
    assert.equal(ctx.matchHrSigFilename("marian.jpg").slot, "admin");
    assert.equal(ctx.matchHrSigFilename("admin-head.png").slot, "admin");
    assert.equal(ctx.matchHrSigFilename("Corro.jpg").slot, "signatory");
    assert.equal(ctx.matchHrSigFilename("jeffrey.jpg").slot, "signatory");
    const admin = ctx.hrSigSlotDefs().find((s) => s.k === "admin");
    assert.equal(admin.label, "Administrative Head");
  });

  it("a stray Marian file is never drawn as Jeffrey's, and a missing one is named", () => {
    const ctx = loadSigs();
    ctx.S.settings = settings(false);
    delete ctx.S.settings.hrSigs.signatory;
    ctx.S.settings.hrSigs.old1 = { data: MARIAN, name: "", title: "Marian Corro.png" };
    assert.equal(ctx.signatorySigRaw(), "");
    assert.equal(ctx.adminSig(), MARIAN);
    delete ctx.S.settings.hrSigs.old1;
    assert.match(ctx.companyPrintBlocked(["admin"]), /Administrative Head — Marian U\. Corro/);
  });

  it("the NTE and disciplinary memo carry Noted by and Approved by lines", () => {
    const nte = extractFunction(html, "previewNTE");
    assert.match(nte, /\["Noted by", S\.settings\.adminHead/);
    assert.match(nte, /\["Approved by", S\.settings\.signatory/);
    assert.match(nte, /\["Received by"/);
    const dm = extractFunction(html, "printDiscipline");
    assert.match(dm, /who:"Noted by", name:S\.settings\.adminHead/);
    assert.match(dm, /who:"Approved by", name:S\.settings\.signatory/);
  });
});

/* ---- hr-doc-approval.js: every screen draws the document the same way ---- */
function docHost(docreg) {
  const seen = [];
  const host = {
    S: {
      settings: settings(),
      employees: { e1: { id: "e1", name: "Cruz, Ana" } },
      docreg: docreg || {},
      nte: { n1: { id: "n1", no: "NTE2026-07", empId: "e1" } },
      memos: {},
      discipline: {},
      ui: {},
    },
    hrApprover: appr,
    seen,
    printCOE(e, no, opt) { seen.push({ fn: "printCOE", no, draft: !!(opt && opt.draft), sigs: host.__hrDocSigs, banner: !!host.__hrForApproval }); },
    previewNTE(id) { seen.push({ fn: "previewNTE", id, sigs: host.__hrDocSigs }); },
    printCompanyMemo(m, no) { seen.push({ fn: "printCompanyMemo", no, sigs: host.__hrDocSigs }); },
    printDiscipline(dm, no, opt) { seen.push({ fn: "printDiscipline", no, sigs: host.__hrDocSigs }); },
    reopenDoc(id) { seen.push({ fn: "reopenDoc", id, sigs: host.__hrDocSigs }); },
  };
  hrDoc.attach(host);
  return host;
}

describe("2026-12-08a opening a document", () => {
  it("treats COE2026 - 05 and coe2026-5 as one number", () => {
    assert.equal(hrDoc.sameNo("COE2026 - 05", "coe2026-5"), true);
    assert.equal(hrDoc.sameNo("C.M. 2026 - 13", "CM2026-13"), true);
    assert.equal(hrDoc.sameNo("COE2026 - 05", "COE2026 - 06"), false);
    assert.equal(hrDoc.sameNo("", ""), false);
  });

  it("a COE draws blank lines and the FOR APPROVAL band while it waits", () => {
    const host = docHost({ d1: coe({ approverStatus: "For approval" }) });
    host.printCOE(host.S.employees.e1, "COE2026 - 05", {});
    assert.deepEqual(host.seen[0].sigs, { approved: false, waiting: true });
    assert.equal(host.seen[0].banner, true);
    assert.equal(host.__hrDocSigs, undefined);

    host.printCOE(host.S.employees.e1, "COE2026 - 06", { draft: true });
    assert.deepEqual(host.seen[1].sigs, { approved: false, draft: true });
  });

  it("an approved COE draws both signatures; an older one is untouched", () => {
    const host = docHost({
      d1: coe({ approverStatus: "Approved", pdfIncludesSignature: true, signatureStamp: JEFF, adminStamp: MARIAN }),
      d2: coe({ id: "d2", no: "COE2026 - 01", approverStatus: undefined }),
    });
    host.printCOE(host.S.employees.e1, "coe2026-5", {});
    assert.equal(host.seen[0].sigs.approved, true);
    assert.equal(host.seen[0].sigs.admin, MARIAN);
    assert.equal(host.seen[0].sigs.signatory, JEFF);
    host.printCOE(host.S.employees.e1, "COE2026 - 01", {});
    assert.equal(host.seen[1].sigs, null);
  });

  it("the register's Open shows the issued company form, and a composed one keeps its own body", () => {
    const host = docHost({
      d1: coe({ approverStatus: "For approval" }),
      d3: coe({ id: "d3", no: "COE2026 - 07", body: "@SIGN president", approverStatus: "Approved", pdfIncludesSignature: true, signatureStamp: JEFF, adminStamp: MARIAN }),
    });
    host.reopenDoc("d1");
    assert.equal(host.seen.length, 1);
    assert.equal(host.seen[0].fn, "printCOE");
    assert.equal(host.seen[0].no, "COE2026 - 05");
    assert.equal(host.seen[0].sigs.waiting, true);

    host.reopenDoc("d3");
    assert.equal(host.seen[1].fn, "reopenDoc");
    assert.equal(host.seen[1].sigs.approved, true);
    assert.equal(host.seen.length, 2, "never loops back into the wrapped Open");
  });

  it("a Notice to Explain finds its register entry by its number", () => {
    const host = docHost({ n: { id: "n", no: "NTE2026-07", seriesKey: "NTE", module: "nte", refId: "n1", status: "Issued", approverStatus: "For approval" } });
    host.previewNTE("n1");
    assert.deepEqual(host.seen[0].sigs, { approved: false, waiting: true });
  });
});

/* ---- the connector's door (netlify/lib/hr-approve-action.js, kind "doc") ---- */
const SECRET = "test-doc-secret-do-not-use-in-production-0123456789";
const HASH = crypto.createHash("sha256").update(SECRET).digest("hex");

function docServer(docs, opts) {
  opts = opts || {};
  const writes = [];
  const audits = [];
  const rows = Object.keys(docs).map((id) => ({ id, data: docs[id] }));
  const handler = createHandler({
    rest: async function (req) {
      if (String(req.path).indexOf("hr_bot_secrets") >= 0) return [{ id: "hr-bot-connector", secret_sha256: HASH }];
      if (String(req.path).indexOf("hr_bot_audit") >= 0) { audits.push(req.body); return null; }
      return [];
    },
    getDoc: async function (coll, id) {
      if (coll === "meta" && id === "settings") return { id: "settings", data: settings(opts.marian) };
      if (coll === "docreg" && docs[id]) return { id, data: docs[id] };
      return null;
    },
    setDoc: async function (collection, id, data) { writes.push({ collection, id, data }); return { id, data }; },
    deleteDoc: async function () {},
    listCollection: async function (name) {
      if (name === "docreg") return rows;
      if (name === "employees") return [{ id: "e1", data: { id: "e1", name: "Cruz, Ana" } }];
      if (name === "nte" && opts.nte) return [{ id: opts.nte.id, data: opts.nte }];
      return [];
    },
    drive: false,
    today: "2026-12-08",
    now: "2026-12-08 09:00",
  });
  return { handler, writes, audits };
}

function post(body) {
  return { httpMethod: "POST", headers: { authorization: "Bearer " + SECRET }, body: JSON.stringify(body) };
}

describe("2026-12-08a approving a COE or notice through the connector", () => {
  const waiting = () => coe({ approverStatus: "For approval", evaluatedBy: "Domingo C. Monte Jr." });

  it("lists it with what to approve it as", async () => {
    const { handler, writes } = docServer({
      d1: waiting(),
      c1: { id: "c1", no: "CON2026-04", seriesKey: "CON", kind: "contract", title: "Employment Contract", status: "Issued", approverStatus: "For approval", signedLink: "https://drive.google.com/file/d/x/view" },
    });
    const res = await handler(post({ kind: "list" }));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    const item = body.items.find((i) => i.id === "d1");
    assert.equal(item.kind, "doc");
    assert.equal(item.series, "COE");
    assert.equal(item.approveAs, "doc");
    assert.equal(item.botCanApprove, true);
    const scan = body.items.find((i) => i.id === "c1");
    assert.equal(scan.botCanApprove, false, "a contract with a signed scan is stamped in the portal");
    assert.match(scan.note, /HR portal/);
    assert.equal(writes.length, 0);
  });

  it("a dry run changes nothing and is logged as a dry run", async () => {
    const { handler, writes, audits } = docServer({ d1: waiting() });
    const res = await handler(post({ kind: "doc", id: "COE2026 - 05", dryRun: true }));
    assert.equal(res.statusCode, 200, res.body);
    const body = JSON.parse(res.body);
    assert.equal(body.newStatus, "Approved");
    assert.equal(body.dryRun, true);
    assert.equal(writes.length, 0);
    assert.equal(audits.length, 1);
    assert.match(JSON.stringify(audits[0]), /"dry_run":true|"dryRun":true/);
  });

  it("approves by number with both signatures, keeps the row's id, and audits it", async () => {
    const { handler, writes, audits } = docServer({ d1: waiting() });
    const res = await handler(post({ kind: "doc", id: "coe2026-5" }));
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].collection, "docreg");
    assert.equal(writes[0].id, "d1");
    const saved = writes[0].data;
    assert.equal(saved.id, "d1");
    assert.equal(saved.approverStatus, "Approved");
    assert.equal(saved.pdfIncludesSignature, true);
    assert.equal(saved.signatureStamp, JEFF);
    assert.equal(saved.adminStamp, MARIAN);
    assert.equal(saved.approvedBy, "Jeffrey James M. Corro");
    assert.equal(saved.status, "Issued");
    assert.match(JSON.stringify(audits), /"doc"/);
  });

  it("refuses without Marian's specimen, and says so", async () => {
    const { handler, writes } = docServer({ d1: waiting() }, { marian: false });
    const res = await handler(post({ kind: "doc", id: "d1" }));
    assert.equal(res.statusCode, 409);
    const body = JSON.parse(res.body);
    assert.equal(body.code, "missing_signature");
    assert.match(body.error, /Marian/);
    assert.equal(writes.length, 0);
  });

  it("dates a notice on the day he signs and keeps a key of its wording", async () => {
    const nte = { id: "n1", no: "NTE2026-07", empId: "e1", acts: "Late", issued: "2026-12-05", due: "2026-12-10" };
    const reg = { id: "d7", no: "NTE2026-07", seriesKey: "NTE", refId: "n1", status: "Issued", approverStatus: "For approval" };
    const { handler, writes } = docServer({ d7: reg }, { nte });
    const res = await handler(post({ kind: "doc", id: "d7", dryRun: false }));
    assert.equal(res.statusCode, 200, res.body);
    const n = writes.find((w) => w.collection === "nte").data;
    assert.deepEqual([n.issued, n.due], ["2026-12-08", "2026-12-13"]);
    const d = writes.find((w) => w.collection === "docreg").data;
    assert.equal(d.paperKey, appr.paperKey({ nte: { n1: n } }, d));
    assert.ok(d.paperKey);
  });

  it("answers already for an approved one and refuses what is not waiting", async () => {
    const approved = coe({ approverStatus: "Approved", pdfIncludesSignature: true, signatureStamp: JEFF, adminStamp: MARIAN });
    const legacy = coe({ id: "d2", no: "COE2026 - 01" });
    const nod = { id: "d3", no: "RM2026-002", seriesKey: "RM", status: "Issued", approverStatus: "For approval" };
    const scan = { id: "c1", no: "CON2026-04", seriesKey: "CON", kind: "contract", title: "Employment Contract", status: "Issued", approverStatus: "For approval", signedLink: "https://drive.google.com/file/d/x/view" };
    const { handler, writes } = docServer({ d1: approved, d2: legacy, d3: nod, c1: scan });
    let res = await handler(post({ kind: "doc", id: "d1" }));
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(JSON.parse(res.body).already, true);
    res = await handler(post({ kind: "doc", id: "d2" }));
    assert.equal(res.statusCode, 409);
    assert.equal(JSON.parse(res.body).code, "not_waiting");
    res = await handler(post({ kind: "doc", id: "d3" }));
    assert.equal(res.statusCode, 409);
    assert.match(JSON.parse(res.body).error, /does not go through approval/);
    res = await handler(post({ kind: "doc", id: "c1" }));
    assert.equal(res.statusCode, 409);
    assert.equal(JSON.parse(res.body).code, "needs_portal");
    assert.equal(writes.length, 0);
  });
});
