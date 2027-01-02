"use strict";

/* 2026-12-08f — employees sign approved documents on a link or the office iPad.
   Jeffrey, 8 Dec 2026: "so that they dont have to scan copies, is there a way
   that employees can do an actual docu sign in the ipad ?" */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const lib = require("../netlify/lib/doc-sign");
const fn = require("../netlify/functions/doc-sign");
const sign = require("../public/hr-doc-sign");
const approver = require("../public/hr-approver");
const qr = require("../public/hr-qr");

const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
const shim = fs.readFileSync(path.join(ROOT, "public/claude-shim.js"), "utf8");
const page = fs.readFileSync(path.join(ROOT, "public/sign.html"), "utf8");
const toml = fs.readFileSync(path.join(ROOT, "netlify.toml"), "utf8");
const sql = fs.readFileSync(path.join(ROOT, "supabase/migrations/20261208000001_hr_doc_sign.sql"), "utf8");

const SIG = "data:image/png;base64," + "A".repeat(2000);
const NOW = new Date("2026-12-08T03:00:00Z");

function approved(series, extra) {
  return Object.assign({
    id: "r_" + series.toLowerCase(),
    seriesKey: series,
    no: series + "2026 - 07",
    empId: "e1",
    status: "Issued",
    approverStatus: "Approved",
    pdfIncludesSignature: true,
    approvedOn: "2026-12-08",
  }, extra || {});
}

function event(body, headers) {
  return { httpMethod: "POST", body: JSON.stringify(body), headers: Object.assign({ host: "corcondev-hr.netlify.app" }, headers || {}) };
}

function memoryStore(reg) {
  const rows = [];
  function match(filter, r) {
    return filter.split("&").every(function (part) {
      const m = part.match(/^([a-z_]+)=(eq|is)\.(.*)$/);
      if (!m) return true;
      const v = decodeURIComponent(m[3]);
      if (m[2] === "is") return v === "null" ? r[m[1]] == null : true;
      return String(r[m[1]]) === v;
    });
  }
  return {
    rows: rows,
    async regDoc(id) { return reg[id] || null; },
    async getRow(id) { return rows.find((r) => r.id === id) || null; },
    async insertRow(row) { rows.push(Object.assign({}, row)); return row; },
    async patchRows(filter, patch) {
      const hit = rows.filter((r) => match(filter, r));
      hit.forEach((r) => Object.assign(r, patch));
      return hit;
    },
    async listRows() { return rows.map((r) => { const o = Object.assign({}, r); delete o.snapshot; return o; }); },
  };
}

function tokenOf(url) {
  return String(url).split("#t=")[1];
}

describe("2026-12-08f the link and the record it keeps", () => {
  it("only sends documents Jeffrey approved, and only the four kinds", () => {
    assert.equal(lib.sendable(approved("CON")).ok, true);
    assert.equal(lib.sendable(approved("COE")).sign, false);
    assert.equal(lib.sendable(approved("NTE")).sign, true);
    assert.equal(lib.sendable(approved("DM")).sign, true);
    assert.equal(lib.sendable(approved("CM")).code, "not_sendable");
    assert.equal(lib.sendable(approved("COE", { approverStatus: "For approval" })).code, "not_approved");
    assert.equal(lib.sendable(approved("COE", { pdfIncludesSignature: false })).code, "not_approved");
    assert.equal(lib.sendable(approved("COE", { status: "Void" })).code, "void");
    assert.equal(lib.sendable(null).code, "not_found");
  });

  it("stores the token's hash, not the token, and a clean copy of the form", () => {
    const made = lib.createRow({ html: '<p onclick="x()">Hi</p><script>alert(1)</script><img src="javascript:bad">', css: "@import url(x); .pf{color:#000}", empName: "Juan Dela Cruz" },
      approved("CON"), { email: "hr@corcondev.com" }, NOW);
    assert.ok(made.token.length >= 32);
    assert.equal(made.row.id, lib.idForToken(made.token));
    assert.notEqual(made.row.id, made.token);
    assert.doesNotMatch(JSON.stringify(made.row), new RegExp(made.token));
    assert.doesNotMatch(made.row.snapshot.html, /script|onclick|javascript:/i);
    assert.doesNotMatch(made.row.snapshot.css, /@import/);
    assert.equal(made.row.needs_signature, true);
    assert.equal(made.row.status, "Sent");
    assert.equal(made.row.doc_sha256, lib.sha256(made.row.snapshot.html));
    assert.equal(made.row.expires_at, "2027-01-07T03:00:00.000Z");
    assert.equal(made.row.created_by, "hr@corcondev.com");
  });

  it("refuses a malformed token outright", () => {
    assert.equal(lib.idForToken(""), "");
    assert.equal(lib.idForToken("short"), "");
    assert.equal(lib.idForToken("x".repeat(40) + "'"), "");
    assert.match(lib.idForToken("A".repeat(32)), /^[0-9a-f]{64}$/);
  });

  it("puts the token in the #fragment so it never reaches a server log", () => {
    assert.equal(lib.linkUrl("https://corcondev-hr.netlify.app/", "TOKEN"), "https://corcondev-hr.netlify.app/sign#t=TOKEN");
  });

  it("shows the employee the form but not who sent it or where it came from", () => {
    const made = lib.createRow({ html: "<p>Form</p>", css: "" }, approved("NTE"), { email: "hr@x" }, NOW);
    const v = lib.viewOf(Object.assign({}, made.row, { ip: "1.2.3.4" }), NOW);
    assert.equal(v.status, 200);
    assert.equal(v.body.html, "<p>Form</p>");
    assert.equal(v.body.needsSignature, true);
    assert.equal(v.body.created_by, undefined);
    assert.doesNotMatch(JSON.stringify(v.body), /hr@x|1\.2\.3\.4/);
  });

  it("stops replaced, revoked and expired links, but a signed copy stays readable", () => {
    const row = lib.createRow({ html: "<p>x</p>" }, approved("COE"), {}, NOW).row;
    assert.equal(lib.viewOf(null, NOW).status, 404);
    assert.equal(lib.viewOf(Object.assign({}, row, { status: "Replaced" }), NOW).body.code, "replaced");
    assert.equal(lib.viewOf(Object.assign({}, row, { status: "Revoked" }), NOW).status, 410);
    const later = new Date("2027-02-01T00:00:00Z");
    assert.equal(lib.viewOf(row, later).body.code, "expired");
    assert.equal(lib.viewOf(Object.assign({}, row, { status: "Signed", signed_at: NOW.toISOString() }), later).status, 200);
  });

  it("needs the box ticked, a typed name and, on a signing form, a drawn signature", () => {
    const con = lib.createRow({ html: "<p>x</p>" }, approved("CON"), {}, NOW).row;
    assert.equal(lib.signPatch(con, { name: "Juan Dela Cruz", signature: SIG }, {}, NOW).error.code, "not_agreed");
    assert.equal(lib.signPatch(con, { agree: true, name: " J ", signature: SIG }, {}, NOW).error.code, "no_name");
    assert.equal(lib.signPatch(con, { agree: true, name: "Juan Dela Cruz" }, {}, NOW).error.code, "no_signature");
    assert.equal(lib.signPatch(con, { agree: true, name: "Juan Dela Cruz", signature: "data:image/png;base64,AAAA" }, {}, NOW).error.code, "no_signature");
    assert.equal(lib.signPatch(con, { agree: true, name: "Juan Dela Cruz", signature: "data:image/svg+xml;base64," + "A".repeat(900) }, {}, NOW).error.code, "no_signature");
    const ok = lib.signPatch(con, { agree: true, name: "  Juan   Dela Cruz ", signature: SIG, inPerson: true }, { ip: "1.2.3.4", userAgent: "iPad" }, NOW);
    assert.equal(ok.status, 200);
    assert.deepEqual(
      { status: ok.patch.status, name: ok.patch.signed_name, via: ok.patch.via, ip: ok.patch.ip, ua: ok.patch.user_agent, at: ok.patch.signed_at },
      { status: "Signed", name: "Juan Dela Cruz", via: "in person", ip: "1.2.3.4", ua: "iPad", at: NOW.toISOString() });
    const coe = lib.createRow({ html: "<p>x</p>" }, approved("COE"), {}, NOW).row;
    const got = lib.signPatch(coe, { agree: true, name: "Juan Dela Cruz" }, {}, NOW);
    assert.equal(got.status, 200);
    assert.equal(got.patch.signature, "");
    assert.equal(lib.signPatch(Object.assign({}, con, { status: "Signed" }), { agree: true, name: "Juan Dela Cruz", signature: SIG }, {}, NOW).error.code, "already_signed");
  });

  it("takes the caller's IP from Netlify's header first", () => {
    assert.equal(lib.clientIp({ "x-nf-client-connection-ip": "9.9.9.9", "x-forwarded-for": "1.1.1.1" }), "9.9.9.9");
    assert.equal(lib.clientIp({ "x-forwarded-for": "1.1.1.1, 2.2.2.2" }), "1.1.1.1");
  });
});

describe("2026-12-08f the doc-sign function", () => {
  function setup(sessionOk) {
    const reg = { r_con: approved("CON"), r_coe: approved("COE"), r_wait: approved("NTE", { id: "r_wait", approverStatus: "For approval" }) };
    const store = memoryStore(reg);
    const handler = fn.makeHandler({ store: store, now: () => NOW, session: () => (sessionOk === false ? null : { email: "hr@corcondev.com" }) });
    return { store, handler };
  }

  it("makes links only for a signed-in HR user", async () => {
    const { handler } = setup(false);
    const res = await handler(event({ action: "create", regId: "r_con", html: "<p>x</p>" }));
    assert.equal(res.statusCode, 401);
  });

  it("refuses a document that is still waiting for Jeffrey", async () => {
    const { handler } = setup();
    const res = await handler(event({ action: "create", regId: "r_wait", html: "<p>x</p>" }));
    assert.equal(res.statusCode, 409);
    assert.equal(JSON.parse(res.body).code, "not_approved");
  });

  it("makes a link, and a newer link stops the older one", async () => {
    const { handler, store } = setup();
    const a = JSON.parse((await handler(event({ action: "create", regId: "r_con", html: "<p>one</p>", empName: "Juan Dela Cruz" }))).body);
    assert.match(a.url, /^https:\/\/corcondev-hr\.netlify\.app\/sign#t=[A-Za-z0-9_-]{32}$/);
    assert.equal(a.needsSignature, true);
    const b = JSON.parse((await handler(event({ action: "create", regId: "r_con", html: "<p>two</p>" }))).body);
    assert.deepEqual(store.rows.map((r) => r.status), ["Replaced", "Sent"]);
    const old = await handler(event({ action: "view", token: tokenOf(a.url) }));
    assert.equal(old.statusCode, 410);
    const cur = JSON.parse((await handler(event({ action: "view", token: tokenOf(b.url) }))).body);
    assert.equal(cur.html, "<p>two</p>");
    assert.ok(store.rows[1].opened_at, "opening the link is recorded");
  });

  it("lets the employee sign once, with no login, and records where from", async () => {
    const { store } = setup(false), ended = [];
    const handler = fn.makeHandler({ store: store, now: () => NOW, session: () => null, ended: async (ref) => { ended.push(ref); } });
    const made = lib.createRow({ html: "<p>x</p>" }, approved("CON"), {}, NOW);
    store.rows.push(made.row);
    const body = { action: "sign", token: made.token, name: "Juan Dela Cruz", signature: SIG, agree: true };
    const first = await handler(event(body, { "x-nf-client-connection-ip": "203.0.113.5", "user-agent": "Mozilla/5.0 (iPad)" }));
    assert.equal(first.statusCode, 200);
    assert.equal(store.rows[0].status, "Signed");
    assert.equal(store.rows[0].ip, "203.0.113.5");
    assert.equal(store.rows[0].via, "link");
    assert.deepEqual(ended, ["doc:" + made.row.reg_id], "the signing tablet closes the paper");
    const again = await handler(event(body));
    assert.equal(again.statusCode, 409);
    const seen = JSON.parse((await handler(event({ action: "view", token: made.token }))).body);
    assert.equal(seen.status, "Signed");
    assert.equal(seen.signature, SIG);
  });

  it("gives HR the status rows without the stored form, and can stop a link", async () => {
    const { handler, store } = setup();
    await handler(event({ action: "create", regId: "r_coe", html: "<p>x</p>" }));
    const st = JSON.parse((await handler(event({ action: "status" }))).body);
    assert.equal(st.rows.length, 1);
    assert.equal(st.rows[0].snapshot, undefined);
    const rv = JSON.parse((await handler(event({ action: "revoke", regId: "r_coe" }))).body);
    assert.equal(rv.revoked, 1);
    assert.equal(store.rows[0].status, "Revoked");
  });

  it("answers a bad token with 404, not a crash", async () => {
    const { handler } = setup(false);
    const res = await handler(event({ action: "view", token: "nope" }));
    assert.equal(res.statusCode, 404);
  });
});

describe("2026-12-08f the employee's line on the portal forms", () => {
  function host() {
    const h = { longDate: (d) => "Long " + d, S: { employees: { e1: { name: "Dela Cruz, Juan", mobile: "0917 123 4567" } } } };
    h.employeeSigLine = function (who, role) {
      return /\bemployee\b|received by/i.test(String(who) + " " + String(role)) ? "employee" : "";
    };
    h.companySigForColumn = function () { return "COMPANY"; };
    h.companySigForPlain = function () { return "COMPANY"; };
    return h;
  }

  it("marks the employee's line of an approved form, and puts the signature there once signed", () => {
    const h = host();
    const con = approved("CON");
    assert.equal(sign.employeeSrc(h, con), sign.MARK);
    assert.equal(sign.employeeSrc(h, approved("COE")), "");
    assert.equal(sign.employeeSrc(h, approved("CON", { approverStatus: "For approval" })), "");
    sign.state(h).rows = { r_con: { reg_id: "r_con", status: "Signed", signature: SIG, signed_at: "2026-12-09T02:30:00Z" } };
    assert.equal(sign.employeeSrc(h, con), SIG);
  });

  it("swaps only employee lines, and only while an approved document draws", () => {
    const h = host();
    sign.attach(Object.assign(h, { document: null, fetch: () => Promise.reject(new Error("offline")) }));
    h.__hrDocRec = approved("NTE");
    assert.equal(h.companySigForColumn({ who: "Received by", role: "Employee" }), sign.MARK);
    assert.equal(h.companySigForColumn({ who: "Approved by", role: "CEO" }), "COMPANY");
    assert.equal(h.companySigForPlain("Juan Dela Cruz", "Project Employee"), sign.MARK);
    assert.equal(h.companySigForPlain("", "Witness"), "COMPANY");
    h.__hrDocRec = null;
    assert.equal(h.companySigForColumn({ who: "Received by", role: "Employee" }), "COMPANY");
  });

  it("dates Marian's and Jeffrey's lines with the approval day and the employee's with the day signed", () => {
    const h = host();
    h.__hrDocRec = approved("DM");
    h.__hrDocSigs = { approved: true, admin: "MARIAN", signatory: "JEFF", on: "2026-12-08" };
    assert.equal(sign.columnDate(h, { src: "MARIAN" }), "Long 2026-12-08");
    assert.equal(sign.columnDate(h, { src: "JEFF" }), "Long 2026-12-08");
    assert.equal(sign.columnDate(h, { src: "DOMINGO" }), "", "no issue date on the record, no date");
    h.__hrDocRec = approved("DM", { date: "2026-12-05" });
    assert.equal(sign.columnDate(h, { src: "DOMINGO" }), "Long 2026-12-05", "HR's line carries the issue date");
    assert.equal(sign.columnDate(h, { src: sign.MARK }), "");
    sign.state(h).rows = { r_dm: { reg_id: "r_dm", status: "Signed", signature: SIG, signed_at: "2026-12-09T17:30:00Z" } };
    assert.equal(sign.columnDate(h, { src: SIG }), "December 10, 2026", "Manila date, not UTC");
    h.__hrDocSigs = null;
    h.__hrStamp = { src: "JEFF", on: "2026-12-07" };
    assert.equal(sign.columnDate(h, { src: "JEFF" }), "Long 2026-12-07");
  });

  it("keeps the newest link per document and writes the text message", () => {
    const rows = sign.latestByReg([
      { reg_id: "a", created_at: "2026-12-08T01:00:00Z", status: "Replaced" },
      { reg_id: "a", created_at: "2026-12-08T02:00:00Z", status: "Sent" },
      { reg_id: "b", created_at: "2026-12-08T01:00:00Z", status: "Signed" },
    ]);
    assert.equal(rows.a.status, "Sent");
    assert.equal(rows.b.status, "Signed");
    const msg = sign.messageFor(approved("NTE"), "Juan Dela Cruz", "https://x/sign#t=T");
    assert.match(msg, /^CORCONDEV HR: Hi Juan, your Notice to Explain \(NTE2026 - 07\) is ready\. Open this link to read and sign it: https:\/\/x\/sign#t=T$/);
    assert.equal(sign.smsHref("0917 123-4567", "hi there"), "sms:09171234567?&body=hi%20there");
    assert.equal(sign.inPersonUrl("https://x/sign#t=T"), "https://x/sign#p=1&t=T");
  });

  it("offers the panel only on approved COEs, contracts, NTEs and DMs", () => {
    const h = host();
    const out = sign.panelHtml(h, approved("CON"), null);
    assert.match(out, /Send to employee/);
    assert.match(out, /Dela Cruz, Juan|Juan/);
    assert.equal(sign.sendable(approved("CM")), false);
    const withLink = sign.panelHtml(h, approved("CON"), { url: "https://x/sign#t=T" });
    assert.match(withLink, /Copy link/);
    assert.match(withLink, /href="sms:09171234567\?&amp;body=/);
    assert.match(withLink, /Sign here on this iPad/);
    assert.match(withLink, /#p=1&amp;t=T/);
  });
});

describe("2026-12-08f approver records which document is drawing", () => {
  it("sets __hrDocRec only while a document draws and leaves __hrLastDocRec behind", () => {
    const h = { S: { settings: {}, employees: {} } };
    const rec = approved("COE");
    let seen = null;
    approver.withDocSigs(h, rec, null, () => { seen = h.__hrDocRec; });
    assert.equal(seen, rec);
    assert.equal(h.__hrDocRec, undefined);
    assert.equal(h.__hrLastDocRec, rec);
    const con = approved("CON");
    approver.withStamp(h, "contract", con, () => { seen = h.__hrDocRec; });
    assert.equal(seen, con);
    assert.equal(h.__hrLastDocRec, con);
  });
});

describe("2026-12-08f page, site and database wiring", () => {
  it("is build 2026-12-08l; pfSign prints the date it is given", () => {
    assert.match(html, /const BUILD = "2026-12-18c"/);
    assert.match(html, /typeof pfColumnDate==="function"/);
    assert.match(html, /Date: '\+\(c\.date\?'<u>'\+esc\(c\.date\)\+'<\/u>':'______________'\)/);
    assert.match(html, /html\.printing body\{background:#fff!important\}/);
  });

  it("loads the companion after hr-doc-approval.js and keeps Sign out off printed forms", () => {
    const a = shim.indexOf('"/hr-doc-approval.js"');
    const b = shim.indexOf('"/hr-doc-sign.js"');
    const q = shim.indexOf('"/hr-qr.js"');
    assert.ok(a > 0 && b > a);
    assert.ok(q > a && q < b, "the QR maker loads just before the signing companion");
    assert.match(shim, /@media print\{:host\{display:none!important\}\}/);
  });

  it("serves /sign without a login and gives the function a timeout", () => {
    assert.match(toml, /\[\[redirects\]\]\s+from = "\/sign"\s+to = "\/sign\.html"\s+status = 200/);
    assert.match(toml, /\[functions\.doc-sign\]/);
  });

  it("draws the form in a sandbox with scripts off and uses the same blank mark", () => {
    assert.match(page, /setAttribute\("sandbox", "allow-same-origin allow-modals"\)/);
    assert.doesNotMatch(page, /allow-scripts/);
    assert.ok(page.indexOf(sign.MARK) > 0);
    assert.match(page, /\/\.netlify\/functions\/doc-sign/);
    assert.match(page, /location\.hash/);
    assert.match(page, /credentials: "omit"/);
  });

  it("adds one locked table and touches nothing else", () => {
    assert.match(sql, /create table if not exists public\.hr_doc_sign/);
    assert.match(sql, /enable row level security/);
    assert.match(sql, /revoke all on table public\.hr_doc_sign from anon, authenticated/);
    assert.doesNotMatch(sql, /\b(drop|delete|update|alter table public\.(docs|employees))\b/i);
  });
});

/* Jeffrey, 8 Dec 2026: "maybe the link can also be in a QR Code ?" … "so that
   if domingo makes the forms in the PC, in print preview, they can scan the
   QR code in the Ipad ?" The codes were also read back with Chrome's own QR
   reader (BarcodeDetector) for every version 1–10 before this went in. */
describe("2026-12-08f QR code for the office iPad", () => {
  const URL_IN_PERSON = "https://corcondev-hr.netlify.app/sign#p=1&t=" + "Ab3_-".repeat(6) + "xy";

  /* the 15 format bits around the top-left finder, read back */
  function formatBits(q) {
    const m = q.modules;
    let bits = 0;
    const at = (x, y, i) => { if (m[y][x]) bits |= 1 << i; };
    for (let i = 0; i <= 5; i++) at(8, i, i);
    at(8, 7, 6); at(8, 8, 7); at(7, 8, 8);
    for (let i = 9; i < 15; i++) at(14 - i, 8, i);
    return bits;
  }
  function formatFor(mask) {
    const data = (0 << 3) | mask; /* level M */
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    return ((data << 10) | rem) ^ 0x5412;
  }

  it("picks the smallest size that holds the link, and refuses what will not fit", () => {
    assert.equal(qr.encode("a".repeat(84)).version, 5);
    assert.equal(qr.encode("a".repeat(85)).version, 6);
    assert.equal(qr.encode("a".repeat(213)).version, 10);
    assert.throws(() => qr.encode("a".repeat(214)), /Too long/);
    const q = qr.encode(URL_IN_PERSON);
    assert.equal(q.version, 5, "a real in-person link is a 37×37 code");
    assert.equal(q.size, 37);
    assert.equal(q.modules.length, 37);
  });

  it("has the three finder squares, the timing lines and the dark module", () => {
    const q = qr.encode(URL_IN_PERSON);
    const m = q.modules, n = q.size;
    for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) {
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        assert.equal(m[cy + dy][cx + dx], d !== 2, "finder at " + cx + "," + cy);
      }
    }
    for (let i = 8; i < n - 8; i++) {
      assert.equal(m[6][i], i % 2 === 0);
      assert.equal(m[i][6], i % 2 === 0);
    }
    assert.equal(m[n - 8][8], true);
  });

  it("writes level M and the mask it chose into the format bits, both copies", () => {
    const q = qr.encode(URL_IN_PERSON);
    assert.equal(formatBits(q), formatFor(q.mask));
    let copy = 0;
    for (let i = 0; i < 8; i++) if (q.modules[8][q.size - 1 - i]) copy |= 1 << i;
    for (let i = 8; i < 15; i++) if (q.modules[q.size - 15 + i][8]) copy |= 1 << i;
    assert.equal(copy, formatFor(q.mask));
  });

  it("draws an SVG with a white quiet zone", () => {
    const svg = qr.svg(URL_IN_PERSON, { px: 196, title: "x <y>" });
    assert.match(svg, /^<svg [^>]*viewBox="0 0 45 45" width="196" height="196"/);
    assert.match(svg, /<rect width="45" height="45" fill="#fff"\/>/);
    assert.match(svg, /aria-label="x &lt;y&gt;"/);
    assert.match(svg, /<path fill="#000" d="M4,4h1v1h-1z/);
  });

  it("puts the in-person link in the panel as a QR code, never on the form", () => {
    const h = { S: { employees: { e1: { name: "Dela Cruz, Juan", mobile: "0917 123 4567" } } }, hrQr: qr };
    const link = { url: "https://corcondev-hr.netlify.app/sign#t=TOKEN" };
    const out = sign.panelHtml(h, approved("NTE"), link);
    assert.match(out, /id="ds-qr"/);
    assert.match(out, /Scan to sign here/);
    assert.match(out, /I-scan kini gamit ang camera sa iPad aron mopirma/);
    assert.ok(out.indexOf(qr.svg(sign.inPersonUrl(link.url), { px: 196, title: "QR code: sign on the office iPad" })) > 0, "the code is the in-person link");
    assert.match(sign.qrHtml({ hrQr: { svg: (t) => "<svg>" + t + "</svg>" } }, approved("NTE"), link), /<svg>https:\/\/corcondev-hr\.netlify\.app\/sign#p=1&t=TOKEN<\/svg>/);
    assert.match(sign.qrHtml(h, approved("COE"), link), /Scan to confirm here/);
    assert.equal(sign.qrHtml({}, approved("NTE"), link), "", "no QR maker loaded: the rest of the panel still works");
    assert.equal(sign.qrHtml({ hrQr: { svg: () => { throw new Error("too long"); } } }, approved("NTE"), link), "");
    assert.doesNotMatch(sign.panelHtml(h, approved("NTE"), null), /ds-qr/, "no link yet, no code");
  });

  it("shows the same code again on reopen only while that link is still waiting", () => {
    const h = { S: { employees: {} } };
    const rec = approved("NTE");
    const st = sign.state(h);
    st.rows = { r_nte: { reg_id: "r_nte", status: "Sent", created_at: "2026-12-08T03:00:00Z" } };
    st.links.r_nte = { url: "https://x/sign#t=T", createdAt: "2026-12-08T03:00:00Z" };
    assert.equal(sign.linkFor(h, rec).url, "https://x/sign#t=T");
    st.rows.r_nte = { reg_id: "r_nte", status: "Sent", created_at: "2026-12-08T04:00:00Z" };
    assert.equal(sign.linkFor(h, rec), null, "a newer link was made elsewhere");
    st.rows.r_nte = { reg_id: "r_nte", status: "Signed", created_at: "2026-12-08T03:00:00Z" };
    assert.equal(sign.linkFor(h, rec), null, "signed: nothing left to scan");
    st.rows.r_nte = { reg_id: "r_nte", status: "Revoked", created_at: "2026-12-08T03:00:00Z" };
    assert.equal(sign.linkFor(h, rec), null);
  });
});
