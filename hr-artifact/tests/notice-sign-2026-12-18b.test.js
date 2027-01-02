"use strict";

/* Notices and written warnings: office iPad e-sign, with a QR code in the portal.
   Synthetic people only. Real notices are never stored in git. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { PDFDocument } = require("pdf-lib");

const ROOT = path.join(__dirname, "..");
const lib = require("../netlify/lib/notice-sign");
const fn = require("../netlify/functions/notice-sign");
const pdf = require("../public/hr-notice-pdf");
const page = require("../public/hr-notice-sign");
const admin = require("../public/hr-notice-admin");
const qr = require("../public/hr-qr");

const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
const shim = fs.readFileSync(path.join(ROOT, "public/claude-shim.js"), "utf8");
const noticePage = fs.readFileSync(path.join(ROOT, "public/notice.html"), "utf8");
const toml = fs.readFileSync(path.join(ROOT, "netlify.toml"), "utf8");
const sql = fs.readFileSync(path.join(ROOT, "supabase/migrations/20261218000001_hr_notice_sign.sql"), "utf8");

const NOW = new Date("2026-12-18T03:00:00.000Z");
const LATER = new Date("2026-12-18T04:30:00.000Z");
const SECRET = "notice-test-secret";
const SIG = "data:image/png;base64," + "A".repeat(900);

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function solidPng(w, h) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    const o = y * (w * 4 + 1);
    raw[o] = 0;
    for (let x = 0; x < w; x++) {
      const i = o + 1 + x * 4;
      raw[i] = (x * 17 + y * 3) & 255;
      raw[i + 1] = (x * 9 + 40) & 255;
      raw[i + 2] = (y * 13 + 20) & 255;
      raw[i + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const bytes = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  return "data:image/png;base64," + bytes.toString("base64");
}
const REAL_PNG = solidPng(160, 48);

function sample(extra) {
  return Object.assign({
    title: "Sample written warning",
    notice_date: "18 December 2026",
    to_line: "Alex Rivera, Employee",
    from_line: "Human Resources",
    subject: "Attendance",
    reference_line: "HR-NOTICE-001",
    issuer_name: "Sam Santos",
    issuer_title: "HR Officer",
    sections: [
      { type: "paragraph", text: "This is a sample notice used only to test the screen. It is not a real warning." },
      { type: "bullets", items: ["Be on time", "Tell your supervisor"] },
      { type: "table", title: "Schedule", headers: ["Item", "Detail"], rows: [["Shift", "Day"]], footer: ["Total", "1"] },
    ],
    prompts: [
      { key: "explanation", label: "Your explanation", helper: "Type it in your own words", required: true },
      { key: "note", label: "Anything else", helper: "", required: false },
    ],
    signers: [
      { name: "Alex Rivera", role: "Employee" },
      { name: "Jordan Cruz", role: "Witness" },
    ],
  }, extra || {});
}

function event(method, body, headers) {
  return {
    httpMethod: method,
    body: body ? JSON.stringify(body) : "",
    headers: Object.assign({ host: "corcondev-hr.netlify.app" }, headers || {}),
    queryStringParameters: {},
  };
}

function memoryStore() {
  const rows = [];
  function match(filter, row) {
    return String(filter).split("&").every(function (part) {
      const m = part.match(/^([a-z_]+)=(eq|neq)\.(.*)$/);
      if (!m) return true;
      const v = decodeURIComponent(m[3]);
      if (m[2] === "neq") return String(row[m[1]]) !== v;
      return String(row[m[1]]) === v;
    });
  }
  return {
    rows: rows,
    async insertRow(row) { rows.push(Object.assign({}, row)); return row; },
    async getById(id) { return rows.find((r) => r.id === id) || null; },
    async getByHash(hash) { return rows.find((r) => r.token_hash === hash) || null; },
    async patchRows(filter, patch) {
      const hit = rows.filter((r) => match(filter, r));
      hit.forEach((r) => Object.keys(patch).forEach((k) => { r[k] = patch[k]; }));
      return hit.map((r) => Object.assign({}, r));
    },
    async listRows() { return rows.map((r) => Object.assign({}, r)); },
  };
}

function setup(sessionOk) {
  const store = memoryStore();
  const handler = fn.makeHandler({
    store: store,
    now: () => NOW,
    secret: SECRET,
    session: () => (sessionOk === false ? null : { email: "hr@example.com" }),
  });
  return { store, handler };
}

function tokenOf(url) {
  return String(url).split("#t=")[1];
}

describe("notice links keep the token out of the row", () => {
  it("stores a hash and a cipher, and the cipher opens back to the token", () => {
    const made = lib.createRow(sample(), { email: "hr@example.com" }, NOW, SECRET);
    assert.equal(made.error, undefined);
    assert.ok(made.token.length >= 32);
    assert.equal(made.row.token_hash, lib.tokenHash(made.token));
    assert.match(made.row.token_hash, /^[0-9a-f]{64}$/);
    assert.notEqual(made.row.token_cipher, made.token);
    assert.equal(lib.openToken(made.row.token_cipher, SECRET), made.token);
    assert.equal(JSON.stringify(made.row).includes(made.token), false);
    assert.equal(made.row.status, "open");
    assert.equal(made.row.created_by, "hr@example.com");
    assert.equal(made.row.signers.length, 2);
    assert.equal(made.row.signers[0].name, "Alex Rivera");
    assert.equal(made.row.signers[1].name, "Jordan Cruz");
    assert.equal(made.row.prompts[0].required, true);
    assert.equal(made.row.prompts[1].required, false);
    assert.equal(made.row.sections[2].type, "table");
    assert.deepEqual(made.row.sections[2].rows, [["Shift", "Day"]]);
  });

  it("refuses a short token and puts a good one in the fragment", () => {
    assert.equal(lib.tokenHash(""), "");
    assert.equal(lib.tokenHash("short"), "");
    assert.equal(lib.tokenHash("x".repeat(40) + "'"), "");
    assert.equal(lib.linkUrl("https://corcondev-hr.netlify.app/", "TOKEN"), "https://corcondev-hr.netlify.app/notice#t=TOKEN");
  });

  it("needs a title and at least one named signer", () => {
    assert.equal(lib.createRow({ title: "A" }, {}, NOW, SECRET).error.code, "bad_request");
    assert.equal(lib.createRow({ title: "Sample", signers: [] }, {}, NOW, SECRET).error.code, "no_signers");
    assert.equal(lib.createRow({ title: "Sample", signers: [{ name: "A" }] }, {}, NOW, SECRET).error.code, "no_signers");
    assert.equal(lib.createRow(sample(), {}, NOW, "").error.code, "not_configured");
  });
});

describe("drafts, one signature, then the second", () => {
  const made = lib.createRow(sample(), { email: "hr@example.com" }, NOW, SECRET);
  const row = () => JSON.parse(JSON.stringify(made.row));

  it("saves a draft without signing, and drops unknown keys", () => {
    const out = lib.draftPatch(row(), { responses: { explanation: "I was late once.", extra: "nope" } }, NOW);
    assert.equal(out.status, 200);
    assert.equal(out.patch.responses.explanation, "I was late once.");
    assert.equal(out.patch.responses.extra, undefined);
    assert.equal(out.patch.status, undefined);
    assert.equal(out.patch.signers, undefined);
  });

  it("refuses a signature until the required answer is filled in", () => {
    const out = lib.signPatch(row(), {
      responses: { note: "optional only" },
      signatures: [{ signer_id: "s1", signature_png: SIG }],
    }, { ip: "203.0.113.5", userAgent: "iPad" }, NOW);
    assert.equal(out.status, 400);
    assert.equal(out.error.code, "required");
    assert.match(out.error.error, /Your explanation/);
  });

  it("signs one person, stamps Manila time, and leaves the other pad open", () => {
    const out = lib.signPatch(row(), {
      responses: { explanation: "Traffic on the way in." },
      signatures: [{ signer_id: "s1", signature_png: SIG }],
    }, { ip: "203.0.113.5", userAgent: "Mozilla/5.0 (iPad)" }, NOW);
    assert.equal(out.status, 200);
    assert.equal(out.patch.status, "partially_signed");
    assert.equal(out.patch.signers[0].signed_at, "2026-12-18T03:00:00.000Z");
    assert.equal(out.patch.signers[0].signed_at_manila, "2026-12-18T11:00:00+08:00");
    assert.equal(out.patch.signers[0].ip, "203.0.113.5");
    assert.equal(out.patch.signers[0].signature_png, SIG);
    assert.equal(out.patch.signers[1].signed_at, "");
    assert.equal(out.patch.signers[1].signature_png, "");
    const pub = lib.publicView(Object.assign({}, row(), out.patch));
    assert.equal(pub.signers[0].signature_png, SIG);
    assert.equal(pub.signers[0].ip, undefined);
    assert.equal(pub.created_by, undefined);
    assert.doesNotMatch(JSON.stringify(pub), /203\.0\.113\.5|hr@example.com|token_cipher|token_hash/);
  });

  it("does not replace a signature that is already there", () => {
    const partial = lib.signPatch(row(), {
      responses: { explanation: "Traffic on the way in." },
      signatures: [{ signer_id: "s1", signature_png: SIG }],
    }, { ip: "203.0.113.5", userAgent: "iPad" }, NOW);
    const current = Object.assign({}, row(), partial.patch, { status: "partially_signed" });
    const other = "data:image/png;base64," + "B".repeat(900);
    const done = lib.signPatch(current, {
      responses: { explanation: "Traffic on the way in.", note: "No further comment." },
      signatures: [
        { signer_id: "s1", signature_png: other },
        { signer_id: "s2", signature_png: other },
      ],
    }, { ip: "203.0.113.9", userAgent: "iPad" }, LATER);
    assert.equal(done.status, 200);
    assert.equal(done.patch.status, "completed");
    assert.equal(done.patch.signers[0].signature_png, SIG);
    assert.equal(done.patch.signers[0].signed_at, NOW.toISOString());
    assert.equal(done.patch.signers[0].ip, "203.0.113.5");
    assert.equal(done.patch.signers[1].signature_png, other);
    assert.equal(done.patch.signers[1].signed_at, LATER.toISOString());
    assert.equal(done.patch.signers[1].signed_at_manila, "2026-12-18T12:30:00+08:00");
    assert.equal(done.patch.responses.note, "No further comment.");
  });

  it("locks the notice once everyone has signed", () => {
    const partial = lib.signPatch(row(), {
      responses: { explanation: "Traffic on the way in." },
      signatures: [{ signer_id: "s1", signature_png: SIG }, { signer_id: "s2", signature_png: SIG }],
    }, {}, NOW);
    const current = Object.assign({}, row(), partial.patch);
    assert.equal(current.status, "completed");
    assert.equal(lib.draftPatch(current, { responses: { explanation: "changed" } }, LATER).error.code, "locked");
    assert.equal(lib.signPatch(current, {
      responses: { explanation: "Traffic on the way in." },
      signatures: [{ signer_id: "s1", signature_png: SIG }],
    }, {}, LATER).error.code, "locked");
  });

  it("rejects an empty box, an unknown signer, and a bad token shape", () => {
    const base = row();
    assert.equal(lib.signPatch(base, { responses: { explanation: "Yes" }, signatures: [] }, {}, NOW).error.code, "no_signature");
    assert.equal(lib.signPatch(base, {
      responses: { explanation: "Yes" },
      signatures: [{ signer_id: "s1", signature_png: "data:image/png;base64,AAAA" }],
    }, {}, NOW).error.code, "no_signature");
    assert.equal(lib.signPatch(base, {
      responses: { explanation: "Yes" },
      signatures: [{ signer_id: "nope", signature_png: SIG }],
    }, {}, NOW).error.code, "bad_signer");
    assert.equal(lib.draftPatch(null, {}, NOW).status, 404);
  });
});

describe("the notice-sign function", () => {
  it("makes a notice only for a signed-in HR user and returns the iPad link", async () => {
    const closed = setup(false);
    const denied = await closed.handler(event("POST", Object.assign({ action: "create" }, sample())));
    assert.equal(denied.statusCode, 401);
    const { handler, store } = setup();
    const res = await handler(event("POST", Object.assign({ action: "create" }, sample())));
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.match(body.url, /^https:\/\/corcondev-hr\.netlify\.app\/notice#t=[A-Za-z0-9_-]{32}$/);
    assert.equal(store.rows[0].id, body.id);
    assert.equal(store.rows[0].token_hash, lib.tokenHash(body.token));
    assert.equal(JSON.stringify(store.rows[0]).includes(body.token), false);
  });

  it("rejects a token that is only in the query string", async () => {
    const { handler } = setup(false);
    const res = await handler({
      httpMethod: "GET",
      headers: {},
      queryStringParameters: { t: "a".repeat(32) },
    });
    assert.equal(res.statusCode, 400);
  });

  it("reads the notice with the header token and no login", async () => {
    const made = lib.createRow(sample(), {}, NOW, SECRET);
    const store = memoryStore();
    store.rows.push(made.row);
    const open = fn.makeHandler({ store: store, now: () => NOW, secret: SECRET, session: () => null });
    const res = await open(event("GET", null, { "x-notice-token": made.token }));
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.notice.title, "Sample written warning");
    assert.equal(body.notice.prompts[0].key, "explanation");
    assert.equal(body.notice.token, undefined);
    assert.doesNotMatch(JSON.stringify(body), new RegExp(made.token));
    const missing = await open(event("GET", null, { "x-notice-token": "b".repeat(32) }));
    assert.equal(missing.statusCode, 404);
  });

  it("saves a draft, signs one person, then the other, then locks", async () => {
    const store = memoryStore();
    let clock = NOW;
    const ended = [];
    const handler = fn.makeHandler({
      ended: async (ref) => { ended.push(ref); },
      store: store,
      now: () => clock,
      secret: SECRET,
      session: () => ({ email: "hr@example.com" }),
    });
    const created = JSON.parse((await handler(event("POST", Object.assign({ action: "create" }, sample())))).body);
    const token = created.token;
    const draft = await handler(event("POST", {
      action: "save_draft",
      token: token,
      responses: { explanation: "I overslept.", junk: "drop me" },
    }));
    assert.equal(draft.statusCode, 200);
    const drafted = JSON.parse(draft.body).notice;
    assert.equal(drafted.responses.explanation, "I overslept.");
    assert.equal(drafted.responses.junk, undefined);
    assert.equal(drafted.status, "open");
    assert.equal(drafted.signers[0].signed_at, "");

    const blocked = await handler(event("POST", {
      action: "sign",
      token: token,
      responses: { explanation: "   " },
      signatures: [{ signer_id: "s1", signature_png: SIG }],
    }));
    assert.equal(blocked.statusCode, 400);
    assert.equal(JSON.parse(blocked.body).code, "required");
    assert.equal(store.rows[0].signers[0].signed_at, "");

    const first = await handler(event("POST", {
      action: "sign",
      token: token,
      responses: { explanation: "I overslept." },
      signatures: [{ signer_id: "s1", signature_png: SIG }],
    }, { "x-nf-client-connection-ip": "203.0.113.5", "user-agent": "iPad" }));
    assert.equal(first.statusCode, 200);
    const partial = JSON.parse(first.body).notice;
    assert.equal(partial.status, "partially_signed");
    assert.deepEqual(ended, []);
    assert.ok(partial.signers[0].signed_at);
    assert.equal(partial.signers[1].signature_png, "");
    assert.equal(partial.signers[0].ip, undefined);

    clock = LATER;
    const second = await handler(event("POST", {
      action: "sign",
      token: token,
      responses: { explanation: "I overslept." },
      signatures: [{ signer_id: "s1", signature_png: "data:image/png;base64," + "C".repeat(900) }, { signer_id: "s2", signature_png: REAL_PNG }],
    }, { "user-agent": "iPad" }));
    assert.equal(second.statusCode, 200);
    const done = JSON.parse(second.body).notice;
    assert.equal(done.status, "completed");
    assert.deepEqual(ended, ["notice:" + store.rows[0].id], "the signing tablet closes the paper");
    assert.equal(done.locked, true);
    assert.equal(done.signers[0].signature_png, SIG);
    assert.equal(done.signers[1].signature_png, REAL_PNG);

    const locked = await handler(event("POST", {
      action: "save_draft",
      token: token,
      responses: { explanation: "changed after signing" },
    }));
    assert.equal(locked.statusCode, 409);
    assert.equal(JSON.parse(locked.body).code, "locked");
    assert.equal(store.rows[0].responses.explanation, "I overslept.");
    const resigned = await handler(event("POST", {
      action: "sign",
      token: token,
      responses: { explanation: "I overslept." },
      signatures: [{ signer_id: "s2", signature_png: SIG }],
    }));
    assert.equal(resigned.statusCode, 409);
  });

  it("lists a summary and, for HR, the shareable URL", async () => {
    const { handler } = setup();
    const created = JSON.parse((await handler(event("POST", Object.assign({ action: "create" }, sample())))).body);
    await handler(event("POST", {
      action: "sign",
      token: created.token,
      responses: { explanation: "Noted." },
      signatures: [{ signer_id: "s1", signature_png: SIG }],
    }));
    const list = JSON.parse((await handler(event("POST", { action: "list" }))).body);
    assert.equal(list.notices.length, 1);
    assert.equal(list.notices[0].status, "partially_signed");
    assert.equal(list.notices[0].signer_summary.signed, 1);
    assert.equal(list.notices[0].signer_summary.total, 2);
    assert.equal(list.notices[0].signer_summary.signers[0].name, "Alex Rivera");
    assert.doesNotMatch(JSON.stringify(list), /signature_png|token_cipher|#t=/);
    const full = JSON.parse((await handler(event("POST", { action: "get", id: created.id }))).body);
    assert.equal(full.notice.url, created.url);
    assert.equal(full.notice.token, created.token);
    assert.equal(full.notice.signers[0].signature_png, SIG);
    assert.equal(full.notice.responses.explanation, "Noted.");
    const anon = fn.makeHandler({ store: memoryStore(), now: () => NOW, secret: SECRET, session: () => null });
    assert.equal((await anon(event("POST", { action: "list" }))).statusCode, 401);
  });

  it("retries a save when the row moved, and reports a conflict if it keeps moving", async () => {
    const { store, handler } = setup(false);
    const made = lib.createRow(sample(), {}, NOW, SECRET);
    store.rows.push(made.row);
    let skips = 0;
    const flaky = Object.assign({}, store, {
      async patchRows(filter, patch) {
        skips += 1;
        if (skips === 1) return [];
        return store.patchRows(filter, patch);
      },
    });
    const retry = fn.makeHandler({ store: flaky, now: () => NOW, secret: SECRET, session: () => null });
    const ok = await retry(event("POST", { action: "save_draft", token: made.token, responses: { explanation: "Kept." } }));
    assert.equal(ok.statusCode, 200);
    assert.equal(JSON.parse(ok.body).notice.responses.explanation, "Kept.");
    const stuck = Object.assign({}, store, { async patchRows() { return []; } });
    const fail = fn.makeHandler({ store: stuck, now: () => NOW, secret: SECRET, session: () => null });
    const conflict = await fail(event("POST", { action: "save_draft", token: made.token, responses: { explanation: "Nope." } }));
    assert.equal(conflict.statusCode, 409);
    assert.equal(JSON.parse(conflict.body).code, "conflict");
  });
});

describe("the iPad page and the signed PDF", () => {
  const notice = {
    id: "ntc_test",
    title: "Sample written warning",
    notice_date: "18 December 2026",
    to_line: "Alex Rivera, Employee",
    from_line: "Human Resources",
    subject: "Attendance",
    reference_line: "HR-NOTICE-001",
    issuer_name: "Sam Santos",
    issuer_title: "HR Officer",
    status: "partially_signed",
    locked: false,
    sections: sample().sections,
    prompts: sample().prompts,
    responses: { explanation: "I overslept.", note: "" },
    signers: [
      { id: "s1", name: "Alex Rivera", role: "Employee", signed_at: NOW.toISOString(), signed_at_manila: "2026-12-18T11:00:00+08:00", signature_png: REAL_PNG },
      { id: "s2", name: "Jordan Cruz", role: "Witness", signed_at: "", signature_png: "" },
    ],
  };

  it("draws the notice, the answers, and one pad per signer", () => {
    const out = page.pageHtml(notice);
    assert.match(out, /CORRO CONSTRUCTION DEVELOPMENT AND TRADE CORPORATION/);
    assert.match(out, /Sample written warning/);
    assert.match(out, /Alex Rivera, Employee/);
    assert.match(out, /Attendance/);
    assert.match(out, /<th>Item<\/th>/);
    assert.match(out, /<td>Day<\/td>/);
    assert.match(out, /<li>Be on time<\/li>/);
    assert.match(out, /data-prompt="explanation"/);
    assert.match(out, /I overslept\./);
    assert.match(out, /id="save-draft"/);
    assert.match(out, /Save &amp; Sign/);
    assert.match(out, /touch-action:none/);
    assert.match(out, /data-signer="s1"/);
    assert.match(out, /data-locked="1"/);
    assert.match(out, /Jordan Cruz/);
    assert.match(out, /Issued &amp; Reviewed By/);
    assert.match(out, /Sam Santos/);
    assert.match(out, /id="download-pdf"/);
    assert.equal(page.missingRequired(notice.prompts, { explanation: "  " })[0], "Your explanation");
    assert.deepEqual(page.missingRequired(notice.prompts, { explanation: "Yes" }), []);
    assert.equal(page.draftLabel("a", "a", false), "Draft saved");
    assert.equal(page.draftLabel("a", "b", false), "Not saved yet");
    assert.equal(page.draftLabel("a", "b", true), "Saving draft…");
    assert.equal(page.statusLabel("partially_signed"), "Partially Signed");
    assert.equal(page.statusLabel("completed"), "Completed");
    assert.equal(page.COMPANY, pdf.COMPANY);
  });

  it("keeps the pad from scrolling the page, on the notice stylesheet", () => {
    assert.match(noticePage, /touch-action:\s*none/);
    assert.match(noticePage, /min-height:\s*48px/);
    assert.match(noticePage, /orientation:\s*landscape/);
    assert.match(noticePage, /orientation:\s*portrait/);
    assert.match(noticePage, /pdf-lib\.min\.js/);
    assert.match(noticePage, /hr-notice-sign\.js/);
    assert.match(noticePage, /viewport-fit=cover/);
  });

  it("plans a formal PDF and writes a multi-page file with the signature", async () => {
    const blocks = pdf.planBlocks(notice);
    assert.equal(blocks[0].text, pdf.COMPANY);
    assert.ok(blocks.some((b) => b.kind === "table" && b.headers[0] === "Item" && b.rows[0][1] === "Day"));
    assert.ok(blocks.some((b) => b.kind === "response" && b.text === "I overslept."));
    assert.ok(blocks.some((b) => b.kind === "signature" && b.name === "Alex Rivera" && b.png === REAL_PNG));
    assert.ok(blocks.some((b) => b.kind === "signature" && b.name === "Jordan Cruz" && !b.signed_at));
    assert.equal(blocks[blocks.length - 1].kind, "issuer");
    assert.equal(blocks[blocks.length - 1].name, "Sam Santos");
    const wrapped = pdf.wrapLines("one two three four", { widthOfTextAtSize: (t) => t.length * 10 }, 10, 70);
    assert.ok(wrapped.length >= 2);
    const bytes = await pdf.buildNoticePdf(notice);
    assert.equal(Buffer.from(bytes).subarray(0, 5).toString(), "%PDF-");
    const doc = await PDFDocument.load(bytes);
    assert.ok(doc.getPageCount() >= 1);
    const long = Object.assign({}, notice, {
      sections: Array.from({ length: 50 }, (_, i) => ({ type: "paragraph", text: "Sample paragraph " + i + " " + "word ".repeat(40) })),
    });
    const many = await pdf.buildNoticePdf(long);
    const manyDoc = await PDFDocument.load(many);
    assert.ok(manyDoc.getPageCount() >= 2);
    const bare = await pdf.buildNoticePdf(Object.assign({}, notice, { signers: notice.signers.map((s) => Object.assign({}, s, { signature_png: "" })) }));
    assert.ok(Buffer.from(bytes).length > Buffer.from(bare).length);
  });
});

describe("the HR portal panel", () => {
  it("lists statuses and builds a create payload from the form", () => {
    const list = admin.listHtml([
      { id: "ntc_1", title: "Sample written warning", subject: "Attendance", notice_date: "18 December 2026", status: "open", signer_summary: { signed: 0, total: 2 } },
      { id: "ntc_2", title: "Sample notice", subject: "Tools", notice_date: "18 December 2026", status: "partially_signed", signer_summary: { signed: 1, total: 2 } },
      { id: "ntc_3", title: "Sample completed", subject: "Shift", notice_date: "18 December 2026", status: "completed", signer_summary: { signed: 2, total: 2 } },
    ], "");
    assert.match(list, /Notices &amp; Warnings \(E-Sign\)/);
    assert.match(list, />Open</);
    assert.match(list, /Partially Signed/);
    assert.match(list, /Completed/);
    assert.match(list, /data-ns-qr="ntc_1"/);
    assert.match(list, /1 of 2 signed/);
    const draft = {
      title: "Sample written warning",
      notice_date: "18 December 2026",
      to_line: "Alex Rivera, Employee",
      from_line: "Human Resources",
      subject: "Attendance",
      reference_line: "HR-NOTICE-001",
      issuer_name: "Sam Santos",
      issuer_title: "HR Officer",
      sections: [
        { type: "paragraph", text: "  " },
        { type: "paragraph", text: "Please read this sample." },
        { type: "bullets", items: ["Be on time"] },
        { type: "table", title: "Schedule", headers: ["Item", "Detail"], rows: [["Shift", "Day"]], footer: [] },
      ],
      prompts: [
        { label: "Your explanation", helper: "In your own words", required: true },
        { label: "", helper: "", required: false },
      ],
      signers: [
        { name: "Alex Rivera", role: "Employee" },
        { name: "A", role: "Witness" },
      ],
    };
    const made = admin.payloadFromDraft(draft);
    assert.equal(made.ok, true);
    assert.equal(made.body.sections.length, 3);
    assert.equal(made.body.sections[0].text, "Please read this sample.");
    assert.equal(made.body.prompts.length, 1);
    assert.equal(made.body.signers.length, 1);
    assert.equal(made.body.signers[0].name, "Alex Rivera");
    assert.equal(admin.payloadFromDraft({ title: "", signers: [{ name: "Alex Rivera" }] }).ok, false);
    const form = admin.formHtml(admin.blankDraft());
    assert.match(form, /<input data-signer-name /);
    assert.match(form, /<input data-f="issuer_name"/);
    assert.match(form, /data-ns-add="table"/);
    const detail = admin.detailHtml({
      id: "ntc_1",
      title: "Sample written warning",
      status: "completed",
      notice_date: "18 December 2026",
      to_line: "Alex Rivera",
      prompts: [{ key: "explanation", label: "Your explanation" }],
      responses: { explanation: "I overslept." },
      signers: [{ name: "Alex Rivera", role: "Employee", signed_at: NOW.toISOString(), signed_at_manila: "2026-12-18T11:00:00+08:00", signature_png: REAL_PNG }],
      issuer_name: "Sam Santos",
      issuer_title: "HR Officer",
      url: "https://corcondev-hr.netlify.app/notice#t=abc",
    });
    assert.match(detail, /I overslept\./);
    assert.match(detail, /Issued &amp; Reviewed By/);
    assert.match(detail, /Download signed PDF/);
  });

  it("reads the form fields and draws a QR for the iPad link", () => {
    function box(value, extra) {
      return { value: value, checked: !!(extra && extra.checked), getAttribute: (k) => (extra && extra[k]) || "" };
    }
    function block(type, kids, extra) {
      return {
        getAttribute: (k) => (k === "data-sec-type" ? type : (extra && extra[k]) || ""),
        querySelector: (sel) => kids[sel] || null,
      };
    }
    const root = {
      querySelectorAll: (sel) => {
        if (sel === "[data-f]") return [
          box("Sample written warning", { "data-f": "title" }),
          box("Alex Rivera, Employee", { "data-f": "to_line" }),
          box("Sam Santos", { "data-f": "issuer_name" }),
        ];
        if (sel === "[data-sec]") return [
          block("paragraph", { "[data-sec-text]": box("Please read this sample.") }),
          block("table", {
            "[data-sec-title]": box("Schedule"),
            "[data-sec-headers]": box("Item, Detail"),
            "[data-sec-rows]": box("Shift | Day"),
            "[data-sec-footer]": box("Total, 1"),
          }),
        ];
        if (sel === "[data-prompt]") return [
          block("", {
            "[data-prompt-label]": box("Your explanation"),
            "[data-prompt-helper]": box("In your own words"),
            "[data-prompt-required]": box("", { checked: true }),
          }),
        ];
        if (sel === "[data-signer]") return [
          block("", { "[data-signer-name]": box("Alex Rivera"), "[data-signer-role]": box("Employee") }),
          block("", { "[data-signer-name]": box("Jordan Cruz"), "[data-signer-role]": box("Witness") }),
        ];
        return [];
      },
    };
    const draft = admin.fieldsFromDom(root);
    assert.equal(draft.title, "Sample written warning");
    assert.equal(draft.sections[1].headers[0], "Item");
    assert.deepEqual(draft.sections[1].rows[0], ["Shift", "Day"]);
    assert.equal(draft.prompts[0].required, true);
    assert.equal(draft.signers[1].name, "Jordan Cruz");
    const made = admin.payloadFromDraft(draft);
    assert.equal(made.ok, true);
    const url = "https://corcondev-hr.netlify.app/notice#t=" + "a".repeat(32);
    const svg = qr.svg(url, { px: 220, title: "QR code: sign this notice on the office iPad" });
    const panel = admin.qrPanelHtml(url, svg);
    assert.match(panel, /id="ns-qr"/);
    assert.match(panel, /Download QR PNG/);
    assert.ok(panel.includes(url));
    assert.ok(panel.includes("<svg"));
    const plan = admin.qrPaintPlan(qr, url, 640);
    assert.ok(plan.size >= 21);
    assert.ok(plan.dark > 50);
    assert.equal(admin.statusLabel("open"), "Open");
  });
});

describe("wiring", () => {
  it("registers the function, the /notice page, and the portal screen", () => {
    assert.match(toml, /\[functions\.notice-sign\]\s+timeout = 20/);
    assert.match(toml, /from = "\/notice"\s+to = "\/notice\.html"\s+status = 200/);
    assert.match(shim, /loadCompanion\("\/hr-notice-admin\.js", "data-hr-notice-admin"\)/);
    assert.match(shim, /loadCompanion\("\/hr-notice-pdf\.js", "data-hr-notice-pdf"\)/);
    assert.match(html, /src="\/hr-notice-admin\.js"/);
    assert.match(html, /data-hr-notice-admin="1"/);
    assert.match(html, /const BUILD = "2026-12-18c"/);
    assert.match(sql, /create table if not exists public\.hr_notice_signs/);
    assert.match(sql, /token_hash text not null/);
    assert.match(sql, /token_cipher text not null/);
    assert.match(sql, /sections jsonb not null default '\[\]'::jsonb/);
    assert.match(sql, /prompts jsonb not null default '\[\]'::jsonb/);
    assert.match(sql, /responses jsonb not null default '\{\}'::jsonb/);
    assert.match(sql, /signers jsonb not null default '\[\]'::jsonb/);
    assert.match(sql, /status text not null default 'open'/);
    assert.match(sql, /created_at timestamptz not null default now\(\)/);
    assert.match(sql, /updated_at timestamptz not null default now\(\)/);
    assert.match(sql, /hr_notice_signs \(status, created_at desc\)/);
    assert.match(sql, /enable row level security/);
    assert.match(sql, /revoke all on table public\.hr_notice_signs from public, anon, authenticated/);
    assert.doesNotMatch(sql, /create policy/i);
    assert.doesNotMatch(sql, /Alex Rivera|Jordan Cruz|Sam Santos/);
  });
});
