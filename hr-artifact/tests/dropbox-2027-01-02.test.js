"use strict";

/* The HR Drop box. All names here are made up. */

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const box = require("../public/hr-dropbox.js");
const menu = require("../public/hr-menu.js");
const lib = require("../netlify/lib/committee");
const hire = require("../netlify/lib/hire");

const read = (f) => fs.readFileSync(path.join(__dirname, "../public", f), "utf8");

test("a file name tells whose it is only when one person fits", () => {
  const people = [{ id: "1", no: "1394", name: "Santos, Maria L." }, { id: "2", no: "1388", name: "Cruz, Ben A." }, { id: "3", no: "1390", name: "Cruz, Carlo" }, { id: "4", name: "Dela Peña, Jose Jr." }];
  const g = (f) => box.guessPerson(f, people);
  assert.equal(g("1394 - BIRTH CERTIFICATE .pdf"), "1");
  assert.equal(g("1394-RESUME.pdf"), "1");
  assert.equal(g("Cruz Carlo NBI.jpg"), "3");
  assert.equal(g("dela pena_jose_tor.pdf"), "4");
  assert.equal(g("Cruz NBI.jpg"), "", "two people named Cruz");
  assert.equal(g("IMG_1394.jpg"), "", "a camera number is not an employee number");
  assert.equal(g("2026 - 1394.pdf"), "");
});

test("an applicant's papers go to their rows on the new 201, once", () => {
  const a = { resumeLink: "/r", photoLink: "/p", appliedOn: "2027-01-01", application: { linkId: "h1", on: "2027-01-02" }, exams: [{ title: "Aptitude", linkId: "h2", on: "2027-01-02" }, { title: "On paper" }], interviews: [{ type: "Final", linkId: "h3", date: "2027-01-02" }], docs: { nbi: { link: "/n", links: [{ url: "/n", title: "NBI" }, { url: "/n2" }] }, psa: { s: "miss", link: "", links: [] } } };
  assert.deepEqual(box.papersOf(a).map((x) => x.row + " " + x.url), ["resume /r", "resume /.netlify/functions/hire?record=h1", "photo /p", "iqtest /.netlify/functions/hire?record=h2", "initint /.netlify/functions/hire?record=h3", "nbi /n", "nbi /n2"]);
  assert.match(read("index.html"), /hrDropbox\.carry\(a,e\);\s+say\("Creating the 201 record/);
});

test("certificates sent with the bio-data are kept by their own row, once", () => {
  const page = require("../public/hr-hire.js"), got = { id: "h1", result: { on: "2027-01-02", form: { lastName: "Santos", firstName: "Maria" }, uploads: { certs: [{ path: "hire/h1/a.jpg" }, { path: "hire/h1/b.jpg" }] } } };
  const a = page.fileApplication(page.fileApplication({ id: "a1" }, got), got);
  assert.equal(a.docs.certs.links.length, 2);
  assert.equal(box.papersOf(a).filter((x) => x.row === "certs").length, 2);
});

test("the page is under 201 Files, and the portal loads it", () => {
  const g = menu.group([{ k: "employees", n: "201 Files" }, { k: "dropbox", n: "Drop box" }]);
  assert.equal(g.length, 1); assert.equal(g[0].pages[1].k, "dropbox");
  assert.match(read("claude-shim.js"), /loadCompanion\("\/hr-dropbox\.js"/);
});

test("the hiring page's papers use the 201's own rows and show in the documents", () => {
  const index = read("index.html");
  Object.keys(lib.PAPERS).forEach((k) => assert.ok(index.includes('{k:"' + k + '"'), k));
  const a = { id: "a1", name: "Santos, Maria" };
  assert.equal(lib.attachPatch(a, { doc: "payslip", path: "hire-a1/x.pdf" }, "2027-01-02").status, 400);
  assert.equal(lib.attachPatch({ ...a, hiredEmpId: "e1" }, { doc: "nbi", path: "hire-a1/x.pdf" }, "2027-01-02").status, 409);
  const one = lib.attachPatch(a, { doc: "resume", title: "cv.pdf", path: "hire-a1/2027-01/u-cv.pdf" }, "2027-01-02").next;
  const two = lib.attachPatch(one, { doc: "resume", title: "cv2.pdf", path: "hire-a1/2027-01/u-cv2.pdf" }, "2027-01-02").next;
  assert.equal(two.docs.resume.links.length, 2); assert.equal(two.resumeLink, one.resumeLink);
  assert.deepEqual(hire.sheetOf(two, []).docs.map((d) => d.path), ["hire-a1/2027-01/u-cv.pdf", "hire-a1/2027-01/u-cv2.pdf"]);
  /* an HR screen opened before, which then adds a paper of its own */
  const stored = lib.stamp(a, one, "Cora", new Date("2027-01-02T01:00:00Z"));
  const kept = lib.keep(stored, { ...a, docs: { nbi: { s: "on", link: "/n", links: [{ url: "/n" }] } } });
  assert.equal(kept.docs.resume.links.length, 1); assert.equal(kept.docs.nbi.link, "/n");
});
