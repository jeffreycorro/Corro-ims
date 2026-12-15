"use strict";

/* 2026-12-15. The approved 13th month pay reaches the Disbursement zone (Marian) like a weekly or semi-monthly payroll:
   disb_approved_payrolls also returns the approved RFD with payKind "13th". All people and amounts here are made up.

   The SQL runs on a real Postgres (PGlite, in memory) when that package is there:
     npm i --no-save @electric-sql/pglite@0.6.3
   Without it those tests are SKIPPED and only the written checks run. */

const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const MIG = path.join(ROOT, "supabase", "migrations");
const read = (f) => fs.readFileSync(path.join(MIG, f), "utf8");
const NEW = "20261215000002_hr_disb_feed_13th.sql";
const OLD = "20261205000001_hr_disb_feed_projects.sql";

const t13 = require("../public/hr-13th");
const disb = require("../public/hr-disburse");
const approver = require("../public/hr-approver");

let PG = null;
try {
  PG = { PGlite: require("@electric-sql/pglite").PGlite, pgcrypto: require("@electric-sql/pglite/contrib/pgcrypto").pgcrypto };
} catch (e) { /* skipped below */ }
const noPg = PG ? false : "needs: npm i --no-save @electric-sql/pglite@0.6.3";

const SECRET = "a-made-up-secret-for-this-test-only";

/* the made-up computation, submitted and approved through the portal's own code */
async function rfd13(step) {
  const stored = {
    "meta/thirteenth-2026": {
      id: "thirteenth-2026", year: 2026, runId: "13th|2026", cutoff: "2026-12-15", lines: { e3: { payMethod: "bdo", payCash: 1000 } },
      rows: [
        { empId: "e1", empNo: "9001", name: "Sample, Ana", section: "Site", amount: 12260 },
        { empId: "e2", empNo: "9002", name: "Sample, Ben", section: "Site", amount: 13230 },
        { empId: "e3", empNo: "9003", name: "Sample, Cora", section: "Office", amount: 13490 },
      ],
    },
  };
  const S = {
    ui: {}, settings: {}, rfds: {}, series: { RFD: { lastByYear: { 2026: 5 } } },
    employees: {
      e1: { id: "e1", name: "Sample, Ana", project: "UP She Shelter", position: "Mason" },
      e2: { id: "e2", name: "Sample, Ben", project: "Tawason Yard 2", position: "Safety Officer" },
      e3: { id: "e3", name: "Sample, Cora", project: "", position: "Accounting Staff" },
    },
    db: { doc: (p) => ({ get: async () => ({ exists: !!stored[p], data: () => stored[p] }), set: async (d) => { stored[p] = d; } }) },
  };
  const host = { __hrS: S, hrDisburse: disb, document: { getElementById: () => null, addEventListener() {} }, toast() {}, render() {}, put: async (c, id, o) => { (S[c] = S[c] || {})[id] = o; return true; } };
  await t13.load(host);
  assert.equal(await t13.submit(host), true);
  if (step === "Draft") await t13.takeBack(host);
  let rec = S.rfds["13th|2026"];
  if (step === "Approved") rec = approver.approveRecord(rec, { kind: "rfd", signature: "data:image/png;base64,SIG", by: "Jeffrey James M. Corro", at: "2026-12-16T09:15:00" }).record;
  if (step === "Disapproved") rec = approver.rejectRecord(rec, { kind: "rfd", note: "check first" }).record;
  return JSON.parse(JSON.stringify(rec));
}
const payees = (name, net) => [{ empNo: "9100", name, method: "cash", bank: "", gross: net + 50, ded: 50, net, cash: net, bdo: 0, other: 0, projects: [{ site: "Tawason Yard 2", days: 6, net, gross: net + 50, cost: "labor" }] }];
const weekly = { id: "weekly|2026-12-03", run: { kind: "weekly", status: "approved", rfdNo: "RFD2026-005", from: "2026-12-03", to: "2026-12-09", approvedBy: "Jeffrey James M. Corro", approvedAt: "2026-12-10T08:00:00" }, rfd: { no: "RFD2026-005", payKind: "weekly", status: "For approval", payees: payees("Sample, Dan", 3000) } };
const semi = { id: "semi|2026-11-28", run: { kind: "semi", status: "approved", rfdNo: "RFD2026-004", from: "2026-11-28", to: "2026-12-12", approvedBy: "Jeffrey James M. Corro", approvedAt: "2026-12-12T08:00:00" }, rfd: { no: "RFD2026-004", payKind: "semi", status: "Approved", payees: payees("Sample, Eve", 9000) } };

describe("2026-12-15 the 13th month pay on the Disbursement feed: what the migration says", () => {
  const sql = read(NEW), code = sql.replace(/^\s*--.*$/gm, "");
  it("replaces the same function for the HR project and only reads", () => {
    assert.match(sql, /kfflyzprxcidmsdjhuej/);
    assert.match(code, /create or replace function public\.disb_approved_payrolls\(p_secret text, p_from text default '2026-12-03'\)/);
    assert.doesNotMatch(code, /\b(drop|delete|truncate|update|insert)\b/i);
    assert.match(code, /raise exception 'not allowed' using errcode = '42501'/);
    assert.match(code, /revoke all on function public\.disb_approved_payrolls\(text, text\) from public;/);
    assert.match(code, /grant execute on function public\.disb_approved_payrolls\(text, text\) to anon, authenticated;/);
  });
  it("sends a 13th month request only when it is Approved with the approval stamp", () => {
    assert.match(code, /lower\(coalesce\(r\.data->>'payKind', ''\)\) = '13th'\s+and r\.data->>'status' = 'Approved'\s+and r\.data->>'pdfIncludesSignature' = 'true'/);
  });
  it("is the newest migration that writes the feed", () => {
    const all = fs.readdirSync(MIG).filter((f) => /\.sql$/.test(f) && read(f).includes("function public.disb_approved_payrolls(")).sort();
    assert.equal(all.pop(), NEW);
  });
});

describe("2026-12-15 each person's 13th month is Admin or Labor, as on the payroll", () => {
  const src = fs.readFileSync(path.join(ROOT, "public", "hr-project-pay.js"), "utf8");
  const doc = { rows: [
    { empId: "a", section: "Site", amount: 100 }, { empId: "b", section: "Site", amount: 200 },
    { empId: "c", section: "Office", amount: 300 }, { empId: "d", section: "Site", amount: 400 },
  ] };
  const S = { employees: { a: { project: "UP She Shelter", position: "Mason" }, b: { project: "UP She Shelter", position: "Project Engineer" }, c: { project: "Tawason Yard 2", position: "Helper" }, d: { project: "CORCONDEV Office", position: "Welder" } } };
  it("laborers and trades on site are Labor; engineers, the office and office days are Admin", () => {
    const ctx = { console, TextEncoder, Uint8Array, Uint32Array };
    vm.runInNewContext(src, ctx);
    const had = globalThis.payCostType;
    globalThis.payCostType = ctx.payCostType;
    try {
      const split = t13.splitOf(S, doc);
      assert.deepEqual(split.a, [{ site: "UP She Shelter", days: 0, net: 100, gross: 100, cost: "labor" }]);
      assert.deepEqual([split.b[0].cost, split.c[0].cost, split.d[0].cost], ["admin", "admin", "admin"]);
    } finally { if (had === undefined) delete globalThis.payCostType; else globalThis.payCostType = had; }
  });
  it("leaves it out where the payroll rule is not loaded", () => {
    assert.equal("cost" in t13.splitOf(S, doc).a[0], false);
  });
});

describe("2026-12-15 the feed on a real Postgres", { skip: noPg }, () => {
  let db;
  const put = (collection, id, data) => db.query("insert into public.docs (collection, id, data) values ($1, $2, $3) on conflict (collection, id) do update set data = excluded.data", [collection, id, JSON.stringify(data)]);
  const clear = () => db.exec("delete from public.docs where collection in ('payruns', 'rfds')");
  const feed = async (from, secret) => (await db.query("select public.disb_approved_payrolls($1, $2) as j", [secret || SECRET, from === undefined ? "2026-12-03" : from])).rows[0].j;

  before(async () => {
    db = new PG.PGlite({ extensions: { pgcrypto: PG.pgcrypto } });
    /* what Supabase has before the first migration */
    await db.exec("create schema extensions; create extension pgcrypto schema extensions; create role anon; create role authenticated; create role service_role;");
    const docs = read("20260907000002_hr_artifact_docs.sql");
    await db.exec(docs.slice(docs.indexOf("create table if not exists public.hr_allowed_collections"), docs.indexOf("create index if not exists docs_collection_updated_at_idx")));
    await db.exec("insert into public.hr_allowed_collections (name) values ('payruns'), ('rfds') on conflict do nothing");
    const bot = read("20261128000001_hr_bot_approve.sql");
    await db.exec(bot.slice(bot.indexOf("create table if not exists public.hr_bot_secrets"), bot.indexOf("create table if not exists public.hr_bot_audit")));
    await db.query("insert into public.hr_bot_secrets (id, secret_sha256) values ('disbursement-feed', $1)", [crypto.createHash("sha256").update(SECRET).digest("hex")]);
    await db.exec(read(OLD));
  });

  it("before: the approved 13th month is not sent; weekly and semi-monthly read the same after", async () => {
    for (const x of [weekly, semi]) { await put("payruns", x.id, x.run); await put("rfds", x.id, x.rfd); }
    await put("rfds", "13th|2026", await rfd13("Approved"));
    const old = await feed();
    assert.deepEqual(old.map((x) => x.rfdNo), ["RFD2026-005", "RFD2026-004"]);
    await db.exec(read(NEW));
    await db.exec(read(NEW)); /* safe to run twice */
    const now = await feed();
    assert.deepEqual(now.filter((x) => x.kind !== "13th"), old);
    assert.deepEqual(now.map((x) => x.rfdNo), ["RFD2026-005", "RFD2026-004", "RFD2026-006"], "in the order they were approved");
  });

  it("the 13th month request: same columns, each person's amount, how it is paid, and their project", async () => {
    const x = (await feed()).find((r) => r.kind === "13th");
    const other = (await feed()).find((r) => r.kind === "weekly");
    assert.deepEqual(Object.keys(x).sort(), Object.keys(other).sort());
    assert.deepEqual(Object.keys(x.payees[0]).sort(), Object.keys(other.payees[0]).sort());
    assert.deepEqual([x.rfdNo, x.payrunId, x.from, x.to, x.approvedBy, x.approvedAt], ["RFD2026-006", "13th|2026", "2026-01-01", "2026-12-15", "Jeffrey James M. Corro", "2026-12-16T09:15:00"]);
    assert.deepEqual(x.payees.map((p) => [p.empNo, p.name, p.method, p.gross, p.ded, p.net, p.cash, p.bdo, p.projects.map((y) => [y.site, y.net])]), [
      ["9001", "Sample, Ana", "cash", 12260, 0, 12260, 12260, 0, [["UP She Shelter", 12260]]],
      ["9002", "Sample, Ben", "cash", 13230, 0, 13230, 13230, 0, [["Tawason Yard 2", 13230]]],
      ["9003", "Sample, Cora", "bdo", 13490, 0, 13490, 1000, 12490, [["CORCONDEV Office", 13490]]],
    ]);
    assert.doesNotMatch(JSON.stringify(x), /signatureStamp|base64|bankAcct/);
  });

  it("waiting, taken back, disapproved, or marked Approved without the stamp: not sent", async () => {
    for (const step of ["For approval", "Draft", "Disapproved"]) {
      await clear();
      await put("rfds", "13th|2026", await rfd13(step));
      assert.deepEqual(await feed(), [], step);
    }
    const noStamp = Object.assign(await rfd13("Approved"), { pdfIncludesSignature: false });
    await put("rfds", "13th|2026", noStamp);
    assert.deepEqual(await feed(), [], "no stamp");
    /* an approved weekly or semi-monthly RFD on its own (no approved payroll) is still not sent */
    await clear();
    await put("rfds", semi.id, Object.assign({}, semi.rfd, { pdfIncludesSignature: true, approvedAt: "2026-12-12T08:00:00" }));
    assert.deepEqual(await feed(), []);
  });

  it("keeps the start date and the secret", async () => {
    await clear();
    await put("rfds", "13th|2026", await rfd13("Approved"));
    assert.equal((await feed("2026-12-16")).length, 1);
    assert.equal((await feed("2026-12-17")).length, 0);
    assert.equal((await feed("")).length, 1, "no date given = since 3 Dec 2026");
    await assert.rejects(feed("2026-12-03", "wrong"), /not allowed/);
  });
});
