"use strict";

/* 2026-12-08m — a face on every 201 file.
   Jeffrey, 8 Dec 2026: "i noticed the 201 files pictures are missing" / "can
   you put it and search for their faces" / "since they have IDs so they must
   have a picture somwehere". */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const faces = require("../public/hr-201-faces");
const src = fs.readFileSync(path.join(ROOT, "public/hr-201-faces.js"), "utf8");
const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
const shim = fs.readFileSync(path.join(ROOT, "public/claude-shim.js"), "utf8");
const clockSrc = fs.readFileSync(path.join(ROOT, "public/hr-timeclock.js"), "utf8");

const FACE = "/.netlify/functions/files?path=201-faces/2026-12/abc-1353-face.jpg";
const docFilesOf = (slot) => [slot.link].concat(slot.links || []).filter(Boolean).map((u) => (typeof u === "string" ? { url: u, title: "" } : u));

describe("2026-12-08m where a face is looked for", () => {
  it("reads Drive ids, folder links and the stored face", () => {
    assert.equal(faces.driveIdOf("https://drive.google.com/file/d/18gOYPMQyf-WHthV7P0K5ZoNz9HpHfW3K/view"), "18gOYPMQyf-WHthV7P0K5ZoNz9HpHfW3K");
    assert.equal(faces.driveIdOf("https://drive.google.com/open?id=18gOYPMQyf-WHthV7P0K5ZoNz9HpHfW3K"), "18gOYPMQyf-WHthV7P0K5ZoNz9HpHfW3K");
    assert.equal(faces.folderIdOf({ folderLink: "https://drive.google.com/drive/folders/1lbOgEpoOqxdI_hhdYLrV3ag5C7BYo2JP" }), "1lbOgEpoOqxdI_hhdYLrV3ag5C7BYo2JP");
    assert.equal(faces.folderIdOf({ folderId: "1lbOgEpoOqxdI_hhdYLrV3ag5C7BYo2JP" }), "1lbOgEpoOqxdI_hhdYLrV3ag5C7BYo2JP");
    assert.equal(faces.folderIdOf({}), "");
    assert.equal(faces.faceOf({ face: FACE }), FACE);
    assert.equal(faces.faceOf({ face: "https://evil.example/x.jpg" }), "", "only the portal's own storage");
    assert.equal(faces.faceOf({ face: "/.netlify/functions/files?path=a\"onerror=x" }), "");
  });

  it("a 201 folder with no link is found by the person's name, one exact match only", () => {
    assert.equal(faces.nameKey("Dela Cruz, Juan M. (CF, no id)"), "dela cruz|juan");
    assert.equal(faces.nameKey("Juan Dela Cruz"), "", "HR names are Last, First");
    const idx = faces.folderIndex([{ id: "1", title: "Dela Cruz, Juan" }, { id: "2", title: "Reyes, Ana" }, { id: "3", title: "Reyes, Ana B." }, { id: "4", title: "Misc" }]);
    assert.deepEqual(idx, { "dela cruz|juan": "1" }, "two Ana Reyes folders: neither is used");
  });

  it("or by Drive files named with the employee number", () => {
    const files = [{ id: "a", title: "1353 - 2x2 PICTURE.pdf" }, { id: "b", title: "13530 - x.pdf" }, { id: "c", title: "1353-Jaica ID Front.jpg" }, { id: "d", title: "Copy of 1353.pdf" }];
    assert.deepEqual(faces.numberedFiles(files, "1353").map((f) => f.id), ["a", "c"]);
    assert.deepEqual(faces.numberedFiles(files, ""), []);
  });

  it("the person's own files, best first: photo slot, pictures and the company ID, ID slots, ID files", () => {
    const e = {
      docs: {
        photo: { link: "https://drive.google.com/file/d/PHOTOxxxxxxxxxxxxxxxxxxxx/view" },
        govid: { links: [{ url: "https://drive.google.com/file/d/GOVIDxxxxxxxxxxxxxxxxxxxx/view", title: "UMID.pdf" }] },
        sss: { link: "/.netlify/functions/files?path=misc/2026-11/x-sss.jpg" },
        resume: { link: "https://drive.google.com/file/d/PHOTOxxxxxxxxxxxxxxxxxxxx/view" },
      },
    };
    const folder = [
      { id: "F-CONTRACTxxxxxxxxxxxxxxx", title: "1353 - CONTRACT.pdf", mimeType: "application/pdf" },
      { id: "F-NATIDxxxxxxxxxxxxxxxxxxx", title: "1353 - VALID ID (NATIONAL ID).pdf", mimeType: "application/pdf" },
      { id: "F-FRONTxxxxxxxxxxxxxxxxxxx", title: "1353-Jaica ID Front.jpg", mimeType: "image/jpeg" },
      { id: "F-2X2xxxxxxxxxxxxxxxxxxxxx", title: "1353 - 2x2 PICTURE.pdf", mimeType: "application/pdf" },
      { id: "F-SUBxxxxxxxxxxxxxxxxxxxxx", title: "Photos", mimeType: "application/vnd.google-apps.folder" },
      { id: "F-SHEETxxxxxxxxxxxxxxxxxxx", title: "1353 - ID list", mimeType: "application/vnd.google-apps.spreadsheet" },
    ];
    const out = faces.sourcesFor(e, folder, docFilesOf, "201 folder (found by name)");
    assert.deepEqual(out.map((s) => s.driveId || s.url), [
      "PHOTOxxxxxxxxxxxxxxxxxxxx",
      "F-FRONTxxxxxxxxxxxxxxxxxxx",
      "F-2X2xxxxxxxxxxxxxxxxxxxxx",
      "GOVIDxxxxxxxxxxxxxxxxxxxx",
      "/.netlify/functions/files?path=misc/2026-11/x-sss.jpg",
      "F-NATIDxxxxxxxxxxxxxxxxxxx",
    ], "the resume repeats the photo and is not tried twice; no contract, folder or sheet");
    assert.equal(out[0].from, "photo slot");
    assert.equal(out[1].from, "201 folder (found by name)");
    assert.equal(out[3].from, "ID");
    assert.ok(faces.sourcesFor({}, [], docFilesOf).length === 0);
  });
});

describe("2026-12-08m finding and cropping the face", () => {
  it("looks at the whole page and at smaller squares inside it", () => {
    const t = faces.tilesFor(1600, 2263);
    assert.deepEqual(t[0], { x: 0, y: 0, w: 1600, h: 2263 });
    assert.ok(t.length > 20, t.length);
    t.forEach((r) => assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= 1600 && r.y + r.h <= 2263, JSON.stringify(r)));
    const sides = new Set(t.slice(1).map((r) => r.w));
    assert.deepEqual([...sides].sort((a, b) => a - b), [608, 992]);
    assert.equal(faces.tilesFor(200, 200).length, 1, "a small picture is only looked at whole");
  });

  it("picks the surest face; between near-equal ones the larger (an ID's ghost picture loses)", () => {
    assert.equal(faces.pickFace([{ x: 0, y: 0, w: 50, h: 50, score: 0.4 }]), null);
    const main = { x: 100, y: 100, w: 120, h: 120, score: 0.91 };
    const ghost = { x: 600, y: 120, w: 40, h: 40, score: 0.95 };
    const dupe = { x: 104, y: 98, w: 118, h: 121, score: 0.97 };
    assert.equal(faces.pickFace([ghost, main]), main);
    assert.equal(faces.pickFace([ghost, main, dupe]), dupe, "the same face from two squares counts once");
    const far = { x: 900, y: 900, w: 200, h: 200, score: 0.7 };
    assert.equal(faces.pickFace([ghost, far]), ghost, "a much less sure face does not win on size");
  });

  it("crops head and shoulders, 3:4, inside the picture", () => {
    const b = faces.cropBox({ x: 400, y: 300, w: 100, h: 110 }, 1600, 2263);
    assert.equal(b.w, 220);
    assert.equal(b.h, 293);
    assert.equal(b.x, 340);
    assert.equal(b.y, 234);
    const edge = faces.cropBox({ x: 5, y: 5, w: 300, h: 300 }, 500, 500);
    assert.ok(edge.x >= 0 && edge.y >= 0 && edge.x + edge.w <= 500 && edge.y + edge.h <= 500, JSON.stringify(edge));
    assert.ok(Math.abs(edge.w / edge.h - 0.75) < 0.01);
  });
});

describe("2026-12-08m the 201 Photos screen", () => {
  const people = [
    { id: "e1", name: "Dela Cruz, Juan", empNo: "1353", face: FACE, faceFrom: "photo slot: 1353 - 2x2 PICTURE.pdf" },
    { id: "e2", name: "Reyes, Ana", empNo: "1354", docs: { photo: { link: "https://drive.google.com/file/d/PHOTOxxxxxxxxxxxxxxxxxxxx/view" } } },
    { id: "e3", name: "Santos, Pedro", folderLink: "https://drive.google.com/drive/folders/1lbOgEpoOqxdI_hhdYLrV3ag5C7BYo2JP" },
    { id: "e4", name: "Lim, Rosa" },
  ];
  function host(S) {
    return { __hrS: S, document: { getElementById: () => null, addEventListener() {} }, activeEmps: () => Object.values(S.employees), docFiles: docFilesOf, queueEmpSave(id) { this.saved.push(id); }, saved: [], TODAY: "2026-12-08" };
  }
  const S0 = () => ({ ui: { view: "faces" }, employees: Object.fromEntries(people.map((p) => [p.id, JSON.parse(JSON.stringify(p))])), settings: {} });

  it("counts who has a face, who has something to search, who has nothing", () => {
    assert.deepEqual(faces.counts(people, docFilesOf), { total: 4, face: 1, scan: 2, none: 1 });
  });

  it("says nothing is saved until Save, and offers Find faces for the people without one", () => {
    const S = S0();
    const out = faces.viewHtml(host(S), S);
    assert.match(out, /nothing is saved until you press Save/);
    assert.match(out, /It does not mark the 2x2 photo requirement as filed/);
    assert.match(out, /data-face-find>Find faces for 3 people/);
    assert.match(out, /data-face-save disabled>Save 0 ticked/);
    assert.match(out, /<b>1<\/b> with a face/);
    assert.doesNotMatch(out, /Dela Cruz, Juan/, "people with a face are hidden until Everyone is picked");
    assert.match(out, /data-face-upload="e4"/);
    S.ui.faces.show = "all";
    const all = faces.viewHtml(host(S), S);
    assert.match(all, /Dela Cruz, Juan/);
    assert.match(all, /data-face-remove="e1"/);
    assert.match(all, /photo slot: 1353 - 2x2 PICTURE\.pdf/);
  });

  it("a found face shows ticked with where it came from; Save counts the ticked ones", () => {
    const S = S0();
    const h = host(S);
    faces.viewHtml(h, S);
    S.ui.faces.rows.e2 = { status: "found", preview: "data:image/jpeg;base64,AAAA", from: "photo slot", title: "1354 - 2x2 PICTURE.pdf", use: true };
    S.ui.faces.rows.e3 = { status: "none", tried: 3 };
    S.ui.faces.rows.e4 = { status: "nothing" };
    const out = faces.viewHtml(h, S);
    assert.match(out, /data-face-use="e2" checked/);
    assert.match(out, /from photo slot: 1354 - 2x2 PICTURE\.pdf/);
    assert.match(out, /no face found in 3 files/);
    assert.match(out, /no 201 picture or ID on file/);
    assert.match(out, /data-face-save>Save 1 ticked/);
  });

  it("saving sets the face on the 201 and queues the 201 save; Remove takes it off", () => {
    const S = S0();
    const h = host(S);
    assert.equal(faces.setFace(h, S, "e2", FACE, "photo slot: 1354 - 2x2 PICTURE.pdf"), true);
    assert.equal(S.employees.e2.face, FACE);
    assert.equal(S.employees.e2.faceFrom, "photo slot: 1354 - 2x2 PICTURE.pdf");
    assert.equal(S.employees.e2.faceOn, "2026-12-08");
    assert.deepEqual(h.saved, ["e2"]);
    faces.setFace(h, S, "e2", "", "");
    assert.equal(S.employees.e2.face, undefined);
    assert.equal(S.employees.e2.faceFrom, undefined);
    assert.equal(faces.setFace(h, S, "nobody", FACE, ""), false);
  });

  it("works in this browser with pinned libraries, loaded only on Find faces, never the clock selfies", () => {
    assert.match(src, /pdf\.js\/3\.11\.174\//);
    assert.match(src, /@mediapipe\/tasks-vision@0\.10\.14/);
    assert.match(src, /blaze_face_short_range\/float16\/1\//);
    const attachBody = src.slice(src.indexOf("function attach(host)"), src.indexOf("var apiObj"));
    assert.doesNotMatch(attachBody, /loadLibs/, "nothing loads until HR presses Find faces");
    assert.doesNotMatch(src, /functions\/time-clock|hr_time_punches|hr-time-punches/, "the clock's selfies are for attendance only");
    assert.match(src, /parentId: "201-faces"/);
    assert.match(src, /isEvalSupported: false/);
  });
});

describe("2026-12-08m the 201 register draws the face", () => {
  const start = html.indexOf("const esc = ");
  const code = html.slice(start, html.indexOf("\n", start)) + "\n"
    + html.slice(html.indexOf("const initials = "), html.indexOf("const initials = ") + 400).split("\n")[0] + "\n"
    + html.slice(html.indexOf("const FACE_URL_RE"), html.indexOf("\n}", html.indexOf("function avHtml(")) + 2)
    + "\nthis.avHtml = avHtml;";
  const ctx = {};
  vm.runInNewContext(code, ctx);

  it("the face when there is one, the initials otherwise", () => {
    assert.equal(ctx.avHtml({ name: "Dela Cruz, Juan" }, "span"), '<span class="av">DC</span>');
    const out = ctx.avHtml({ name: "Dela Cruz, Juan", face: FACE }, "div");
    assert.match(out, /^<div class="av face" data-ini="DC"><img src="\/\.netlify\/functions\/files\?path=201-faces\/2026-12\/abc-1353-face\.jpg" alt="" loading="lazy"/);
    assert.match(out, /onerror="var p=this\.parentNode;p\.classList\.remove\('face'\);p\.textContent=p\.getAttribute\('data-ini'\)"/, "a picture that does not load falls back to the initials");
    assert.equal(ctx.avHtml({ name: "X, Y", face: "https://evil.example/a.jpg" }), '<span class="av">XY</span>');
  });

  it("in the register list and on the open 201 file", () => {
    assert.match(html, /\+ avHtml\(x,"span"\)\n {5}\+ '<span class="t"><b>'/);
    assert.match(html, /\+ avHtml\(e,"div"\)\n {3}\+ '<div style="flex:1;min-width:0">'/);
    assert.match(html, /\.av\.face img\{width:100%;height:100%;object-fit:cover/);
    assert.match(clockSrc, /the face saved on 201 Photos comes first/);
  });

  it("the companion loads after Site Reports, and this is build 2026-12-09c", () => {
    assert.match(shim, /loadCompanion\("\/hr-201-faces\.js", "data-hr-201-faces"\)/);
    assert.ok(shim.indexOf("/hr-201-faces.js") > shim.indexOf("/hr-sitereport.js"));
    assert.match(html, /const BUILD = "2026-12-09c"/);
  });
});
