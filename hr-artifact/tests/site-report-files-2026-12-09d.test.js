"use strict";

/* 2026-12-09d — files on site reports.
   Jeffrey, 9 Dec 2026: "can they attach attachments ?" → "Yes, add files".
   Up to 3 files on a report (PDF, Word, Excel, CSV or text), 3 MB in all,
   checked by their first bytes; kept in the private bucket
   hr-site-report-files; HR opens them from the Site Reports screen through
   short-lived links, and the printed day names them. */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const clock = require("../netlify/lib/time-clock");
const lib = require("../netlify/lib/site-report");
const fn = require("../netlify/functions/site-report");
const supabase = require("../netlify/lib/supabase");
const sr = require("../public/hr-sitereport");

const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
const page = fs.readFileSync(path.join(ROOT, "public/report.html"), "utf8");
const src = page.split("<script>")[1].split("</script>")[0];
const sql = fs.readFileSync(path.join(ROOT, "supabase/migrations/20261209000001_hr_site_report_files.sql"), "utf8");

const SECRET = "test-secret";
const NOW = new Date("2026-12-09T00:40:00.000Z"); /* 8:40 AM Manila */
const JPEG = "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20000, 7)]).toString("base64");
const pid = (id) => clock.publicId(SECRET, id);

const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const BYTES = {
  pdf: Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(3000, 0x20), Buffer.from("%%EOF")]),
  docx: Buffer.concat([ZIP, Buffer.alloc(40, 1), Buffer.from("[Content_Types].xml word/document.xml"), Buffer.alloc(400, 2)]),
  xlsx: Buffer.concat([ZIP, Buffer.alloc(40, 1), Buffer.from("[Content_Types].xml xl/workbook.xml"), Buffer.alloc(400, 2)]),
  doc: Buffer.concat([OLE, Buffer.alloc(600, 3)]),
  xls: Buffer.concat([OLE, Buffer.alloc(600, 4)]),
  csv: Buffer.from("Name,Days\nDela Cruz,6\nSantos,5\n", "utf8"),
  txt: Buffer.from("Delivered 40 bags cement, DR 0412.\n", "utf8"),
  png: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(500, 5)]),
  exe: Buffer.concat([Buffer.from("MZ"), Buffer.alloc(500, 6)]),
};
const dataOf = (buf, type) => "data:" + (type == null ? "application/octet-stream" : type) + ";base64," + buf.toString("base64");
const file = (name, buf, type) => ({ name: name, data: dataOf(buf, type) });

const EMPLOYEES = [
  { id: "e1253", name: "Dela Cruz, Juan", empNo: "1253", status: "Project-based", project: "Tawason Yard 2" },
  { id: "e1255", name: "Santos, Pedro", empNo: "1255", status: "Project-based", project: "Tawason Yard 2" },
];
const PROJECTS = [{ name: "Tawason Yard 2", status: "Active", lat: 10.3512, lng: 123.9021, radius: 300 }];

function store(opts) {
  const o = opts || {};
  const reports = [];
  const photos = {};
  const files = {};
  const s = {
    reports, photos, files,
    async employees() { return EMPLOYEES; },
    async tombstones() { return {}; },
    async projects() { return PROJECTS; },
    async latestDay() { return null; },
    async punches() { return [{ emp_id: "e1253", kind: "in", near_site: "Tawason Yard 2" }]; },
    async putPhoto(p, bytes) { photos[p] = bytes; return true; },
    async putFile(p, bytes, type) { files[p] = { bytes, type }; return true; },
    async signPhotos(paths) { const out = {}; paths.forEach((p) => { out[p] = "https://signed.example/" + p; }); return out; },
    async signFiles(list) { const out = {}; list.forEach((f) => { out[f.path] = "https://signed.example/f/" + f.path; }); return out; },
    async getReport(id) { return reports.find((r) => r.id === id) || null; },
    async insertReport(row) { if (reports.some((r) => r.id === row.id)) return null; reports.push(Object.assign({}, row)); return row; },
    async listReports(from, to) { return reports.filter((r) => r.work_date >= from && r.work_date <= to); },
    async patchReports() { return []; },
  };
  if (o.noSignFiles) delete s.signFiles;
  return s;
}
function handler(s, extra) {
  return fn.makeHandler(Object.assign({ store: s, now: () => NOW, session: () => ({ email: "hr@example.com" }), secret: SECRET }, extra || {}));
}
async function run(h, body) {
  const res = await h({ httpMethod: "POST", body: JSON.stringify(body), headers: { "x-nf-client-connection-ip": "1.2.3.4", "user-agent": "Phone" } });
  return { status: res.statusCode, body: JSON.parse(res.body || "{}") };
}
function reportBody(extra) {
  return Object.assign({
    action: "report",
    clientId: "filesfilesfiles12345",
    site: "Tawason Yard 2",
    part: "am",
    filerId: pid("e1253"),
    people: [{ id: pid("e1253"), present: true }, { id: pid("e1255"), present: true }],
    work: "Slab pouring, 2nd floor.",
    photos: [JPEG],
    takenAt: "2026-12-09T00:39:50.000Z",
    phoneTime: "2026-12-09T00:39:50.000Z",
    sentAt: "2026-12-09T00:39:55.000Z",
    clock: { synced: true, sameSession: true, perfElapsed: 60000, phoneElapsed: 60000 },
  }, extra || {});
}

describe("2026-12-09d what files a report takes", () => {
  it("PDF, Word, Excel, CSV and text, each checked by its first bytes", () => {
    const out = lib.filesOf([
      file("DR 0412.pdf", BYTES.pdf, "application/pdf"),
      file("Manpower.xlsx", BYTES.xlsx, ""),
      file("notes.TXT", BYTES.txt, null),
    ]);
    assert.equal(out.status, undefined, JSON.stringify(out));
    assert.deepEqual(out.files.map((f) => [f.name, f.ext, f.type, f.bytes.length]), [
      ["DR 0412.pdf", "pdf", "application/pdf", BYTES.pdf.length],
      ["Manpower.xlsx", "xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", BYTES.xlsx.length],
      ["notes.txt", "txt", "text/plain", BYTES.txt.length],
    ]);
    ["docx", "doc", "xls", "csv"].forEach((ext) => {
      const one = lib.filesOf([file("a." + ext, BYTES[ext])]);
      assert.equal(one.status, undefined, ext + " " + JSON.stringify(one));
      assert.equal(one.files[0].type, lib.FILE_KINDS[ext].type);
    });
    assert.deepEqual(lib.filesOf(undefined), { files: [] }, "files are optional");
    assert.deepEqual(lib.filesOf([]), { files: [] });
  });

  it("the type is what the bytes are, not what the phone says", () => {
    const why = (name, buf, type) => { const r = lib.filesOf([file(name, buf, type)]); return r.status === 400 ? r.error.error : "accepted"; };
    assert.match(why("receipt.pdf", BYTES.png, "application/pdf"), /File 1: receipt\.pdf is not a real PDF file/);
    assert.match(why("setup.docx", BYTES.exe), /not a real Word file/);
    assert.match(why("sheet.docx", BYTES.xlsx), /not a real Word file/, "an Excel zip named .docx");
    assert.match(why("old.xls", BYTES.pdf), /not a real Excel file/);
    assert.match(why("list.csv", Buffer.concat([Buffer.from("name,days\n"), Buffer.from([0, 0, 1])])), /not a real CSV file/);
    assert.match(why("photo.png", BYTES.png, "image/png"), /only PDF, Word, Excel, CSV or text files\. Add pictures with Take photo or From gallery\./);
    assert.match(why("page.html", Buffer.from("<html><script>alert(1)</script></html>")), /only PDF, Word, Excel, CSV or text/);
    assert.match(why("run.exe", BYTES.exe), /only PDF, Word/);
    assert.match(why("noext", BYTES.pdf), /only PDF, Word/);
    assert.match(why("empty.pdf", Buffer.from("%PDF")), /it is empty/);
    assert.match(lib.filesOf([{ name: "x.pdf", data: "not a data url" }]).error.error, /File 1: it did not come through/);
    assert.match(lib.filesOf("x").error.error, /did not come through/);
  });

  it("at most 3 files and 3 MB in all", () => {
    const four = [1, 2, 3, 4].map((n) => file(n + ".txt", BYTES.txt));
    assert.equal(lib.filesOf(four).error.code, "too_many_files");
    assert.match(lib.filesOf(four).error.error, /At most 3 files in one report\./);
    const big = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(1600 * 1024, 0x20)]);
    assert.equal(lib.filesOf([file("a.pdf", big), file("b.pdf", big)]).error.code, "files_too_large");
    assert.match(lib.filesOf([file("a.pdf", big), file("b.pdf", big)]).error.error, /more than 3 MB in all/);
    assert.equal(lib.filesOf([file("a.pdf", big)]).files.length, 1);
    assert.equal(lib.MAX_FILES, 3);
    assert.equal(lib.MAX_FILES_BYTES, 3 * 1024 * 1024);
  });

  it("names: no folder, no odd characters, the extension in small letters", () => {
    assert.deepEqual(lib.fileName("C:\\fakepath\\DR <0412>: Cement.PDF"), { name: "DR 0412 Cement.pdf", ext: "pdf" });
    assert.deepEqual(lib.fileName("../../etc/passwd.txt"), { name: "passwd.txt", ext: "txt" });
    assert.deepEqual(lib.fileName("  Ñiño payroll\u0007.xlsx "), { name: "Ñiño payroll.xlsx", ext: "xlsx" });
    assert.deepEqual(lib.fileName(".pdf"), { name: "file.pdf", ext: "pdf" });
    assert.equal(lib.fileName("x".repeat(200) + ".pdf").name.length, 94);
  });
});

describe("2026-12-09d filing a report with files", () => {
  it("saves the files beside the photos; the row keeps name, type and size; the receipt counts them", async () => {
    const s = store();
    const out = await run(handler(s), reportBody({ files: [file("DR 0412.pdf", BYTES.pdf, "application/pdf"), file("Manpower.xlsx", BYTES.xlsx)] }));
    assert.equal(out.status, 200, JSON.stringify(out.body));
    const row = s.reports[0];
    assert.deepEqual(row.files, [
      { path: "2026-12-09/" + row.id + "-f1.pdf", name: "DR 0412.pdf", type: "application/pdf", bytes: BYTES.pdf.length },
      { path: "2026-12-09/" + row.id + "-f2.xlsx", name: "Manpower.xlsx", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", bytes: BYTES.xlsx.length },
    ]);
    assert.ok(s.files[row.files[0].path].bytes.equals(BYTES.pdf));
    assert.equal(s.files[row.files[1].path].type, row.files[1].type);
    assert.equal(Object.keys(s.photos).length, 1);
    assert.equal(out.body.files, 2);
    assert.equal(out.body.photos, 1);
    const again = await run(handler(s), reportBody({ files: [file("DR 0412.pdf", BYTES.pdf)] }));
    assert.equal(again.body.repeat, true, "a retry from the phone is the same report");
    assert.equal(s.reports.length, 1);
  });

  it("files are optional; a photo is still needed; a bad file stops the report before anything is saved", async () => {
    const s = store();
    const plain = await run(handler(s), reportBody());
    assert.equal(plain.status, 200);
    assert.deepEqual(s.reports[0].files, []);
    assert.equal(plain.body.files, 0);
    assert.deepEqual(s.files, {});

    const s2 = store();
    const noPhoto = await run(handler(s2), reportBody({ photos: [], files: [file("a.pdf", BYTES.pdf)] }));
    assert.equal(noPhoto.status, 400);
    assert.equal(noPhoto.body.code, "no_photo");

    const bad = await run(handler(s2), reportBody({ files: [file("a.pdf", BYTES.pdf), file("b.pdf", BYTES.png)] }));
    assert.equal(bad.status, 400);
    assert.match(bad.body.error, /File 2: b\.pdf is not a real PDF file/);
    assert.deepEqual(s2.files, {});
    assert.deepEqual(s2.photos, {});
    assert.equal(s2.reports.length, 0);
  });

  it("HR's list gives a link for each file; with no signer the list still loads", async () => {
    const s = store();
    await run(handler(s), reportBody({ files: [file("DR 0412.pdf", BYTES.pdf)] }));
    const out = await run(handler(s), { action: "list", from: "2026-12-09", to: "2026-12-09" });
    assert.equal(out.status, 200);
    const f = out.body.rows[0].files[0];
    assert.equal(out.body.files[f.path], "https://signed.example/f/" + f.path);
    assert.ok(out.body.photos[out.body.rows[0].photo_paths[0]]);
    const bare = store({ noSignFiles: true });
    await run(handler(bare), reportBody({ files: [file("a.txt", BYTES.txt)] }));
    const out2 = await run(handler(bare), { action: "list", from: "2026-12-09", to: "2026-12-09" });
    assert.deepEqual(out2.body.files, {});
  });
});

describe("2026-12-09d Storage and the table", () => {
  function patch(obj, key, fake) { const was = obj[key]; obj[key] = fake; return () => { obj[key] = was; }; }
  function withStorage(answer) {
    const calls = [];
    const undo = [
      patch(supabase, "supabaseUrl", () => "https://db.example"),
      patch(supabase, "serviceRole", () => "service-key"),
      patch(global, "fetch", async (url, init) => {
        calls.push({ url, init });
        const a = answer(url, init, calls.length);
        return { ok: a.status < 300, status: a.status, text: async () => JSON.stringify(a.json) };
      }),
    ];
    return { calls, undo: () => undo.reverse().forEach((u) => u()) };
  }

  it("a file goes to the private files bucket with its checked type; the bucket is made if it is missing", async () => {
    const st = withStorage((url, init, n) => (n === 1 ? { status: 404, json: { error: "Bucket not found" } } : { status: 200, json: {} }));
    try {
      await fn.defaultStore().putFile("2026-12-09/sr_x-f1.pdf", BYTES.pdf, "application/pdf");
    } finally { st.undo(); }
    assert.equal(st.calls[0].url, "https://db.example/storage/v1/object/hr-site-report-files/2026-12-09/sr_x-f1.pdf");
    assert.equal(st.calls[0].init.headers["content-type"], "application/pdf");
    assert.equal(st.calls[0].init.headers.authorization, "Bearer service-key");
    assert.equal(st.calls[1].url, "https://db.example/storage/v1/bucket");
    assert.deepEqual(JSON.parse(st.calls[1].init.body), { id: "hr-site-report-files", name: "hr-site-report-files", public: false, file_size_limit: 3145728, allowed_mime_types: lib.FILE_TYPES });
    assert.equal(st.calls[2].url, st.calls[0].url);
  });

  it("a file that does not save stops the report with a message", async () => {
    const st = withStorage(() => ({ status: 500, json: { error: "boom" } }));
    try {
      await assert.rejects(fn.defaultStore().putFile("p.pdf", BYTES.pdf, "application/pdf"), (e) => e.statusCode === 502 && /A file did not save\. Try again\./.test(e.message));
    } finally { st.undo(); }
  });

  it("links: a PDF opens in the browser; the others download under the name the phone sent", async () => {
    const st = withStorage((url, init) => {
      const body = JSON.parse(init.body);
      return { status: 200, json: body.paths.map((p) => ({ path: p, signedURL: "/object/sign/hr-site-report-files/" + p + "?token=t" })) };
    });
    let out;
    try {
      out = await fn.defaultStore().signFiles([
        { path: "d/a-f1.pdf", name: "DR 0412.pdf", type: "application/pdf" },
        { path: "d/a-f2.xlsx", name: "Manpower Dec 9 & 10.xlsx", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
      ]);
    } finally { st.undo(); }
    assert.equal(st.calls[0].url, "https://db.example/storage/v1/object/sign/hr-site-report-files");
    assert.equal(JSON.parse(st.calls[0].init.body).expiresIn, 3600);
    assert.equal(out["d/a-f1.pdf"], "https://db.example/storage/v1/object/sign/hr-site-report-files/d/a-f1.pdf?token=t");
    assert.equal(out["d/a-f2.xlsx"], "https://db.example/storage/v1/object/sign/hr-site-report-files/d/a-f2.xlsx?token=t&download=Manpower%20Dec%209%20%26%2010.xlsx");
  });

  const missing = (col) => { const e = new Error("Could not find the '" + col + "' column of 'hr_site_reports' in the schema cache"); e.statusCode = 400; e.details = { code: "PGRST204" }; return e; };
  const noCol = (col) => { const e = new Error("column hr_site_reports." + col + " does not exist"); e.statusCode = 400; e.details = { code: "42703" }; return e; };

  it("before the migration: a report with no files saves without the column; one with files is refused with a message", async () => {
    const sent = [];
    const undo = patch(supabase, "rest", async (req) => {
      sent.push(req);
      if (req.method === "POST" && Object.prototype.hasOwnProperty.call(req.body, "files")) throw missing("files");
      return [req.body];
    });
    try {
      const s = fn.defaultStore();
      assert.deepEqual(await s.insertReport({ id: "sr_1", ot: {}, files: [] }), { id: "sr_1", ot: {} });
      await assert.rejects(s.insertReport({ id: "sr_2", ot: {}, files: [{ path: "p" }] }), (e) => e.statusCode === 503 && /Files can't be saved until HR updates the system\. Remove the files and send/.test(e.message));
    } finally { undo(); }
  });

  it("with neither new column there yet, a plain report still saves; overtime is still refused as before", async () => {
    const undo = patch(supabase, "rest", async (req) => {
      if (Object.prototype.hasOwnProperty.call(req.body, "files")) throw missing("files");
      if (Object.prototype.hasOwnProperty.call(req.body, "ot")) throw missing("ot");
      return [req.body];
    });
    try {
      const s = fn.defaultStore();
      assert.deepEqual(await s.insertReport({ id: "sr_1", ot: {}, files: [] }), { id: "sr_1" });
      await assert.rejects(s.insertReport({ id: "sr_2", ot: { kind: "plan", rows: [{}] }, files: [] }), (e) => e.statusCode === 503 && /Overtime can't be saved/.test(e.message));
    } finally { undo(); }
  });

  it("HR's list reads without files, and without ot too, until the migrations run", async () => {
    const queries = [];
    let has = { files: false, ot: true };
    const undo = patch(supabase, "rest", async (req) => {
      queries.push(req.query);
      const cols = (/select=([^&]*)/.exec(req.query) || [])[1] || "";
      if (!has.files && /(^|,)files(,|$)/.test(cols)) throw noCol("files");
      if (!has.ot && /(^|,)ot(,|$)/.test(cols)) throw noCol("ot");
      return [{ id: "sr_1" }];
    });
    try {
      const s = fn.defaultStore();
      assert.deepEqual(await s.listReports("2026-12-09", "2026-12-09"), [{ id: "sr_1" }]);
      assert.equal(queries.length, 3, "09g: with edits, then without edits, then without files");
      assert.match(queries[2], /,ot&/);
      has = { files: false, ot: false };
      queries.length = 0;
      assert.deepEqual(await s.listReports("2026-12-09", "2026-12-09"), [{ id: "sr_1" }]);
      assert.equal(queries.length, 4);
      assert.doesNotMatch(queries[3], /(,|=)(ot|files|edits)(,|&)/);
    } finally { undo(); }
    assert.ok(lib.LIST_COLUMNS.includes("files"));
    assert.ok(!lib.NO_FILES_LIST_COLUMNS.includes("files") && lib.NO_FILES_LIST_COLUMNS.includes("ot"));
    assert.ok(!lib.BASE_LIST_COLUMNS.includes("files") && !lib.BASE_LIST_COLUMNS.includes("ot"));
    assert.equal(lib.missingColumnName(missing("files")), "files");
    assert.equal(lib.missingColumnName(noCol("ot")), "ot");
    assert.equal(lib.missingColumnName(new Error("something else")), "");
  });

  it("the migration adds the files column and a private bucket for the same types, and changes nothing else", () => {
    assert.match(sql, /alter table public\.hr_site_reports\s+add column if not exists files jsonb not null default '\[\]'::jsonb;/);
    assert.match(sql, /'hr-site-report-files', 'hr-site-report-files', false, 3145728,/);
    const listed = (sql.split("array[")[1] || "").split("]")[0].match(/'[^']+'/g).map((x) => x.slice(1, -1));
    assert.deepEqual(listed, lib.FILE_TYPES);
    assert.match(sql, /on conflict \(id\) do nothing;/);
    assert.match(sql, /notify pgrst, 'reload schema';/);
    assert.match(sql, /kfflyzprxcidmsdjhuej/);
    assert.doesNotMatch(sql.replace(/^--.*$/gm, ""), /\b(drop|delete|truncate|update)\b/i);
  });
});

describe("2026-12-09d the phone page", () => {
  it("an Attach a file button for PDF, Word, Excel, CSV or text", () => {
    assert.doesNotThrow(() => new vm.Script(src));
    assert.match(page, /<span class="n">5<\/span>Work done, photos and files/);
    assert.match(page, /<button type="button" class="attach" id="file-pick">Attach a file<span class="ceb">I-attach ang file<\/span><\/button>/);
    const accept = /id="doc-file" accept="([^"]+)" multiple hidden/.exec(page);
    assert.ok(accept, "the hidden file input");
    [".pdf", ".doc", ".docx", ".xls", ".xlsx", ".csv", ".txt"].forEach((x) => assert.ok(accept[1].split(",").includes(x), x));
    assert.doesNotMatch(accept[1], /image/, "pictures go through the photo buttons, which stamp them");
    assert.match(page, /The names ticked, the photos, the files and the location are kept/);
  });

  it("the same limits as the server, and one report stays under Netlify's 6 MB", () => {
    assert.match(src, /var MAX_FILES = 3;/);
    assert.match(src, /var MAX_FILES_BYTES = 3 \* 1024 \* 1024;/);
    assert.match(src, /var MAX_BODY = Math\.floor\(5\.6 \* 1024 \* 1024\);/);
    assert.match(src, /var FILE_EXT = \/\\\.\(pdf\|docx\?\|xlsx\?\|csv\|txt\)\$\/i;/);
    assert.match(src, /if \(files\.length\) payload\.files = files\.map\(function \(f\) \{ return \{ name: f\.name, data: f\.data \}; \}\);/);
    assert.match(src, /if \(JSON\.stringify\(payload\)\.length > MAX_BODY\) \{/);
    assert.ok(src.indexOf("JSON.stringify(payload).length > MAX_BODY") < src.indexOf("busy = true;", src.indexOf("function doSend")), "checked before it starts sending");
    assert.match(src, /The report is too big to send\. Remove a file or some photos\./);
  });

  it("files are read, listed with a remove button, and cleared after sending", () => {
    assert.match(src, /r\.readAsDataURL\(file\);/);
    assert.match(src, /data-fdrop="' \+ i \+ '"/);
    assert.match(src, /files\.splice\(Number\(b\.getAttribute\("data-fdrop"\)\), 1\);/);
    assert.match(src, /photos = \[\];\s*files = \[\];\s*drawFiles\(\);/);
    assert.match(src, /\$\("file-pick"\)\.onclick = function \(\) \{ \$\("doc-file"\)\.click\(\); \};/);
    assert.match(src, /\(out\.files \? " · " \+ esc\(out\.files\) \+ " file"/, "the receipt counts them");
  });

  it("adding: a wrong kind, a 4th file or too many MB is said, not sent", async () => {
    const box = {};
    const el = (id) => box[id] || (box[id] = { innerHTML: "", textContent: "", hidden: false, value: "", addEventListener() {}, set onclick(f) {}, className: "", disabled: false });
    function FileReader() {}
    FileReader.prototype.readAsDataURL = function (f) { this.result = "data:x;base64," + Buffer.from(f.body || "x").toString("base64"); setTimeout(() => this.onload(), 0); };
    const sandbox = {
      document: { getElementById: el, querySelectorAll: () => [], addEventListener() {} },
      window: { addEventListener() {}, crypto: { getRandomValues: (a) => a }, scrollTo() {} },
      navigator: {}, localStorage: { getItem: () => null, setItem() {} }, location: { href: "" },
      FileReader, Promise, setTimeout, setInterval: () => 0, clearInterval() {}, Date, Math, JSON, btoa: (x) => Buffer.from(x, "binary").toString("base64"), fetch: () => new Promise(() => {}), URL,
    };
    sandbox.window.document = sandbox.document;
    const hooked = src.replace(/\}\)\(\);\s*$/, "window.__t = { addDocs: addDocs, files: function () { return files; } };\n})();");
    vm.runInNewContext(hooked, sandbox);
    const t = sandbox.window.__t;
    assert.ok(t, "the page's functions are reachable in the test");
    await t.addDocs([{ name: "DR.pdf", size: 1000, body: "%PDF-1" }, { name: "photo.jpg", size: 1000 }]);
    assert.equal(t.files().length, 1);
    assert.match(el("send-msg").innerHTML, /photo\.jpg: only PDF, Word, Excel, CSV or text files/);
    assert.match(el("files").innerHTML, /DR\.pdf<\/span><span class="fs">1 KB/);
    await t.addDocs([{ name: "big.xlsx", size: 3 * 1024 * 1024 }]);
    assert.match(el("send-msg").innerHTML, /big\.xlsx \(3\.0 MB\) is too big: 3 MB in all/);
    await t.addDocs([{ name: "b.csv", size: 50 }, { name: "c.txt", size: 50 }, { name: "d.doc", size: 50 }]);
    assert.equal(t.files().length, 3);
    assert.match(el("send-msg").innerHTML, /d\.doc: at most 3 files in one report\./);
    assert.match(el("file-count").innerHTML, /^3 of 3 files · /);
  });
});

describe("2026-12-09d HR's Site Reports screen", () => {
  const row = {
    id: "sr_1", part: "am", site: "Tawason Yard 2", filer_name: "Dela Cruz, Juan", counted_at: "2026-12-09T00:40:00.000Z", submitted_at: "2026-12-09T00:40:00.000Z",
    people: [{ empId: "e1253", name: "Dela Cruz, Juan", present: true }], work_done: "Slab", photo_paths: [],
    files: [{ path: "2026-12-09/sr_1-f1.pdf", name: "DR <0412>.pdf", type: "application/pdf", bytes: 204800 }, { path: "2026-12-09/sr_1-f2.xlsx", name: "Manpower.xlsx", type: "x", bytes: 2.5 * 1048576 }],
  };

  it("each file is a link with its size; names are escaped; a missing link says reload", () => {
    const h = sr.filesHtml(row, { "2026-12-09/sr_1-f1.pdf": "https://signed.example/a?token=1&x=2" });
    assert.match(h, /File: <a href="https:\/\/signed\.example\/a\?token=1&amp;x=2" target="_blank" rel="noopener">DR &lt;0412&gt;\.pdf <span class="lbl">200 KB<\/span><\/a>/);
    assert.match(h, /File: Manpower\.xlsx <span class="lbl">2\.5 MB<\/span> <span class="lbl">\(link not ready, reload\)<\/span>/);
    assert.equal(sr.filesHtml(Object.assign({}, row, { files: [] }), {}), "");
    assert.equal(sr.filesHtml({}, {}), "", "a report from before 09d");
  });

  it("the printed day names the files", () => {
    const groups = [{ site: "Tawason Yard 2", status: "New", am: row, pm: null }];
    const out = sr.printHtml(groups, {}, "2026-12-09", "");
    assert.match(out, /<b>Files<\/b> \(in the HR portal\): DR &lt;0412&gt;\.pdf; Manpower\.xlsx/);
  });
});

describe("the current build", () => {
  it("this is build 2026-12-09g", () => {
    assert.match(html, /const BUILD = "2026-12-09g"/);
  });
});
