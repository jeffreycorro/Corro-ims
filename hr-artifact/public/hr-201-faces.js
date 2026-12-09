/* 201 photos: each person's face on their 201 file (build 2026-12-08m).
 *
 * Jeffrey, 8 Dec 2026: "i noticed the 201 files pictures are missing" /
 * "can you put it and search for their faces".
 *
 * The 201 register only drew initials. The pictures HR has are scans in
 * Google Drive (the "Photo 1x1 / 2x2" slot, "ID Picture" / "2x2" files in the
 * person's 201 folder, IDs and data sheets), mostly PDFs, which a browser
 * cannot show from Drive without a Google sign-in.
 *
 * This screen (Records → 201 Photos) looks through each person's OWN 201
 * files only, in this order: the photo slot, picture files in their 201
 * folder (2x2, 1x1, ID Picture, the company ID front), the ID slots, ID files
 * in their 201 folder. Their 201 folder is the one linked on the 201; if none
 * is linked, the folder with their name under Settings → 201 Active (one
 * exact surname + first-name match only); if none, Drive files whose name
 * starts with their employee number (HR names scans "1353 - 2x2 PICTURE"). It opens each file in
 * this browser (pdf.js for PDFs), finds the face (MediaPipe face detector,
 * run here; nothing is sent anywhere), and crops a 3:4 head-and-shoulders
 * picture. HR sees every face next to the name and ticks the right ones;
 * nothing is saved until HR presses Save. Saving puts the crop in the portal's
 * own file storage and sets employee.face, which the 201 register draws in
 * place of the initials. For people with nothing on file HR uploads or takes
 * a photo. The "Photo 1x1 / 2x2" requirement is not marked filed by this:
 * a face cut from an ID is not the 2x2 photo the checklist asks for.
 * Time clock selfies are not used: the clock tells people its pictures are
 * for attendance and payroll only.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.hr201Faces = api;
  if (typeof window !== "undefined" && window && window.document) {
    window.hr201Faces = api;
    var go = function () {
      try { api.attach(window); } catch (e) { /* the portal keeps working without it */ }
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
    else go();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var VIEW = "faces";
  var DRIVE_API = "/.netlify/functions/drive";
  var FILES_API = "/.netlify/functions/files";
  var FILES_URL_RE = /^\/\.netlify\/functions\/files\?path=[A-Za-z0-9._%\-\/]+$/;
  /* loaded only when HR presses Find faces */
  var PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/";
  var MEDIAPIPE = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
  var FACE_MODEL = "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite";
  var PIC_RE = /(2\s*x\s*2|1\s*x\s*1|id\s*pic|picture|photo|id\s*front|front\s*id)/i;
  var FOLDER_MIME = "application/vnd.google-apps.folder";
  var ID_RE = /(\bids?\b|i\.d\.|umid|\bsss\b|philhealth|\bphic\b|pag-?ibig|\bhdmf\b|\btin\b|\bnbi\b|licen[sc]e|passport|postal|voter|philsys|national|data\s*sheet|\bpds\b|resume|bio-?data)/i;
  var ID_SLOTS = ["govid", "nbi", "license", "sss", "phic", "hdmf", "tin", "datasheet", "resume"];
  var MAX_SOURCES = 6;
  var MIN_SCORE = 0.6;
  /* 08n: on the live run real faces scored 0.88-0.97 and the form lines of a
     data sheet 0.67-0.75. Below this a face shows unticked, "not sure". */
  var SURE_SCORE = 0.85;
  var OUT_W = 300, OUT_H = 400;

  function str(v) { return v == null ? "" : String(v); }
  function esc(s) {
    return str(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ---- pure parts ---- */

  function driveIdOf(url) {
    var u = str(url);
    var m = /\/d\/([-\w]{20,})/.exec(u) || /[?&]id=([-\w]{20,})/.exec(u) || /\/folders\/([-\w]{20,})/.exec(u);
    return m ? m[1] : "";
  }
  function folderIdOf(e) {
    var raw = str(e && (e.folderId || e.folderLink));
    var m = /\/folders\/([-\w]{20,})/.exec(raw) || /^([-\w]{20,})$/.exec(raw.trim()) || /[?&]id=([-\w]{20,})/.exec(raw);
    return m ? m[1] : "";
  }
  /* "Dela Cruz, Juan M. (CF, no id)" → "dela cruz|juan" */
  function nameKey(name) {
    var n = str(name).toLowerCase().replace(/\(.*?\)/g, " ").replace(/[^a-z\u00c0-\u024f, ]/g, " ").replace(/\s+/g, " ").trim();
    var i = n.indexOf(",");
    if (i < 0) return "";
    var last = n.slice(0, i).trim();
    var first = n.slice(i + 1).trim().split(" ")[0] || "";
    return last && first ? last + "|" + first : "";
  }
  /* folders: [{id,title}] → nameKey → id, only where one folder has that name */
  function folderIndex(folders) {
    var by = {};
    (folders || []).forEach(function (f) {
      var k = nameKey(f && f.title);
      if (!k || !f.id) return;
      by[k] = by[k] === undefined ? f.id : null;
    });
    var out = {};
    Object.keys(by).forEach(function (k) { if (by[k]) out[k] = by[k]; });
    return out;
  }
  /* Drive files named for this employee number: "1353 - 2x2 PICTURE.pdf", "1353-Name ID Front.jpg" */
  function numberedFiles(files, empNo) {
    var no = str(empNo).trim();
    if (!/^\d{3,6}$/.test(no)) return [];
    var re = new RegExp("^\\s*0*" + no + "(?!\\d)");
    return (files || []).filter(function (f) { return f && f.id && re.test(str(f.title)); });
  }
  function faceOf(e) {
    var f = str(e && e.face);
    return FILES_URL_RE.test(f) ? f : "";
  }
  function fileUrlOf(x) { return str(x && typeof x === "object" ? x.url : x); }
  function fileTitleOf(x) { return str(x && typeof x === "object" ? x.title : ""); }

  /* Where to look, best first. docFilesOf(slot) → [{url,title}]; folderFiles
     → Drive listing of the person's 201 folder [{id,title,mimeType}]. Only
     PDFs and images; at most MAX_SOURCES files. */
  function sourcesFor(e, folderFiles, docFilesOf, folderHow) {
    var how = folderHow || "201 folder";
    var out = [];
    var seen = {};
    var docs = (e && e.docs) || {};
    function add(src) {
      var key = src.driveId || src.url;
      if (!key || seen[key]) return;
      if (src.mimeType && !/^(application\/pdf|image\/)/i.test(src.mimeType)) return;
      seen[key] = true;
      out.push(src);
    }
    function fromSlot(k, from) {
      var list = [];
      try { list = docs[k] ? docFilesOf(docs[k]) : []; } catch (err) { list = []; }
      list.forEach(function (x) {
        var url = fileUrlOf(x);
        var id = driveIdOf(url);
        if (id) add({ driveId: id, title: fileTitleOf(x) || (from + " scan"), from: from });
        else if (FILES_URL_RE.test(url) && !/\.(heic|heif|docx?|xlsx?)(?:$|&)/i.test(decodeURIComponent(url))) add({ url: url, title: fileTitleOf(x) || (from + " scan"), from: from });
      });
    }
    var folder = (folderFiles || []).filter(function (f) { return f && f.id && f.mimeType !== FOLDER_MIME; });
    fromSlot("photo", "photo slot");
    folder.filter(function (f) { return PIC_RE.test(str(f.title)); })
      .forEach(function (f) { add({ driveId: f.id, title: str(f.title), mimeType: f.mimeType, from: how }); });
    ID_SLOTS.forEach(function (k) { fromSlot(k, k === "datasheet" ? "data sheet" : k === "resume" ? "resume" : "ID"); });
    folder.filter(function (f) { return !PIC_RE.test(str(f.title)) && ID_RE.test(str(f.title)); })
      .forEach(function (f) { add({ driveId: f.id, title: str(f.title), mimeType: f.mimeType, from: how }); });
    return out.slice(0, MAX_SOURCES);
  }

  /* Squares to run the detector on: the whole page, then smaller squares
     (the short-range detector misses a face that is small on a full page). */
  function tilesFor(w, h) {
    var out = [{ x: 0, y: 0, w: w, h: h }];
    [0.62, 0.38].forEach(function (s) {
      var side = Math.round(Math.min(w, h) * s);
      if (side < 160) return;
      var step = Math.max(1, Math.round(side / 2));
      var xs = [], ys = [];
      for (var x = 0; x + side < w; x += step) xs.push(x);
      xs.push(Math.max(0, w - side));
      for (var y = 0; y + side < h; y += step) ys.push(y);
      ys.push(Math.max(0, h - side));
      ys.forEach(function (yy) { xs.forEach(function (xx) { out.push({ x: xx, y: yy, w: side, h: side }); }); });
    });
    return out;
  }
  function iou(a, b) {
    var x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
    var x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
    var inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    var u = a.w * a.h + b.w * b.h - inter;
    return u > 0 ? inter / u : 0;
  }
  /* The person's face: the surest detection; between two near-equal ones the
     larger (an ID's small "ghost" picture loses to the main one). */
  function pickFace(dets, minScore) {
    var min = minScore == null ? MIN_SCORE : minScore;
    var list = (dets || []).filter(function (d) { return d && d.score >= min && d.w > 8 && d.h > 8; })
      .sort(function (a, b) { return b.score - a.score; });
    var kept = [];
    list.forEach(function (d) { if (!kept.some(function (k) { return iou(k, d) > 0.3; })) kept.push(d); });
    if (!kept.length) return null;
    var top = kept[0].score;
    var close = kept.filter(function (d) { return d.score >= top - 0.08; });
    close.sort(function (a, b) { return b.w * b.h - a.w * a.h; });
    return close[0];
  }
  /* Head and shoulders around the face, 3:4, kept inside the picture. */
  function cropBox(face, W, H) {
    var cw = face.w * 2.2;
    var ch = cw * 4 / 3;
    if (cw > W) { cw = W; ch = cw * 4 / 3; }
    if (ch > H) { ch = H; cw = ch * 3 / 4; }
    var cx = face.x + face.w / 2;
    var x = cx - cw / 2;
    var y = face.y - face.h * 0.6;
    x = Math.min(Math.max(0, x), W - cw);
    y = Math.min(Math.max(0, y), H - ch);
    return { x: Math.round(x), y: Math.round(y), w: Math.round(cw), h: Math.round(ch) };
  }
  function counts(emps, docFilesOf) {
    var c = { total: 0, face: 0, scan: 0, none: 0 };
    (emps || []).forEach(function (e) {
      c.total++;
      if (faceOf(e)) { c.face++; return; }
      var slot = e.docs && e.docs.photo;
      var has = false;
      try { has = !!(slot && docFilesOf(slot).length); } catch (err) { has = false; }
      if (has || folderIdOf(e)) c.scan++;
      else c.none++;
    });
    return c;
  }

  /* ---- the portal side ---- */
  function bindStore(host) {
    if (host && host.__hrS) return host.__hrS;
    try {
      var s = host.document.createElement("script");
      s.textContent = "window.__hrS=S;";
      (host.document.documentElement || host.document.head).appendChild(s);
      if (s.parentNode) s.parentNode.removeChild(s);
    } catch (e) { /* not in the portal */ }
    return (host && host.__hrS) || {};
  }
  function state(S) {
    S.ui = S.ui || {};
    if (!S.ui.faces) S.ui.faces = { rows: {}, running: false, stop: false, done: 0, todo: 0, saving: false, show: "missing", msg: "" };
    return S.ui.faces;
  }
  function toast(host, msg, kind) { if (host && typeof host.toast === "function") host.toast(msg, kind); }
  function rerender(host) {
    var S = bindStore(host);
    if (S.ui && S.ui.view === VIEW && typeof host.render === "function") host.render();
  }
  function docFilesFn(host) {
    return function (slot) {
      if (typeof host.docFiles === "function") return host.docFiles(slot);
      return [slot && slot.link].concat(slot && Array.isArray(slot.links) ? slot.links : []).filter(Boolean);
    };
  }
  function peopleOf(host, S) {
    var list = typeof host.activeEmps === "function" ? host.activeEmps() : Object.values(S.employees || {});
    return list.slice().sort(function (a, b) { return str(a.name).localeCompare(str(b.name)); });
  }
  function nameOf(host, e) {
    return typeof host.empRosterName === "function" ? host.empRosterName(e) : str(e.name);
  }

  function post(url, body) {
    return fetch(url, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (!res.ok) throw new Error(j.error || "The portal did not answer (" + res.status + ").");
        return j;
      });
    });
  }
  function driveSearch(query, maxPages) {
    var out = [];
    var page = function (token, n) {
      var args = { query: query, pageSize: 200 };
      if (token) args.pageToken = token;
      return post(DRIVE_API, { tool: "search_files", args: args }).then(function (j) {
        var p = j.payload || {};
        out = out.concat(p.files || []);
        if (p.nextPageToken && n + 1 < (maxPages || 5)) return page(p.nextPageToken, n + 1);
        return out;
      });
    };
    return page("", 0);
  }
  function driveList(folderId) {
    return driveSearch("'" + folderId + "' in parents", 3);
  }
  /* The 201 Active folder's person folders, read once per Find faces. */
  function activeFolderIndex(S) {
    var st = state(S);
    if (st.folderIndex) return st.folderIndex;
    var root = str(S.settings && S.settings.hr201Active).trim();
    var m = /([-\w]{20,})/.exec(root);
    st.folderIndex = m
      ? driveSearch("'" + m[1] + "' in parents and mimeType = '" + FOLDER_MIME + "'", 5).then(folderIndex).catch(function () { return {}; })
      : Promise.resolve({});
    return st.folderIndex;
  }
  /* The person's 201 folder files: the linked folder, else the one with their
     name under 201 Active, else Drive files named with their employee number. */
  function personFiles(S, e) {
    var fid = folderIdOf(e);
    if (fid) return driveList(fid).then(function (files) { return { files: files, how: "201 folder" }; });
    return activeFolderIndex(S).then(function (idx) {
      var hit = idx[nameKey(e.name)];
      if (hit) return driveList(hit).then(function (files) { return { files: files, how: "201 folder (found by name)" }; });
      var no = str(e.empNo).trim();
      if (!/^\d{3,6}$/.test(no)) return { files: [], how: "" };
      return driveSearch("title contains '" + no + "'", 1).then(function (files) {
        return { files: numberedFiles(files, no), how: "Drive files no. " + no };
      });
    }).catch(function () { return { files: [], how: "" }; });
  }
  function b64ToBytes(b64) {
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function fetchSource(src) {
    if (src.driveId) {
      return post(DRIVE_API, { tool: "download_file", args: { fileId: src.driveId } }).then(function (j) {
        var p = j.payload || {};
        return { bytes: b64ToBytes(p.base64Content || ""), mime: str(p.mimeType), title: str(p.title) || src.title };
      });
    }
    return fetch(src.url, { credentials: "same-origin" }).then(function (res) {
      if (!res.ok) throw new Error("The file did not open (" + res.status + ").");
      return res.arrayBuffer().then(function (buf) {
        return { bytes: new Uint8Array(buf), mime: str(res.headers.get("content-type")), title: src.title };
      });
    });
  }

  var libs = null;
  function loadScript(doc, src) {
    return new Promise(function (resolve, reject) {
      var s = doc.createElement("script");
      s.src = src;
      s.crossOrigin = "anonymous";
      s.onload = resolve;
      s.onerror = function () { reject(new Error("Could not load " + src.split("/").pop() + ". Check the internet and try again.")); };
      doc.head.appendChild(s);
    });
  }
  function loadLibs(host) {
    if (libs) return libs;
    libs = (host.pdfjsLib ? Promise.resolve() : loadScript(host.document, PDFJS + "pdf.min.js")).then(function () {
      host.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker.min.js";
      return import(/* webpackIgnore: true */ MEDIAPIPE + "/vision_bundle.mjs");
    }).then(function (vision) {
      return vision.FilesetResolver.forVisionTasks(MEDIAPIPE + "/wasm").then(function (fileset) {
        return vision.FaceDetector.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: FACE_MODEL, delegate: "CPU" },
          runningMode: "IMAGE",
          minDetectionConfidence: 0.5,
        });
      });
    }).then(function (detector) {
      return { pdf: host.pdfjsLib, detector: detector };
    });
    libs.catch(function () { libs = null; });
    return libs;
  }

  function canvasOf(doc, w, h) {
    var c = doc.createElement("canvas");
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  }
  /* A PDF's first two pages, or the picture, as canvases about 1600 px wide. */
  function pagesOf(host, L, file) {
    var doc = host.document;
    var isPdf = /pdf/i.test(file.mime) || (file.bytes[0] === 0x25 && file.bytes[1] === 0x50 && file.bytes[2] === 0x44 && file.bytes[3] === 0x46);
    if (isPdf) {
      return L.pdf.getDocument({ data: file.bytes, isEvalSupported: false }).promise.then(function (pdf) {
        var n = Math.min(pdf.numPages, 2);
        var jobs = [];
        for (var i = 1; i <= n; i++) {
          jobs.push(pdf.getPage(i).then(function (page) {
            var v1 = page.getViewport({ scale: 1 });
            var scale = Math.min(4, 1600 / Math.max(v1.width, 1));
            var vp = page.getViewport({ scale: scale });
            var c = canvasOf(doc, vp.width, vp.height);
            var g = c.getContext("2d");
            g.fillStyle = "#fff";
            g.fillRect(0, 0, c.width, c.height);
            return page.render({ canvasContext: g, viewport: vp }).promise.then(function () { return c; });
          }));
        }
        return Promise.all(jobs);
      });
    }
    var blob = new host.Blob([file.bytes], { type: file.mime || "image/jpeg" });
    return host.createImageBitmap(blob, { imageOrientation: "from-image" }).then(function (bmp) {
      var k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
      var c = canvasOf(doc, bmp.width * k, bmp.height * k);
      c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
      return [c];
    });
  }
  function detectFaces(host, L, page) {
    var doc = host.document;
    var found = [];
    var tile = canvasOf(doc, 512, 512);
    var g = tile.getContext("2d");
    tilesFor(page.width, page.height).forEach(function (t) {
      var k = Math.min(1, 512 / Math.max(t.w, t.h));
      tile.width = Math.max(1, Math.round(t.w * k));
      tile.height = Math.max(1, Math.round(t.h * k));
      g.drawImage(page, t.x, t.y, t.w, t.h, 0, 0, tile.width, tile.height);
      var res = L.detector.detect(tile);
      ((res && res.detections) || []).forEach(function (d) {
        var b = d.boundingBox || {};
        var score = d.categories && d.categories[0] ? d.categories[0].score : 0;
        found.push({ x: t.x + b.originX / k, y: t.y + b.originY / k, w: b.width / k, h: b.height / k, score: score });
      });
    });
    return pickFace(found);
  }
  function cropFace(host, page, face) {
    var box = cropBox(face, page.width, page.height);
    var c = canvasOf(host.document, OUT_W, OUT_H);
    var g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, OUT_W, OUT_H);
    g.drawImage(page, box.x, box.y, box.w, box.h, 0, 0, OUT_W, OUT_H);
    return c.toDataURL("image/jpeg", 0.86);
  }

  function isSure(score) { return Number(score) >= SURE_SCORE; }

  /* What a finished search shows: the first sure face (ticked); else the
     surest unsure one, unticked and marked "not sure"; else none. */
  function settle(sure, unsure, tried, sourceCount) {
    if (sure) return Object.assign({}, sure, { status: "found", tried: tried, use: true, unsure: false });
    if (unsure) return Object.assign({}, unsure, { status: "found", tried: tried, use: false, unsure: true });
    return { status: sourceCount ? "none" : "nothing", tried: tried };
  }

  /* One person: try their files in order until a sure face turns up. An
     unsure one (a data sheet's form lines) is kept while the rest are tried. */
  function findFor(host, L, S, e) {
    var docFilesOf = docFilesFn(host);
    return personFiles(S, e).then(function (pf) {
      var sources = sourcesFor(e, pf.files, docFilesOf, pf.how);
      var tried = 0;
      var unsure = null;
      var next = function (i) {
        if (i >= sources.length || state(S).stop) return settle(null, unsure, tried, sources.length);
        var src = sources[i];
        tried++;
        return fetchSource(src).then(function (file) {
          return pagesOf(host, L, file).then(function (pages) {
            for (var p = 0; p < pages.length; p++) {
              var face = detectFaces(host, L, pages[p]);
              if (!face) continue;
              var hit = { preview: cropFace(host, pages[p], face), from: src.from, title: file.title || src.title, score: face.score };
              if (isSure(face.score)) return hit;
              if (!unsure || face.score > unsure.score) unsure = hit;
            }
            return null;
          });
        }).catch(function () { return null; }).then(function (hit) { return hit ? settle(hit, null, tried, sources.length) : next(i + 1); });
      };
      return next(0);
    });
  }

  function runFind(host, ids) {
    var S = bindStore(host);
    var st = state(S);
    if (st.running) return Promise.resolve(false);
    st.running = true;
    st.stop = false;
    st.folderIndex = null;
    st.done = 0;
    st.todo = ids.length;
    st.msg = "Loading the face finder…";
    rerender(host);
    return loadLibs(host).then(function (L) {
      st.msg = "";
      var chain = Promise.resolve();
      ids.forEach(function (id) {
        chain = chain.then(function () {
          if (st.stop) return;
          var e = S.employees && S.employees[id];
          if (!e) return;
          st.rows[id] = { status: "looking" };
          rerender(host);
          return findFor(host, L, S, e).then(function (r) {
            st.rows[id] = r;
          }, function (err) {
            st.rows[id] = { status: "error", error: err && err.message };
          }).then(function () { st.done++; rerender(host); });
        });
      });
      return chain;
    }).catch(function (err) {
      st.msg = err && err.message;
    }).then(function () {
      st.running = false;
      rerender(host);
      var found = Object.keys(st.rows).filter(function (k) { return st.rows[k].status === "found"; }).length;
      toast(host, st.stop ? "Stopped." : "Done: " + found + " face" + (found === 1 ? "" : "s") + " found. Check them, then Save the ticked ones.", "ok");
      return true;
    });
  }

  function dataUrlToBytes(u) {
    return b64ToBytes(str(u).split(",")[1] || "");
  }
  function uploadFace(host, e, dataUrl) {
    var bytes = dataUrlToBytes(dataUrl);
    var title = (str(e.empNo) || str(e.id)) + "-face.jpg";
    return post(FILES_API, { op: "upload_url", title: title, contentMimeType: "image/jpeg", size: bytes.length, parentId: "201-faces" })
      .then(function (signed) {
        if (!signed || !signed.uploadUrl || !signed.path) throw new Error("Storage did not return an upload link.");
        return fetch(signed.uploadUrl, { method: "PUT", credentials: "omit", headers: { "content-type": "image/jpeg", "x-upsert": "true" }, body: bytes })
          .then(function (res) {
            if (!res.ok) throw new Error("The picture was not stored (" + res.status + ").");
            return FILES_API + "?path=" + encodeURIComponent(signed.path).replace(/%2F/g, "/");
          });
      });
  }
  function setFace(host, S, id, url, from) {
    var e = S.employees && S.employees[id];
    if (!e) return false;
    if (url) {
      e.face = url;
      e.faceFrom = str(from).slice(0, 160);
      e.faceOn = typeof host.TODAY === "string" ? host.TODAY : new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
    } else {
      delete e.face;
      delete e.faceFrom;
      delete e.faceOn;
    }
    if (typeof host.queueEmpSave === "function") host.queueEmpSave(id);
    return true;
  }
  function saveTicked(host) {
    var S = bindStore(host);
    var st = state(S);
    if (st.saving) return Promise.resolve(false);
    var ids = Object.keys(st.rows).filter(function (k) { var r = st.rows[k]; return r.status === "found" && r.use && !r.saved; });
    if (!ids.length) { toast(host, "Nothing ticked to save.", "err"); return Promise.resolve(false); }
    st.saving = true;
    rerender(host);
    var ok = 0, bad = 0;
    var chain = Promise.resolve();
    ids.forEach(function (id) {
      chain = chain.then(function () {
        var r = st.rows[id];
        var e = S.employees[id];
        if (!e) return;
        return uploadFace(host, e, r.preview).then(function (url) {
          setFace(host, S, id, url, r.from + ": " + r.title);
          r.saved = true;
          ok++;
        }, function (err) { r.error = err.message; bad++; }).then(function () { rerender(host); });
      });
    });
    return chain.then(function () {
      return typeof host.flushEmpSaves === "function" ? host.flushEmpSaves() : true;
    }).then(function () {
      st.saving = false;
      rerender(host);
      toast(host, ok + " face" + (ok === 1 ? "" : "s") + " saved on the 201 files" + (bad ? "; " + bad + " did not save — try again" : "") + ".", bad ? "err" : "ok");
      return true;
    });
  }
  /* HR uploads or takes a picture for one person: the face is found the same way. */
  function fromUpload(host, id, file) {
    var S = bindStore(host);
    var st = state(S);
    st.rows[id] = { status: "looking" };
    rerender(host);
    return loadLibs(host).then(function (L) {
      return file.arrayBuffer().then(function (buf) {
        return pagesOf(host, L, { bytes: new Uint8Array(buf), mime: file.type || "", title: file.name });
      }).then(function (pages) {
        for (var p = 0; p < pages.length; p++) {
          var face = detectFaces(host, L, pages[p]);
          if (face) return { status: "found", preview: cropFace(host, pages[p], face), from: "uploaded by HR", title: file.name, score: face.score, use: true };
        }
        return { status: "none", tried: 1, uploaded: true };
      });
    }).then(function (r) { st.rows[id] = r; }, function (err) { st.rows[id] = { status: "error", error: err.message }; })
      .then(function () { rerender(host); });
  }

  /* ---- the screen ---- */
  function rowHtml(host, S, st, e) {
    var id = e.id;
    var r = st.rows[id] || null;
    var now = faceOf(e);
    var cell;
    if (r && r.status === "looking") cell = '<span class="lbl">looking…</span>';
    else if (r && r.status === "found") {
      cell = '<label style="display:flex;gap:10px;align-items:center"><img src="' + esc(r.preview) + '" alt="" style="width:60px;height:80px;object-fit:cover;border-radius:6px;border:1px solid var(--line,#ddd)">'
        + (r.saved ? '<span class="pill ok">saved</span>' : '<span><input type="checkbox" data-face-use="' + esc(id) + '"' + (r.use ? " checked" : "") + '> use this'
          + (r.unsure ? ' <span class="pill warn" title="The finder was not sure this is a face. Tick it only if it is this person.">not sure — check</span>' : "") + "</span>")
        + '<span class="lbl" style="max-width:260px">from ' + esc(r.from) + ": " + esc(r.title) + "</span></label>"
        + (r.error ? '<div style="color:var(--crit,#a33)">' + esc(r.error) + "</div>" : "");
    } else if (r && r.status === "none") cell = '<span class="lbl">no face found in ' + (r.tried || 0) + " file" + (r.tried === 1 ? "" : "s") + "</span>";
    else if (r && r.status === "nothing") cell = '<span class="lbl">no 201 picture or ID on file</span>';
    else if (r && r.status === "error") cell = '<span style="color:var(--crit,#a33)">' + esc(r.error || "did not work") + "</span>";
    else cell = "";
    var upload = '<label class="btn sm" style="cursor:pointer">Upload / take photo<input type="file" accept="image/*,application/pdf" data-face-upload="' + esc(id) + '" hidden></label>';
    return "<tr><td>" + (now ? '<img src="' + esc(now) + '" alt="" loading="lazy" style="width:45px;height:60px;object-fit:cover;border-radius:5px;border:1px solid var(--line,#ddd)">' : '<span class="lbl">—</span>') + "</td>"
      + '<td class="nm"><b>' + esc(nameOf(host, e)) + "</b>" + (e.empNo ? ' <span class="lbl">No. ' + esc(e.empNo) + "</span>" : "") + (e.faceFrom ? '<br><span class="lbl">' + esc(e.faceFrom) + "</span>" : "") + "</td>"
      + "<td>" + cell + "</td>"
      + '<td style="white-space:nowrap">' + upload + (now ? ' <button class="btn sm" data-face-remove="' + esc(id) + '">Remove</button>' : "") + "</td></tr>";
  }
  function viewHtml(host, S) {
    var st = state(S);
    var people = peopleOf(host, S);
    var c = counts(people, docFilesFn(host));
    var missing = people.filter(function (e) { return !faceOf(e); });
    var shown = st.show === "all" ? people : people.filter(function (e) { return !faceOf(e) || st.rows[e.id]; });
    var ticked = Object.keys(st.rows).filter(function (k) { var r = st.rows[k]; return r.status === "found" && r.use && !r.saved; }).length;
    var h = '<div class="card" style="margin-bottom:14px"><div class="card-h"><h3>201 Photos</h3><span class="sub">a face on every 201 file</span></div><div class="card-b">'
      + '<div class="note" style="margin-bottom:10px"><b>Find faces</b> opens each person\'s own 201 files — the Photo 1x1 / 2x2 slot first, then picture files in their 201 folder, then their IDs and data sheet — and finds the face in this browser. '
      + "Check each face against the name and untick a wrong one; <b>nothing is saved until you press Save</b>. The saved face shows on the 201 register instead of the initials. "
      + "It does not mark the 2x2 photo requirement as filed. For anyone with nothing on file, upload or take a photo.</div>"
      + '<div class="row" style="gap:16px;flex-wrap:wrap;margin-bottom:10px"><span><b>' + c.face + "</b> with a face</span><span><b>" + c.scan + "</b> with a 201 picture or folder to search</span><span><b>" + c.none + "</b> with nothing on file</span></div>"
      + '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">'
      + (st.running
        ? '<button class="btn sm" data-face-stop>Stop</button> <span>' + esc(st.msg || ("Looking… " + st.done + " of " + st.todo)) + "</span>"
        : '<button class="btn sm pri" data-face-find' + (missing.length ? "" : " disabled") + ">Find faces for " + missing.length + " " + (missing.length === 1 ? "person" : "people") + "</button>")
      + ' <button class="btn sm' + (ticked ? " pri" : "") + '" data-face-save' + (ticked && !st.saving && !st.running ? "" : " disabled") + ">" + (st.saving ? "Saving…" : "Save " + ticked + " ticked") + "</button>"
      + ' <select data-face-show><option value="missing"' + (st.show !== "all" ? " selected" : "") + '>Without a face</option><option value="all"' + (st.show === "all" ? " selected" : "") + ">Everyone</option></select>"
      + (st.msg && !st.running ? '<span style="color:var(--crit,#a33)">' + esc(st.msg) + "</span>" : "")
      + "</div></div></div>";
    h += '<div class="card"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Face now</th><th>Name</th><th>Found</th><th></th></tr></thead><tbody>'
      + (shown.length ? shown.map(function (e) { return rowHtml(host, S, st, e); }).join("") : '<tr><td colspan="4">Everyone has a face on their 201 file.</td></tr>')
      + "</tbody></table></div></div>";
    return h;
  }

  function ensureNav(host) {
    var doc = host.document;
    var nav = doc && doc.getElementById("nav");
    if (!nav) return;
    var S = bindStore(host);
    var btn = nav.querySelector('[data-nav="' + VIEW + '"]');
    if (!btn) {
      btn = doc.createElement("button");
      btn.type = "button";
      btn.setAttribute("data-nav", VIEW);
      var after = nav.querySelector('[data-nav="gaps"]') || nav.querySelector('[data-nav="employees"]');
      if (after && after.parentNode) after.parentNode.insertBefore(btn, after.nextSibling);
      else nav.appendChild(btn);
    }
    btn.className = "nav-i" + (S.ui && S.ui.view === VIEW ? " on" : "");
    btn.innerHTML = '<svg><use href="#i-folder"/></svg><span>201 Photos</span>';
  }
  function bindClicks(host) {
    if (host.__hr201FacesClicks) return;
    host.__hr201FacesClicks = true;
    var doc = host.document;
    doc.addEventListener("click", function (ev) {
      var t = ev.target && ev.target.closest ? ev.target.closest("[data-face-find],[data-face-stop],[data-face-save],[data-face-remove]") : null;
      if (!t || t.disabled) return;
      var S = bindStore(host);
      var st = state(S);
      if (t.hasAttribute("data-face-find")) {
        var ids = peopleOf(host, S).filter(function (e) { return !faceOf(e) && !(st.rows[e.id] && st.rows[e.id].status === "found"); }).map(function (e) { return e.id; });
        runFind(host, ids);
      } else if (t.hasAttribute("data-face-stop")) {
        st.stop = true;
      } else if (t.hasAttribute("data-face-save")) {
        saveTicked(host);
      } else if (t.hasAttribute("data-face-remove")) {
        var id = t.getAttribute("data-face-remove");
        setFace(host, S, id, "", "");
        if (st.rows[id]) delete st.rows[id];
        if (typeof host.flushEmpSaves === "function") host.flushEmpSaves();
        rerender(host);
      }
    });
    doc.addEventListener("change", function (ev) {
      var t = ev.target;
      if (!t || !t.hasAttribute) return;
      var S = bindStore(host);
      var st = state(S);
      if (t.hasAttribute("data-face-use")) {
        var r = st.rows[t.getAttribute("data-face-use")];
        if (r) r.use = !!t.checked;
        rerender(host);
      } else if (t.hasAttribute("data-face-show")) {
        st.show = t.value;
        rerender(host);
      } else if (t.hasAttribute("data-face-upload")) {
        var f = t.files && t.files[0];
        if (f) fromUpload(host, t.getAttribute("data-face-upload"), f);
        t.value = "";
      }
    });
  }

  function attach(host) {
    host = host || (typeof window !== "undefined" ? window : null);
    if (!host || host.__hr201FacesAttached) return apiObj;
    if (typeof host.renderNav === "function" && !host.renderNav._hr201Faces) {
      var origNav = host.renderNav;
      host.renderNav = function () {
        var out = origNav.apply(this, arguments);
        try { ensureNav(host); } catch (e) { /* nav still drawn */ }
        return out;
      };
      host.renderNav._hr201Faces = true;
    }
    if (typeof host.go === "function" && !host.go._hr201Faces) {
      var origGo = host.go;
      host.go = function (view) {
        if (view === VIEW) {
          var S = bindStore(host);
          S.ui = S.ui || {};
          S.ui.view = VIEW;
          state(S);
          if (typeof host.scrollTo === "function") host.scrollTo(0, 0);
          if (typeof host.render === "function") host.render();
          return;
        }
        return origGo.apply(this, arguments);
      };
      host.go._hr201Faces = true;
    }
    if (typeof host.render === "function" && !host.render._hr201Faces) {
      var origRender = host.render;
      host.render = function () {
        var S = bindStore(host);
        if (S.ui && S.ui.view === VIEW) {
          if (typeof host.renderNav === "function") host.renderNav();
          if (typeof host.setCrumb === "function") host.setCrumb("201 Photos", "Records");
          var view = host.document.getElementById("view");
          if (view) {
            try { view.innerHTML = viewHtml(host, S); }
            catch (err) { view.innerHTML = '<div class="card"><div class="card-b">The 201 photos screen did not draw: ' + esc(err && err.message) + "</div></div>"; }
          }
          return;
        }
        return origRender.apply(this, arguments);
      };
      host.render._hr201Faces = true;
    }
    bindClicks(host);
    try { ensureNav(host); } catch (e) { /* drawn on the next renderNav */ }
    host.__hr201FacesAttached = true;
    apiObj.attached = true;
    return apiObj;
  }

  var apiObj = {
    attached: false,
    attach: attach,
    FILES_URL_RE: FILES_URL_RE,
    cropBox: cropBox,
    counts: counts,
    driveIdOf: driveIdOf,
    faceOf: faceOf,
    folderIdOf: folderIdOf,
    folderIndex: folderIndex,
    isSure: isSure,
    SURE_SCORE: SURE_SCORE,
    nameKey: nameKey,
    numberedFiles: numberedFiles,
    pickFace: pickFace,
    setFace: setFace,
    settle: settle,
    sourcesFor: sourcesFor,
    tilesFor: tilesFor,
    viewHtml: viewHtml,
  };
  return apiObj;
});
