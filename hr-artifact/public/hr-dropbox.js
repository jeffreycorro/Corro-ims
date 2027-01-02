/**
 * HR Drop box (2027-01-02). Jeffrey: "where can HR attach and drop in drop box",
 * "make them choose what is the uploaded document also", "all dropdown and spoon
 * feeding".
 *
 * Drop many files, pick whose each one is and what it is from two lists, press
 * File. A 201 paper goes to that row of the person's checklist by the portal's
 * own attachChecklistFiles; an applicant's paper goes to the applicant's
 * documents and follows them to the 201 when they are hired (carry).
 * A file is sent only when it is filed, so nothing waits half-filed on the
 * server. The name of the file fills in the lists; a person checks them.
 */
/* global S, DOCS, DOCG, TODAY, put, guessDoc, activeEmps, attachChecklistFiles, compliance, docFiles, docAddLink, checklistSlot */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof window !== "undefined" && window && window.document) {
    window.hrDropbox = api;
    var go = function () { try { api.attach(window); } catch (e) { /* the portal keeps working without it */ } };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go); else go();
  }
})(this, function () {
  "use strict";
  var VIEW = "dropbox", MAX = 25 * 1024 * 1024, OK = /\.(pdf|jpe?g|png|webp|heic|docx?|xlsx?)$/i;
  var rows = [], n = 0, all = "", busy = false, filed = {};

  function str(v) { return v == null ? "" : String(v); }
  function esc(s) { return str(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function fold(s) { return str(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }

  /* Whose file the name says it is: the employee number first, as HR names its
     scans ("1394 - RESUME.pdf"), or both the surname and a first name. Two
     people who fit is no answer. people: [{id, no, name}] */
  function guessPerson(file, people) {
    var t = " " + fold(file.replace(/\.[a-z0-9]{1,5}$/i, "")) + " ";
    var has = function (w) { return t.indexOf(" " + w + " ") >= 0; };
    var byNo = people.filter(function (p) { return p.no && str(p.no).length >= 3 && new RegExp("^ 0*" + str(p.no).replace(/\W/g, "") + " ").test(t); });
    if (byNo.length === 1) return byNo[0].id;
    var byName = people.filter(function (p) {
      var x = str(p.name).split(","), last = fold(x[0]), first = fold(x[1] || "").split(" ").filter(function (w) { return w.length > 2 && !/^(jr|sr|iii)$/.test(w); });
      return last.length > 2 && has(last) && first.some(has);
    });
    return byName.length === 1 ? byName[0].id : "";
  }

  /* The applicant's papers, as links for the rows of the new 201. */
  function papersOf(a) {
    var out = [], rec = function (id) { return "/.netlify/functions/hire?record=" + encodeURIComponent(id); };
    var add = function (row, url, title, on) { if (url && !out.some(function (x) { return x.row === row && x.url === url; })) out.push({ row: row, url: url, title: title, on: str(on).slice(0, 10) }); };
    add("resume", a.resumeLink, "Resume", a.appliedOn);
    if ((a.application || {}).linkId) add("resume", rec(a.application.linkId), "Bio-data, signed", a.application.on);
    add("photo", a.photoLink, "Photo", (a.application || {}).on);
    (a.exams || []).forEach(function (x) { if (x && x.linkId) add("iqtest", rec(x.linkId), "Exam: " + str(x.title), x.on); });
    (a.written || []).concat(a.interviews || []).forEach(function (x) { if (x && x.linkId) add("initint", rec(x.linkId), str(x.type || x.title || "Interview"), x.date || x.on); });
    Object.keys(a.docs || {}).forEach(function (k) {
      var v = a.docs[k] || {};
      (Array.isArray(v.links) ? v.links : []).concat(v.link ? [v.link] : []).forEach(function (x) { var u = typeof x === "string" ? x : (x || {}).url; add(k, u, str((x || {}).title) || "Document", (x || {}).on || v.filed); });
    });
    return out;
  }
  /* Called when HR makes the 201 from an applicant (index.html). */
  function carry(a, e) {
    papersOf(a).forEach(function (x) {
      var v = (e.docs || {})[x.row];
      if (!v) return;
      docAddLink(v, x.url, x.title, x.on || TODAY);
      v.s = "on"; v.filed = v.filed || x.on || TODAY;
    });
    return e;
  }

  /* ---- the page ---- */
  function staff() { return activeEmps().slice().sort(function (x, y) { return str(x.name) < str(y.name) ? -1 : 1; }); }
  function groups() {
    var cut = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10), now = staff();
    var fresh = now.filter(function (e) { return str(e.dateHired) >= cut; }).sort(function (x, y) { return str(x.dateHired) < str(y.dateHired) ? 1 : -1; });
    var emp = function (e) { return { id: "e:" + e.id, no: e.empNo, name: e.name, say: str(e.name) + (e.empNo ? " · " + e.empNo : "") }; };
    var apps = Object.keys(S.applicants || {}).map(function (k) { return S.applicants[k]; }).filter(function (a) { return a && a.name && !a.hiredEmpId && !/^(Hired|Rejected|Archived|Withdrawn)$/i.test(str(a.stage)); }).sort(function (x, y) { return str(x.name) < str(y.name) ? -1 : 1; });
    var gone = Object.keys(S.employees).map(function (k) { return S.employees[k]; }).filter(function (e) { return e && e.name && now.indexOf(e) < 0; }).sort(function (x, y) { return str(x.name) < str(y.name) ? -1 : 1; });
    return [{ n: "New hires, last 60 days", l: fresh.map(emp) }, { n: "Staff", l: now.filter(function (e) { return fresh.indexOf(e) < 0; }).map(emp) },
      { n: "Applicants", l: apps.map(function (a) { return { id: "a:" + a.id, name: a.name, say: str(a.name) + (a.position ? " · " + a.position : "") }; }) }, { n: "Separated", l: gone.map(emp) }].filter(function (g) { return g.l.length; });
  }
  function whoOptions(gs, on, none) {
    return '<option value="">' + none + "</option>" + gs.map(function (g) { return '<optgroup label="' + esc(g.n) + '">' + g.l.map(function (p) { return '<option value="' + esc(p.id) + '"' + (p.id === on ? " selected" : "") + ">" + esc(p.say) + "</option>"; }).join("") + "</optgroup>"; }).join("");
  }
  function docOptions(on) {
    return '<option value="">What is it?</option>' + DOCG.map(function (g) { return '<optgroup label="' + esc(g) + '">' + DOCS.filter(function (d) { return d.g === g; }).map(function (d) { return '<option value="' + d.k + '"' + (d.k === on ? " selected" : "") + ">" + str(d.n) + "</option>"; }).join("") + "</optgroup>"; }).join("");
  }
  function person(id) { return id.charAt(0) === "e" ? S.employees[id.slice(2)] : S.applicants[id.slice(2)]; }
  function docName(k) { return (DOCS.filter(function (d) { return d.k === k; })[0] || { n: k }).n; }
  function have(r) { var p = r.who && r.doc && person(r.who), v = p && (p.docs || {})[r.doc]; return v ? docFiles(v).length : 0; }
  function ready(r) { return r.who && r.doc && r.s !== "done" && r.s !== "busy"; }
  function open() { return rows.filter(function (r) { return r.s !== "done"; }); }

  function add(files) {
    var people = [].concat.apply([], groups().map(function (g) { return g.l; }));
    Array.prototype.forEach.call(files, function (f) {
      var why = f.size > MAX ? "Over 25 MB. Scan it smaller." : !f.size ? "This file is empty." : !OK.test(f.name) ? "Only PDF, pictures, Word and Excel files." : "";
      if (rows.some(function (r) { return r.f.name === f.name && r.f.size === f.size && r.f.lastModified === f.lastModified; })) return;
      rows.push({ id: "d" + (++n), f: f, url: URL.createObjectURL(f), who: all || (why ? "" : guessPerson(f.name, people)), doc: why ? "" : guessDoc(f.name) || "", bad: why, s: "", e: "" });
    });
    draw();
  }
  function rowHtml(r, gs) {
    if (r.bad) return '<div class="chk exp"><span class="n"><b>' + esc(r.f.name) + "</b><span>" + esc(r.bad) + '</span></span><button type="button" class="btn sm" data-db="drop" data-id="' + r.id + '">Remove</button></div>';
    if (r.s === "done") return '<div class="chk"><span class="n"><b>✓ ' + str(docName(r.doc)) + "</b><span>" + esc((person(r.who) || {}).name) + " · " + esc(r.f.name) + "</span></span></div>";
    var k = have(r), lock = r.s === "busy" ? " disabled" : "";
    return '<div class="chk' + (ready(r) ? "" : " miss") + '" style="flex-wrap:wrap;gap:8px"><span class="n" style="flex:1 1 200px;min-width:0"><b style="overflow-wrap:anywhere">' + esc(r.f.name) + '</b><span><a href="' + r.url + '" target="_blank" rel="noopener">Look at it</a>'
      + (r.s === "busy" ? " · Filing…" : r.e ? " · " + esc(r.e) : !r.who ? " · Pick whose it is" : !r.doc ? " · Pick what it is" : k ? " · " + k + " already on file. This is added beside it." : "") + "</span></span>"
      + '<select data-db-who="' + r.id + '" aria-label="Whose is ' + esc(r.f.name) + '" style="flex:1 1 200px"' + lock + ">" + whoOptions(gs, r.who, "Whose is it?") + "</select>"
      + '<select data-db-doc="' + r.id + '" aria-label="What is ' + esc(r.f.name) + '" style="flex:1 1 200px"' + lock + ">" + docOptions(r.doc) + "</select>"
      + '<button type="button" class="btn sm" data-db="drop" data-id="' + r.id + '"' + lock + ">Remove</button></div>";
  }
  function viewHtml() {
    var gs = groups(), go = rows.filter(ready).length, wait = open().filter(function (r) { return !r.bad && !ready(r) && r.s !== "busy"; }).length, sec = function (t) { return '<div class="sect-h"><h2>' + t + '</h2><span class="rule"></span></div>'; };
    return sec("1. Drop the files") + '<label id="db-zone" data-db-zone style="display:block;border:2px dashed var(--line2,#9aa6b6);border-radius:10px;padding:26px 16px;text-align:center;cursor:pointer"><b>Drop scans and photos here, or press to choose them</b><div class="hint">Many at once, for one person or for many. PDF, pictures, Word or Excel, up to 25 MB each.</div><input type="file" id="db-files" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.doc,.docx,.xls,.xlsx,image/*,application/pdf" style="position:absolute;width:1px;height:1px;opacity:0"></label>'
      + '<div class="f" style="max-width:420px;margin-top:12px"><label for="db-all">Are they all of one person? Pick the name once.</label><select id="db-all">' + whoOptions(gs, all, "No, they are of different people") + "</select></div>"
      + (rows.length ? sec("2. Check whose it is and what it is") + '<p class="hint">The lists are filled in from the file name. Look at the paper before you file it.</p><div class="stack" style="gap:8px">' + open().map(function (r) { return rowHtml(r, gs); }).join("") + "</div>"
        + sec("3. File them") + '<div class="row"><button type="button" class="btn pri" data-db="file"' + (go && !busy ? "" : " disabled") + ">" + (busy ? "Filing…" : "File " + go + (go === 1 ? " paper" : " papers")) + "</button>" + (wait ? '<span class="hint">' + wait + (wait === 1 ? " file still needs" : " files still need") + " a name or a document.</span>" : "") + "</div>" : "")
      + resultHtml();
  }
  function resultHtml() {
    var ids = Object.keys(filed);
    return ids.length ? '<div class="sect-h"><h2>Filed</h2><span class="rule"></span></div><div class="stack" style="gap:8px" role="status">' + ids.map(function (id) {
      var p = person(id) || {}, emp = id.charAt(0) === "e", miss = emp ? compliance(p).missing : [];
      return '<div class="note"><b>' + esc(p.name) + ": " + filed[id].length + (filed[id].length === 1 ? " paper" : " papers") + " filed.</b> " + filed[id].map(docName).join(", ") + "."
        + (emp ? "<div>" + (miss.length ? "<b>Still missing (" + miss.length + "):</b> " + miss.map(function (d) { return d.n; }).join(", ") + "." : "<b>The 201 is complete.</b>") + '</div><button type="button" class="btn sm" style="margin-top:6px" data-db="see" data-id="' + esc(id) + '">Open the 201</button>' : "<div>They follow the applicant to the 201 when hired.</div>") + "</div>";
    }).join("") + "</div>" : "";
  }
  function draw() {
    var v = document.getElementById("view");
    if (typeof S === "undefined" || S.ui.view !== VIEW || !v) return;
    var on = document.activeElement, key = on && (on.dataset.dbWho ? "[data-db-who='" + on.dataset.dbWho + "']" : on.dataset.dbDoc ? "[data-db-doc='" + on.dataset.dbDoc + "']" : on.id === "db-all" ? "#db-all" : "");
    v.innerHTML = viewHtml();
    if (key && v.querySelector(key)) v.querySelector(key).focus();
  }

  function toApplicant(id, doc, file) {
    return window.hrHire.store(file, "hire-" + id).then(function (path) {
      var a = S.applicants[id];
      if (!a) throw new Error("That applicant is no longer on file.");
      var c = checklistSlot(Object.assign({}, a, { docs: a.docs || {} }), doc), v = c.docs[doc];
      docAddLink(v, "/.netlify/functions/files?path=" + encodeURIComponent(path), docName(doc) + ": " + file.name, TODAY);
      v.s = "on"; v.filed = v.filed || TODAY;
      if (doc === "resume" && !c.resumeLink) c.resumeLink = v.link;
      return put("applicants", id, c);
    });
  }
  function fileAll() {
    var list = rows.filter(ready);
    if (busy || !list.length) return;
    busy = true;
    /* one at a time: two papers of one person change the same record */
    return list.reduce(function (p, r) {
      return p.then(function () {
        r.s = "busy"; r.e = ""; draw();
        var id = r.who.slice(2);
        return Promise.resolve(r.who.charAt(0) === "e" ? attachChecklistFiles(id, r.doc, [r.f]) : toApplicant(id, r.doc, r.f)).then(function (ok) {
          if (ok === false || (ok && ok.ok === false)) throw new Error("It was not saved. Press File again.");
          r.s = "done"; (filed[r.who] = filed[r.who] || []).push(r.doc); URL.revokeObjectURL(r.url);
        }).catch(function (err) { r.s = ""; r.e = "Not filed: " + str((err && err.message) || "try again") + "."; });
      });
    }, Promise.resolve()).then(function () { busy = false; draw(); });
  }

  function ensureNav() {
    var nav = document.getElementById("nav");
    if (!nav || typeof S === "undefined") return;
    var b = nav.querySelector('[data-nav="' + VIEW + '"]');
    if (!b) {
      b = document.createElement("button"); b.type = "button"; b.setAttribute("data-nav", VIEW);
      var after = nav.querySelector('[data-nav="employees"]');
      if (!after) return;
      after.parentNode.insertBefore(b, after.nextSibling);
      b.onclick = function () { window.go(VIEW); };
    }
    b.className = "nav-i" + (S.ui.view === VIEW ? " on" : "");
    b.innerHTML = '<svg><use href="#i-folder"/></svg><span>Drop box</span>';
  }
  function attach(host) {
    if (host.__hrDropbox) return;
    host.__hrDropbox = true;
    var nav = host.renderNav, old = host.render;
    if (typeof nav === "function") host.renderNav = function () { var out = nav.apply(this, arguments); ensureNav(); return out; };
    if (typeof old === "function") host.render = function () {
      if (typeof S !== "undefined" && S.ready && S.ui.view === VIEW) {
        host.renderNav();
        if (typeof host.setCrumb === "function") host.setCrumb("Drop box", "Drop the papers, pick whose and what, and file them on the 201");
        /* another computer saving must not redraw the list under an open dropdown */
        var at = document.activeElement;
        if (!(at && at.closest && at.closest("#view select") && document.getElementById("db-zone"))) draw();
        return;
      }
      return old.apply(this, arguments);
    };
    document.addEventListener("click", function (ev) {
      var t = ev.target.closest && ev.target.closest("[data-db]");
      if (!t) return;
      ev.preventDefault();
      if (t.dataset.db === "file") fileAll();
      else if (t.dataset.db === "see") host.go("employees", t.dataset.id.slice(2), "docs");
      else { rows = rows.filter(function (r) { return r.id !== t.dataset.id; }); draw(); }
    });
    document.addEventListener("change", function (ev) {
      var t = ev.target, d = t.dataset || {}, r = rows.filter(function (x) { return x.id === (d.dbWho || d.dbDoc); })[0];
      if (t.id === "db-files") { add(Array.from(t.files)); return; }
      if (t.id === "db-all") { all = t.value; if (all) rows.forEach(function (x) { if (!x.bad && x.s !== "done") x.who = all; }); draw(); return; }
      if (!r) return;
      if (d.dbWho) r.who = t.value; else r.doc = t.value;
      r.e = ""; draw();
    });
    ["dragover", "drop"].forEach(function (k) {
      document.addEventListener(k, function (ev) {
        if (typeof S === "undefined" || !S.ui || S.ui.view !== VIEW || !ev.dataTransfer || Array.from(ev.dataTransfer.types || []).indexOf("Files") < 0) return;
        ev.preventDefault(); /* a file dropped beside the box must not replace the portal */
        if (k === "drop") add(Array.from(ev.dataTransfer.files));
      });
    });
    window.addEventListener("beforeunload", function (ev) { if (open().some(function (r) { return !r.bad; })) ev.preventDefault(); });
  }
  return { VIEW: VIEW, attach: attach, carry: carry, guessPerson: guessPerson, papersOf: papersOf };
});
