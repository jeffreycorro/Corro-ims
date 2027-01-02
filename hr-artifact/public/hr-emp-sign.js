/**
 * The employee signs a leave or cash advance form on HR's screen or the office
 * iPad (2027-01-02).
 *
 * Jeffrey, 2 Jan 2027: "So no more paper", "All signatures and paperwork of hr
 * should be made in portal to lessen. Paperworks and uploading". Staff with a
 * PIN file and sign on their phone (hr-asks.js); this is for everybody else.
 *
 * The signed company form is filed like an uploaded scan, so the record goes on
 * to Jeffrey through the approval the portal already has. Nothing here approves.
 *
 * Loaded by claude-shim.js before hr-asks.js, which files its forms with
 * fileSigned() too.
 */
/* global S, put, openModal, closeModal, docAddLink, pfWrap, flipName */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof window !== "undefined" && window) window.hrEmpSign = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var KINDS = {
    leaves: { label: "Leave Request Form", row: "leaveform", print: "printLeave" },
    advances: { label: "Cash Advance Request Form", row: "ca", print: "printCA" },
  };
  function str(v) { return v == null ? "" : String(v); }
  function esc(s) { return str(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function manila(now) { return new Date((now || new Date()).getTime() + 8 * 3600000).toISOString().slice(0, 19); }

  function nameOf(e) { return typeof flipName === "function" ? flipName(e.name) : e.name; }

  /* The same row an uploaded scan fills on the 201. */
  async function onChecklist(empId, row, up) {
    var c = Object.assign({}, S.employees[empId]);
    c.docs = Object.assign({}, c.docs);
    var v = Object.assign({ s: "miss", link: "", links: [], filed: "", expiry: "" }, c.docs[row]);
    v.links = (v.links || []).slice();
    docAddLink(v, up.url, up.title || "");
    if (v.s !== "exp") v.s = "on";
    if (!v.filed) v.filed = manila().slice(0, 10);
    c.docs[row] = v;
    await put("employees", empId, c);
  }

  /* Makes the company form with the person's signature on its line, stores it in
     the 201 folder and puts it on the record. Returns the saved record. */
  async function fileSigned(coll, rec, signature, o) {
    var k = KINDS[coll], e = S.employees[rec.empId], again = o.again;
    var body = window[k.print](rec, { asBody: true, sig: signature });
    if (body && typeof body.then === "function") body = await body;
    var blob = body && await window.savePDF(rec.no, body, "blob");
    if (!blob || !blob.size) throw new Error("The signed form could not be made. " + again);
    var up = await window.uploadSigned(e, rec.no, k.label, new File([blob], rec.no + ".pdf", { type: "application/pdf" })).catch(function (err) { throw new Error(window.driveMessage(err) || "The signed form could not be stored. " + again); });
    var next = Object.assign({}, S[coll][rec.id] || rec, { signedLink: up.url, signedTitle: up.title || "", signedOn: o.on }, o.more);
    if (blob.signBox && blob.signBox.ink && blob.signBox.date) next.signBox = Object.assign({ link: up.url }, blob.signBox);
    var saved = await put(coll, next.id, next);
    if (saved === false || (saved && saved.ok === false)) throw new Error("The record did not save. " + again);
    await onChecklist(e.id, k.row, up);
    return S[coll][rec.id] || next;
  }

  /* What stops the signing, or "". */
  function problem(coll, rec, store) {
    if (!KINDS[coll] || !rec) return "Save the form first.";
    if (!rec.no) return "Save the form first, so it has its number.";
    if (rec.signedLink || rec.pdfIncludesSignature) return "This form is already signed.";
    if (!/^(Filed|Requested|For signature)$/.test(str(rec.status))) return "This form is " + str(rec.status || "not open").toLowerCase() + ", so it cannot be signed now.";
    if (!store.employees[rec.empId]) return "Choose the employee from the 201 files first.";
    if (coll === "leaves" && !rec.type) return "Choose the type of leave first.";
    return "";
  }

  /* Finger, Apple Pencil or mouse. */
  function makePad(canvas, changed) {
    var ctx = canvas.getContext("2d"), dpr = Math.max(1, window.devicePixelRatio || 1);
    var strokes = [], on = false, length = 0;
    function draw() {
      var r = canvas.getBoundingClientRect();
      canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineCap = ctx.lineJoin = "round"; ctx.strokeStyle = "#13245f"; ctx.lineWidth = 2.5;
      strokes.forEach(line);
    }
    function line(s) { ctx.beginPath(); ctx.moveTo(s[0].x, s[0].y); s.slice(1).forEach(function (p) { ctx.lineTo(p.x, p.y); }); if (s.length === 1) ctx.lineTo(s[0].x + 0.1, s[0].y); ctx.stroke(); }
    function at(ev) { var r = canvas.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; }
    canvas.addEventListener("pointerdown", function (ev) { ev.preventDefault(); try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* older browser */ } on = true; strokes.push([at(ev)]); });
    canvas.addEventListener("pointermove", function (ev) {
      if (!on) return;
      ev.preventDefault();
      var s = strokes[strokes.length - 1];
      (ev.getCoalescedEvents && ev.getCoalescedEvents().length ? ev.getCoalescedEvents() : [ev]).forEach(function (e) { var p = at(e), q = s[s.length - 1]; length += Math.hypot(p.x - q.x, p.y - q.y); s.push(p); });
      line(s.slice(-12));
    });
    ["pointerup", "pointercancel"].forEach(function (n) { canvas.addEventListener(n, function () { on = false; changed(); }); });
    draw();
    return {
      empty: function () { return length < 40; },
      clear: function () { strokes = []; length = 0; draw(); changed(); },
      png: function () {
        var all = [].concat.apply([], strokes), xs = all.map(function (p) { return p.x; }), ys = all.map(function (p) { return p.y; }), r = canvas.getBoundingClientRect();
        var x0 = Math.max(0, Math.min.apply(null, xs) - 8), y0 = Math.max(0, Math.min.apply(null, ys) - 8);
        var w = Math.min(r.width, Math.max.apply(null, xs) + 8) - x0, h = Math.min(r.height, Math.max.apply(null, ys) + 8) - y0, k = Math.min(2, 600 / w);
        var out = document.createElement("canvas");
        out.width = Math.max(1, Math.round(w * k)); out.height = Math.max(1, Math.round(h * k));
        out.getContext("2d").drawImage(canvas, x0 * dpr, y0 * dpr, w * dpr, h * dpr, 0, 0, out.width, out.height);
        return out.toDataURL("image/png");
      },
    };
  }

  function plain(html) { var d = document.createElement("div"); d.innerHTML = html; return d.textContent; }
  function padCall(body) {
    return fetch("/.netlify/functions/pad-sign", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin", cache: "no-store" }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || "The screen could not be reached."); return j; });
    });
  }
  /* Puts the paper where a tablet can open it (pad-sign.js), shows Send to
     screen in `box`, and hands over the signature when it comes. */
  function onScreen(o, box, got) {
    var id = "", stopped = false, timer = 0;
    function stop() { stopped = true; clearTimeout(timer); if (id) padCall({ action: "cancel", id: id }).catch(function () { /* gone in an hour */ }); id = ""; }
    function again() { timer = setTimeout(ask1, 2500); }
    function ask1() {
      if (stopped) return;
      if (!document.body.contains(box)) { stop(); return; }
      padCall({ action: "result", id: id }).then(function (r) {
        if (stopped) return;
        if (r.state === "waiting") return again();
        stopped = true; id = "";
        if (r.state === "signed") got({ png: r.png, name: r.name });
        else box.textContent = "The screen's copy has expired. Close this and open it again.";
      }, again);
    }
    padCall({ action: "create", title: o.title, html: o.paper, css: window.hrDocSign ? window.hrDocSign.formCss(window) : "", lead: plain(o.lead), say: o.say.split("<br>").map(plain), name: o.name || "", names: o.names || [] }).then(function (r) {
      id = r.id;
      if (stopped || !document.body.contains(box)) { stop(); return; }
      box.innerHTML = '<div class="note">' + window.hrScreen.slot({ ref: "pad:" + r.id, url: r.url, person: o.name || "", what: o.title }) + '<div class="hint">Keep this window open until the person signs.</div></div>';
      again();
    }, function () { /* signing here still works */ });
    return { stop: stop };
  }

  /* The signing window: the paper, a tick, a box to sign in. o = {title, paper,
     lead (trusted HTML), name ("" asks for it), names (suggestions), say(name),
     go, save(signature, name) -> promise of the message to show, then()} */
  function ask(o) {
    var busy = false, far = null, kept = null, pad, $ = function (x) { return document.getElementById(x); };
    var who = function () { return o.name || str($("es-name").value).trim(); };
    openModal({ title: o.title, wide: true,
      body: '<div class="stack"><div class="note">' + o.lead + "</div>" + pfWrap(o.paper)
        + (o.name ? "" : '<div class="f"><label for="es-name">Name of the person signing</label><input id="es-name" list="es-names" autocomplete="off"><datalist id="es-names">' + (o.names || []).map(function (n) { return '<option value="' + esc(n) + '"></option>'; }).join("") + "</datalist></div>")
        + '<label style="display:flex;gap:10px;align-items:flex-start"><input type="checkbox" id="es-ok" style="width:22px;height:22px;flex:none"><span>' + o.say + "</span></label>"
        + '<div id="es-far"></div>'
        + '<div style="position:relative;border:2px dashed var(--line2);border-radius:8px;background:#fff;height:180px"><canvas id="es-pad" aria-label="Signature box" style="position:absolute;inset:0;width:100%;height:100%;touch-action:none;cursor:crosshair"></canvas></div></div>',
      foot: '<button type="button" class="btn" id="es-no">Close</button><button type="button" class="btn" id="es-clear">Clear</button><button type="button" class="btn pri" id="es-go" disabled>' + esc(o.go) + "</button>" });
    if (window.hrSignFirst) window.hrSignFirst.fitPhone(window);
    if ($("ov")) $("ov").id = "es-ov"; /* a touch beside the window must not close it while somebody signs */
    var check = function () { $("es-go").disabled = busy || !(kept || ($("es-ok").checked && !pad.empty() && who().length >= 3)); };
    pad = makePad($("es-pad"), check);
    $("es-ok").onchange = check;
    if ($("es-name")) $("es-name").oninput = check;
    $("es-clear").onclick = function () { pad.clear(); };
    $("es-no").onclick = function () { if (!busy) { if (far) far.stop(); closeModal(); if (o.then) o.then(); } };
    /* the signing tablet: the signature comes back here and is saved as if it was signed here */
    if (window.hrScreen) far = onScreen(o, $("es-far"), function (got) { kept = got; $("es-go").onclick(); });
    $("es-go").onclick = function () {
      if (busy) return;
      busy = true; check(); $("es-go").textContent = "Saving…";
      if (far && !kept) far.stop();
      (kept ? o.save(kept.png, kept.name) : o.save(pad.png(), who())).then(function (msg) {
        closeModal(); window.toast(msg, "ok"); window.render(); if (o.then) o.then();
      }, function (err) {
        busy = false; window.toast(err.message, "err");
        if ($("es-go")) { $("es-go").textContent = kept ? "Save it again" : o.go; check(); }
      });
    };
  }

  function open(coll, id) {
    var rec = S[coll] && S[coll][id], bad = problem(coll, rec, S) || window.leaveCaPrintBlocked();
    if (bad) { window.toast(bad, "err"); return; }
    var e = S.employees[rec.empId], name = nameOf(e);
    Promise.resolve(window[KINDS[coll].print](rec, { asBody: true })).then(function (form) {
      ask({ title: rec.no + ": " + name + " signs", paper: form, name: name, go: "Sign and send to Jeffrey",
        lead: "Let <b>" + esc(name) + "</b> read the form, then sign in the box. Only the employee signs here.",
        say: "I am " + esc(name) + ". I read this form and it is correct.<br><i>Ako si " + esc(name) + ". Nabasa nako kini ug sakto.</i>",
        save: function (png) {
          return fileSigned(coll, rec, png, { on: manila().slice(0, 10), again: "Press Sign again.", more: { empSignedAt: manila() + "+08:00", empSignedVia: "HR portal screen" } })
            .then(function () { return rec.no + " is signed and with Jeffrey."; });
        } });
    });
  }

  return { ask: ask, makePad: makePad, fileSigned: fileSigned, manila: manila, nameOf: nameOf, onChecklist: onChecklist, open: open, problem: problem };
});
