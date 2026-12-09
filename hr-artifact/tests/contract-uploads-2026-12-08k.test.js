"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const filesApi = require("../public/hr-contract-files");
const { actorFrom, commitUpload, prepareUpload, removeUpload } = require("../netlify/lib/contract-files");
const { handler: contractHandler } = require("../netlify/functions/contracts");
const { handler: fileHandler } = require("../netlify/functions/files");
const { handler: dbHandler } = require("../netlify/functions/db");
const { COOKIE_NAME, signSession } = require("../netlify/lib/session");
const { ALLOWED_COLLECTIONS } = require("../netlify/lib/collections");

const html = fs.readFileSync(path.join(__dirname, "../public/index.html"), "utf8");
const shim = fs.readFileSync(path.join(__dirname, "../public/claude-shim.js"), "utf8");
const migration = fs.readFileSync(
  path.join(__dirname, "../supabase/migrations/20261208000004_hr_empcontracts.sql"),
  "utf8"
);
const SECRET = "test-hr-session-secret";
const ID = "ec-11111111-1111-4111-8111-111111111111";
const PATH = "contracts/e1401/2026-12/" + ID + "-Ana-contract.pdf";

function session(extra) {
  return Object.assign(
    {
      sub: "user-1",
      method: "supabase",
      email: "cassie@example.com",
      name: "Cassie Moran",
      role: "hr",
      department: "HR",
    },
    extra || {}
  );
}

function eventFor(person, body, method) {
  const token = signSession(person, SECRET);
  return {
    httpMethod: method || "POST",
    headers: { cookie: `${COOKIE_NAME}=${encodeURIComponent(token)}` },
    body: body == null ? undefined : JSON.stringify(body),
  };
}

function meta(extra) {
  return Object.assign(
    {
      empId: "e1401",
      kind: "employment",
      effective: "2026-12-01",
      end: "2027-03-01",
      rate: "",
      rateType: "",
      title: "Ana contract.pdf",
      mime: "application/pdf",
      size: 1200,
    },
    extra || {}
  );
}

describe("contract uploads 2026-12-08k", () => {
  it("is build 2026-12-08k and keeps the two lists on the profile and the Contracts page", () => {
    assert.match(html, /const BUILD = "2026-12-09j"/);
    assert.match(html, /<script src="\/hr-contract-files\.js"><\/script>/);
    assert.match(shim, /hr-contract-files\.js/);
    assert.match(shim, /data-hr-contract-files/);
    assert.match(html, /empcontracts:\{\}/);
    assert.match(html, /"empcontracts"/);
    assert.ok(ALLOWED_COLLECTIONS.includes("empcontracts"));
    assert.match(html, /data-cmode="files">Uploaded/);
    assert.match(html, /\["contracts","Contracts"/);
    assert.match(html, /Salary Increase Contracts/);
    assert.match(html, /function contractFilePanel\(/);
    assert.match(html, /id="cf-upload"/);
    assert.match(html, /name="cf-kind" value="employment"/);
    assert.match(html, /name="cf-kind" value="increase"/);
    assert.match(html, /id="cf-effective"/);
    assert.match(html, /id="cf-end"/);
    assert.match(html, /id="cf-rate"/);
    assert.match(html, /data-cf-remove/);
    assert.match(html, /Remove this upload\?/);
    assert.match(html, /Who uploaded it, and when, stays on the log/);
    assert.match(html, /Uploaded by/);
    assert.match(html, />View</);
    assert.match(html, />Download</);
    assert.match(html, /\/\.netlify\/functions\/contracts/);
    assert.match(html, /contractFileHref\(row\.path/);
    assert.match(filesApi.fileHref("contracts/e1/2026-12/ec-file.pdf", false), /\/\.netlify\/functions\/files\?path=/);
    assert.match(migration, /insert into public\.hr_allowed_collections/i);
    assert.match(migration, /'empcontracts'/);
    assert.match(migration, /private bucket hr-uploads/);
    const sql = migration.replace(/--[^\n]*/g, "");
    assert.doesNotMatch(sql, /\b(drop|delete|update|alter table)\b/i);
    assert.doesNotMatch(sql, /public\s*true/i);
  });

  it("accepts a PDF employment contract and a salary increase with a new rate", () => {
    const employment = filesApi.validateMeta(meta());
    assert.equal(employment.ok, true);
    assert.equal(employment.doc.kind, "employment");
    assert.equal(employment.doc.effective, "2026-12-01");
    assert.equal(employment.doc.end, "2027-03-01");
    assert.equal(employment.doc.rate, null);
    assert.equal(employment.doc.mime, "application/pdf");

    const increase = filesApi.validateMeta(meta({
      kind: "Salary Increase Contract",
      end: "",
      rate: "₱550",
      rateType: "Daily",
      title: "increase.jpg",
      mime: "",
      size: 80_000,
    }));
    assert.equal(increase.ok, true);
    assert.equal(increase.doc.kind, "increase");
    assert.equal(increase.doc.end, "");
    assert.equal(increase.doc.rate, 550);
    assert.equal(increase.doc.rateType, "Daily");
    assert.equal(increase.doc.mime, "image/jpeg");
    assert.equal(filesApi.sectionTitle("increase"), "Salary Increase Contracts");
    assert.equal(filesApi.sectionTitle("employment"), "Contracts");
  });

  it("refuses the wrong type, an end before the start, and a file over 20 MB", () => {
    assert.match(filesApi.validateMeta(meta({ kind: "memo" })).error, /Employment Contract or Salary Increase/);
    assert.match(filesApi.validateMeta(meta({ empId: "" })).error, /employee/);
    assert.match(filesApi.validateMeta(meta({ effective: "" })).error, /takes effect/);
    assert.match(filesApi.validateMeta(meta({ end: "2026-01-01" })).error, /before the effective date/);
    assert.match(filesApi.validateMeta(meta({ title: "notes.docx", mime: "" })).error, /PDF or a photo/);
    assert.match(filesApi.validateMeta(meta({ title: "scan.png", mime: "application/pdf" })).error, /does not match/);
    assert.match(filesApi.validateMeta(meta({ size: filesApi.FILE_LIMIT + 1 })).error, /20 MB/);
    assert.match(filesApi.validateMeta(meta({ rate: "abc" })).error, /new rate/);
    assert.equal(filesApi.fileHref("../secret", false), "");
    const href = filesApi.fileHref(PATH, true);
    assert.match(href, /^\/\.netlify\/functions\/files\?path=/);
    assert.match(href, /download=1/);
  });

  it("lists the two kinds apart and keeps a removed upload on the log", () => {
    const map = {
      a: { id: "a", empId: "e1", kind: "employment", effective: "2026-01-01", removed: false, title: "old.pdf" },
      b: { id: "b", empId: "e1", kind: "employment", effective: "2026-12-01", removed: false, title: "new.pdf" },
      c: { id: "c", empId: "e1", kind: "increase", effective: "2026-07-01", rate: 550, removed: false, title: "raise.jpg" },
      d: { id: "d", empId: "e2", kind: "employment", effective: "2026-12-01", removed: false, title: "other.pdf" },
      e: { id: "e", empId: "e1", kind: "increase", effective: "2026-06-01", removed: true, uploadedBy: "Cassie Moran", title: "gone.jpg" },
    };
    const contracts = filesApi.listRows(map, { empId: "e1", kind: "employment", removed: false });
    assert.deepEqual(contracts.map((row) => row.title), ["new.pdf", "old.pdf"]);
    const raises = filesApi.listRows(map, { empId: "e1", kind: "increase", removed: false });
    assert.deepEqual(raises.map((row) => row.id), ["c"]);
    const log = filesApi.listRows(map, { empId: "e1", kind: "increase", removed: true });
    assert.equal(log[0].uploadedBy, "Cassie Moran");
    assert.equal(filesApi.listRows(map, { empId: "e1", removed: false }).length, 3);
  });

  it("stamps who uploaded it and refuses anyone who is not HR or admin", async () => {
    assert.equal(actorFrom(session()), "Cassie Moran");
    assert.equal(actorFrom({ email: "hr@example.com" }), "hr@example.com");
    const saved = [];
    const deps = {
      now: new Date("2026-12-08T02:30:00Z"),
      async ensureBucket() { return { id: "hr-uploads" }; },
      async signUpload(objectPath) {
        return { uploadUrl: "https://files.example.test/upload", path: objectPath };
      },
      async getDoc() { return null; },
      async setDoc(collection, id, data) { saved.push({ collection, id, data }); },
      async statObject() { return true; },
      async removeObject(objectPath) { deps.removed = objectPath; },
    };
    const prepared = await prepareUpload(session(), meta(), deps);
    assert.match(prepared.path, /^contracts\/e1401\/2026-12\/ec-[0-9a-f-]{36}-Ana-contract\.pdf$/);
    assert.equal(filesApi.pathMatches(prepared.path, "e1401", prepared.id), true);
    assert.match(prepared.uploadUrl, /^https:\/\//);
    const committed = await commitUpload(
      session(),
      Object.assign({ id: prepared.id, path: prepared.path, uploadedBy: "Forged" }, meta()),
      deps
    );
    assert.equal(committed.doc.uploadedBy, "Cassie Moran");
    assert.match(committed.doc.uploadedAt, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(committed.doc.removed, false);
    assert.equal(saved[0].collection, "empcontracts");
    assert.equal(saved[0].data.uploadedBy, "Cassie Moran");

    deps.getDoc = async () => ({ id: prepared.id, data: committed.doc });
    const removed = await removeUpload(session({ role: "admin", name: "Jeffrey Corro" }), { id: prepared.id }, deps);
    assert.equal(removed.doc.removed, true);
    assert.equal(removed.doc.removedBy, "Jeffrey Corro");
    assert.equal(removed.doc.path, "");
    assert.equal(deps.removed, prepared.path);
    assert.equal(removed.doc.uploadedBy, "Cassie Moran");

    await assert.rejects(
      () => prepareUpload(session({ role: "finance", department: "Finance", name: "Pay Clerk" }), meta(), deps),
      /Only HR and admin/
    );
    await assert.rejects(
      () => commitUpload(session({ role: "", department: "", method: "password", sub: "gate" }), Object.assign({ id: ID, path: PATH }, meta()), deps),
      /Only HR and admin/
    );
    const hrDept = await prepareUpload(session({ role: "staff", department: "HR" }), meta(), deps);
    assert.equal(hrDept.path.startsWith("contracts/e1401/"), true);
  });
});

describe("contract upload access", () => {
  let env;
  let originalFetch;

  beforeEach(() => {
    env = { ...process.env };
    originalFetch = global.fetch;
    process.env.HR_SESSION_SECRET = SECRET;
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE = "service-role-test";
  });

  afterEach(() => {
    global.fetch = originalFetch;
    process.env = env;
  });

  it("requires a session and an HR or admin role on the contract function", async () => {
    const anon = await contractHandler({ httpMethod: "POST", headers: {}, body: "{}" });
    assert.equal(anon.statusCode, 401);

    const finance = await contractHandler(eventFor(
      session({ role: "finance", department: "Finance" }),
      Object.assign({ op: "prepare" }, meta())
    ));
    assert.equal(finance.statusCode, 403);
    assert.match(JSON.parse(finance.body).error, /Only HR and admin/);

    const incomplete = await contractHandler(eventFor(session(), { op: "prepare", empId: "e1401", kind: "employment" }));
    assert.equal(incomplete.statusCode, 400);
    assert.match(JSON.parse(incomplete.body).error, /takes effect/);

    const unknown = await contractHandler(eventFor(session(), Object.assign({ op: "nope" }, meta())));
    assert.equal(unknown.statusCode, 400);
  });

  it("will not let the shared record store forge who uploaded a contract", async () => {
    const denied = await dbHandler(eventFor(session(), {
      op: "set",
      path: "empcontracts/ec-1",
      data: { uploadedBy: "Someone else" },
    }));
    assert.equal(denied.statusCode, 403);
    assert.match(JSON.parse(denied.body).error, /saved from the upload/);

    const listed = await dbHandler(eventFor(
      session({ role: "finance", department: "Finance" }),
      { op: "list", collection: "empcontracts" }
    ));
    assert.equal(listed.statusCode, 403);

    const read = await dbHandler(eventFor(
      { sub: "gate", method: "password" },
      { op: "get", path: "empcontracts/ec-1" }
    ));
    assert.equal(read.statusCode, 403);
  });

  it("keeps contract files behind the authorised download and an HR session", async () => {
    const blocked = await fileHandler({
      httpMethod: "GET",
      headers: eventFor(session({ role: "finance", department: "Finance" }), null, "GET").headers,
      queryStringParameters: { path: PATH },
    });
    assert.equal(blocked.statusCode, 403);

    const calls = [];
    global.fetch = async (url, opts) => {
      calls.push({ href: String(url), body: opts && opts.body ? JSON.parse(opts.body) : null });
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ signedURL: "/object/sign/hr-uploads/" + PATH + "?token=down" }),
      };
    };
    const opened = await fileHandler({
      httpMethod: "GET",
      headers: eventFor(session(), null, "GET").headers,
      queryStringParameters: { path: PATH, download: "1" },
    });
    assert.equal(opened.statusCode, 302);
    assert.match(opened.headers.location, /token=down/);
    assert.match(opened.headers.location, /example\.supabase\.co/);
    assert.equal(calls[0].body.download, ID + "-Ana-contract.pdf");
    assert.equal(calls[0].body.expiresIn, 120);

    const planted = await fileHandler(eventFor(
      session({ role: "finance", department: "Finance" }),
      { op: "upload_url", title: "secret.pdf", size: 10, parentId: "contracts" }
    ));
    assert.equal(planted.statusCode, 403);
  });
});
