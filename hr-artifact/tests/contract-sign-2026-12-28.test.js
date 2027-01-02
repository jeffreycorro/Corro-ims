"use strict";

/* 2026-12-28 — contracts signed on the office iPad in order: the employee,
   the president, then the witness, with a photo kept as an attachment. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const lib = require("../netlify/lib/contract-sign");
const fn = require("../netlify/functions/contract-sign");
const op = require("../netlify/lib/hr-operator");
const ui = require("../public/hr-contract-sign");
const index = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");

const SECRET = "test-secret";
const NOW = new Date("2026-12-28T03:00:00Z");
const SIG = (c) => "data:image/png;base64," + c.repeat(2000);
const JPEG = "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(9000, 7)]).toString("base64");
const NAMES = { empName: "Juan Santos Dela Cruz", companyName: "Pedro R. Reyes", witnessName: "Maria L. Garcia" };
const PRESIDENT = { email: op.JEFFREY_EMAILS[0], role: "admin" };

function extractFunction(name) {
  const start = index.indexOf("function " + name + "(");
  let i = index.indexOf("{", start), depth = 0;
  for (; i < index.length; i += 1) {
    if (index[i] === "{") depth += 1;
    else if (index[i] === "}" && --depth === 0) return index.slice(start, i + 1);
  }
  throw new Error("missing " + name);
}

/* The portal's own drawing code and its own renewal form. */
function portal() {
  const at = index.indexOf('id:"t_projrenew_ccd"');
  const from = index.indexOf("body:`", at) + 6;
  const body = index.slice(from, index.indexOf("`", from));
  const host = { S: { settings: {}, docreg: {}, templates: {} } };
  host.window = host;
  vm.createContext(host);
  vm.runInContext('function esc(s){return String(s==null?"":s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",\'"\':"&quot;"}[c]));}'
    + ["mergeDoc", "mergeHTML", "pfTable", "pfSignPlain", "proseHTML"].map(extractFunction).join("\n")
    + "\nfunction paperBody(t){ return proseHTML(t,{}); }", host);
  return { host, body };
}

function filled(body, skip) {
  const v = { PRESIDENT: NAMES.companyName, FULL_NAME: NAMES.empName };
  return body.replace(/\{\{([A-Z_]+)\}\}/g, (all, k) => (k === skip ? all : v[k] || "x"));
}

function reg(extra) {
  return Object.assign({ id: "r1", seriesKey: "CON", no: "2027 - 99", empId: "e1", status: "Issued", approverStatus: "For approval" }, extra || {});
}

function drawn(skip) {
  const p = portal();
  return ui.draw(p.host, reg({ body: filled(p.body, skip) }), NAMES.witnessName);
}

function setup(opts) {
  opts = opts || {};
  const rows = [], photos = {}, ended = [];
  const state = { session: { email: "staff@example.com", role: "hr" }, now: NOW };
  const store = {
    async regDoc(id) { return id === "r1" ? opts.reg || reg() : null; },
    async getRow(id) { const r = rows.find((x) => x.id === id); return r ? structuredClone(r) : null; },
    async rowsFor(ids) { return structuredClone(rows.filter((r) => r.status !== "Stopped" && (!ids || ids.includes(r.reg_id)))); },
    async insertRow(r) { rows.push(structuredClone(r)); },
    async patchRow(id, rev, patch) {
      if (opts.race) { opts.race(rows); opts.race = null; }
      const r = rows.find((x) => x.id === id && x.rev === rev && x.status === "Open");
      return r ? structuredClone(Object.assign(r, structuredClone(patch))) : null;
    },
    async putPhoto(p, b) { photos[p] = b; },
    async dropPhoto(p) { delete photos[p]; },
    async photoUrl(p) { return "https://files.example/" + p; },
  };
  const handler = fn.makeHandler({ store, ended: async (ref) => { ended.push(ref); }, secret: SECRET, now: () => state.now, session: () => state.session });
  async function post(body) {
    const res = await handler({ httpMethod: "POST", headers: { host: "corcondev-hr.netlify.app", "x-nf-client-connection-ip": "203.0.113.9" }, body: JSON.stringify(body) });
    return Object.assign({ http: res.statusCode }, JSON.parse(res.body));
  }
  const create = (extra) => post(Object.assign({ action: "create", regId: "r1", html: drawn().html }, NAMES, extra || {}));
  const link = async () => {
    const st = await post({ action: "status", regIds: ["r1"] });
    const u = new URLSearchParams(st.signings[0].turn.url.split("#")[1]);
    return { id: u.get("c"), token: u.get("t") };
  };
  const sign = (l, name, c) => post(Object.assign({ action: "sign", name, signature: SIG(c), agree: true }, l));
  return { rows, photos, ended, state, post, create, link, sign };
}

describe("2026-12-28 drawing the contract for signing", () => {
  it("marks one line each for the employee, the company and the witness on the renewal form", () => {
    const d = drawn();
    lib.ORDER.forEach((k) => assert.equal(d.html.split(lib.markOf(k) + '"').length - 1, 1, k));
    assert.deepEqual({ ...d.names }, { employee: NAMES.empName, company: NAMES.companyName });
    assert.ok(d.html.includes(NAMES.witnessName), "the witness's name is printed on the line");
    assert.match(d.html, /NOTARY PUBLIC/);
  });
  it("puts the portal's own signature drawing back afterwards", () => {
    const p = portal(), before = p.host.pfSignPlain;
    ui.draw(p.host, reg({ body: filled(p.body) }), "W One");
    assert.equal(p.host.pfSignPlain, before);
  });
  it("offers the panel only while the contract is unsigned", () => {
    assert.equal(ui.eligible(reg()), true);
    assert.equal(ui.eligible(reg({ pdfIncludesSignature: true })), false);
    assert.equal(ui.eligible(reg({ seriesKey: "NTE" })), false);
    assert.equal(ui.eligible(reg({ status: "Void" })), false);
  });
});

describe("2026-12-28 starting a signing", () => {
  it("needs a portal sign-in", async () => {
    const t = setup();
    t.state.session = null;
    assert.equal((await t.create()).http, 401);
  });
  it("refuses a contract with a blank rate", async () => {
    const t = setup();
    const out = await t.create({ html: drawn("DAILY_RATE").html });
    assert.equal(out.code, "has_blanks");
    assert.match(out.error, /daily rate/);
    assert.equal(t.rows.length, 0);
  });
  it("refuses a form without a line for each signer, and a witness who is a party", async () => {
    const t = setup();
    assert.equal((await t.create({ html: "<p>no lines</p>" })).code, "no_line");
    assert.equal((await t.create({ witnessName: "Reyes, Pedro R." })).code, "bad_witness");
  });
  it("refuses a contract that is void or already stamped", async () => {
    assert.equal((await setup({ reg: reg({ status: "Void" }) }).create()).code, "void");
    assert.equal((await setup({ reg: reg({ pdfIncludesSignature: true }) }).create()).code, "already_stamped");
  });
  it("keeps no raw token, and gives HR only the link of the person whose turn it is", async () => {
    const t = setup();
    const out = await t.create();
    assert.equal(out.http, 200);
    assert.equal(out.signing.turn.key, "employee");
    const { token } = await t.link();
    assert.equal(JSON.stringify(t.rows).includes(token), false);
    assert.equal((JSON.stringify(out).match(/#c=/g) || []).length, 1);
  });
});

describe("2026-12-28 the order", () => {
  it("goes employee, president, witness, and ends with all three on the contract", async () => {
    const t = setup();
    await t.create();
    const e = await t.link();
    assert.equal((await t.sign(e, "Juan Dela Cruz", "A")).next, NAMES.companyName);
    const c = await t.link();
    t.state.session = PRESIDENT;
    assert.equal((await t.sign(c, "Pedro Reyes", "B")).next, NAMES.witnessName);
    t.state.session = null;
    t.state.session = { email: "staff@example.com", role: "hr" };
    const w = await t.link();
    t.state.session = null;
    const last = await t.sign(w, "Maria Garcia", "C");
    assert.equal(last.status, "Signed");
    t.state.session = { email: "staff@example.com", role: "hr" };
    const f = (await t.post({ action: "file", id: e.id })).file;
    ["A", "B", "C"].forEach((x) => assert.equal(f.html.split(SIG(x) + '"').length - 1, 1));
    assert.equal(f.html.includes("#employee"), false);
    assert.equal(t.rows[0].signers[1].account, PRESIDENT.email);
    assert.equal(t.rows[0].signers[0].ip, "203.0.113.9");
  });
  it("refuses the president and the witness before their turn", async () => {
    const t = setup();
    await t.create();
    const notice = require("../netlify/lib/notice-sign");
    const row = t.rows[0];
    t.state.session = PRESIDENT;
    for (const i of [1, 2]) {
      const l = { id: row.id, token: notice.openToken(row.signers[i].token_cipher, SECRET) };
      assert.equal((await t.sign(l, row.signers[i].name, "B")).code, "not_your_turn");
      const v = await t.post(Object.assign({ action: "view" }, l));
      assert.equal(v.turn, "waiting");
      assert.equal(v.html, undefined);
    }
  });
  it("lets only the president's own account sign for the company", async () => {
    const t = setup();
    await t.create();
    await t.sign(await t.link(), "Juan Dela Cruz", "A");
    const c = await t.link();
    for (const s of [null, { email: "staff@example.com", role: "hr" }, { email: "other@example.com", role: "admin" }]) {
      t.state.session = s;
      assert.equal((await t.sign(c, "Pedro Reyes", "B")).code, "needs_account");
    }
  });
  it("needs the printed name, the tick and a drawn signature, and signs once", async () => {
    const t = setup();
    await t.create();
    const e = await t.link();
    assert.equal((await t.sign(e, "Pedro Reyes", "A")).code, "wrong_name");
    assert.equal((await t.sign(e, "Juan", "A")).code, "wrong_name");
    assert.equal((await t.post(Object.assign({ action: "sign", name: "Juan Dela Cruz", signature: SIG("A") }, e))).code, "not_agreed");
    assert.equal((await t.post(Object.assign({ action: "sign", name: "Juan Dela Cruz", signature: "", agree: true }, e))).code, "no_signature");
    assert.equal((await t.sign(e, "juan dela cruz", "A")).http, 200);
    assert.equal((await t.sign(e, "Juan Dela Cruz", "D")).code, "already_signed");
  });
  it("matches names with ñ, accents and Jr.", () => {
    assert.equal(lib.nameFits("Jose Nino", "José Peña Niño Jr."), true);
    assert.equal(lib.nameFits("Jose Cruz", "José Peña Niño Jr."), false);
  });
  it("keeps only one of two signatures sent together", async () => {
    const opts = {};
    const t = setup(opts);
    await t.create();
    const e = await t.link();
    opts.race = (rows) => { rows[0].rev += 1; };
    assert.equal((await t.sign(e, "Juan Dela Cruz", "A")).code, "conflict");
    assert.equal(t.rows[0].signers[0].signed_at, "");
  });
  it("stops, expires, and will not replace a signing that has a signature", async () => {
    const t = setup();
    await t.create();
    const first = await t.link();
    await t.create();
    assert.equal((await t.post(Object.assign({ action: "view" }, first))).code, "stopped");
    const e = await t.link();
    await t.sign(e, "Juan Dela Cruz", "A");
    assert.equal((await t.create()).code, "has_signatures");
    t.state.now = new Date(NOW.getTime() + 31 * 86400000);
    assert.equal((await t.post(Object.assign({ action: "view" }, e))).code, "expired");
    assert.equal((await t.post({ action: "stop", regId: "r1" })).stopped, 1);
  });
  it("says a wrong link is not valid", async () => {
    const t = setup();
    await t.create();
    const e = await t.link();
    assert.equal((await t.post({ action: "view", id: e.id, token: "x".repeat(32) })).http, 404);
    assert.equal((await t.post({ action: "view", id: "nope", token: e.token })).http, 404);
  });
});

describe("2026-12-28 the photo attachment", () => {
  async function signed(opts) {
    const t = setup(opts);
    await t.create();
    const e = await t.link();
    return { t, e };
  }
  const photo = (e, extra) => Object.assign({ action: "photo", photo: JPEG, agree: true, witnessAgree: true }, e, extra || {});

  it("comes only after the employee signs, and only when both people agree", async () => {
    const { t, e } = await signed();
    assert.equal((await t.post(photo(e))).code, "sign_first");
    await t.sign(e, "Juan Dela Cruz", "A");
    assert.equal((await t.post(photo(e, { agree: false }))).code, "not_agreed");
    assert.equal((await t.post(photo(e, { witnessAgree: false }))).code, "not_agreed");
    assert.equal(Object.keys(t.photos).length, 0);
    assert.deepEqual(t.ended, [], "the signing tablet stays open for the photo");
    assert.equal((await t.post(photo(e))).photo, "taken");
    assert.deepEqual(t.ended, ["contract:" + e.id + ":employee"]);
    assert.equal((await t.post(photo(e))).code, "have_photo");
  });
  it("leaves the contract's own pages and fingerprint unchanged", async () => {
    const { t, e } = await signed();
    await t.sign(e, "Juan Dela Cruz", "A");
    const before = (await t.post({ action: "file", id: e.id })).file;
    await t.post(photo(e));
    const after = (await t.post({ action: "file", id: e.id })).file;
    assert.equal(after.html, before.html);
    assert.equal(after.docSha256, before.docSha256);
    assert.match(after.photo.url, /^https:\/\/files\.example\//);
    assert.equal(t.rows[0].photo.notice, lib.PHOTO_NOTICE.version);
  });
  it("lets them say no and still finish the contract", async () => {
    const { t, e } = await signed();
    await t.sign(e, "Juan Dela Cruz", "A");
    assert.equal((await t.post(Object.assign({ action: "photo", decline: true }, e))).photo, "declined");
    t.state.session = PRESIDENT;
    assert.equal((await t.sign(await t.link(), "Pedro Reyes", "B")).http, 200);
  });
  it("shows the photo only to a signed-in HR user", async () => {
    const { t, e } = await signed();
    await t.sign(e, "Juan Dela Cruz", "A");
    await t.post(photo(e));
    assert.equal(JSON.stringify(await t.post(Object.assign({ action: "view" }, e))).includes("files.example"), false);
    t.state.session = null;
    assert.equal((await t.post({ action: "file", id: e.id })).http, 401);
  });
  it("does not leave a picture behind when the record did not save", async () => {
    const opts = {};
    const { t, e } = await signed(opts);
    await t.sign(e, "Juan Dela Cruz", "A");
    opts.race = (rows) => { rows[0].rev += 1; };
    assert.equal((await t.post(photo(e))).code, "conflict");
    assert.equal(Object.keys(t.photos).length, 0);
  });
  it("tells them what the law asks for before the camera opens", () => {
    const n = lib.PHOTO_NOTICE.en;
    [/one photo/, /who signed/, /Only people with HR portal access/, /as long as the contract is kept/, /National Privacy Commission/, /You may say no/]
      .forEach((re) => assert.match(n, re));
  });
});

describe("2026-12-28 wiring", () => {
  it("is loaded, routed, and its table is closed to the public", () => {
    const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
    assert.match(read("public/claude-shim.js"), /loadCompanion\("\/hr-contract-sign\.js"/);
    assert.match(read("netlify.toml"), /from = "\/contract"\s+to = "\/contract\.html"/);
    const sql = read("supabase/migrations/20261228000001_hr_contract_sign.sql");
    assert.match(sql, /enable row level security/);
    assert.match(sql, /revoke all on table public\.hr_contract_signs from public, anon, authenticated/);
    assert.match(sql, /'hr-contract-photos', 'hr-contract-photos', false/);
    assert.equal(ui.CLEAR, lib.CLEAR);
  });
});
