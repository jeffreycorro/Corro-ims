/**
 * Mynimo applications (2027-01-02). The portal reads Mynimo's e-mails by itself
 * (netlify/lib/mynimo.js). This is the one button for it on Recruitment,
 * Pipeline: how many wait for HR to say who they are, and a check-now button.
 * It takes the place of "Import from email", which is under Other ways.
 */
/* global S, openModal, closeModal, toast, render */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root && root.document) {
    root.hrMynimo = api;
    var go = function () { try { api.attach(root); } catch (e) { /* the portal keeps working without it */ } };
    if (root.document.readyState === "loading") root.document.addEventListener("DOMContentLoaded", go); else go();
  }
})(typeof window !== "undefined" ? window : null, function (root) {
  "use strict";
  var got = null, busy = "", said = "", asked = 0;

  function str(v) { return v == null ? "" : String(v); }
  function esc(s) { return str(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function when(iso) { var d = new Date(iso); return iso && !isNaN(d) ? d.toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : ""; }
  function one(n, a, b) { return n + " " + (n === 1 ? a : b); }

  function call(body) {
    return fetch("/.netlify/functions/mynimo", { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || "It did not answer. Try again."); return j; }); });
  }

  function cardHtml(x) {
    var off = busy ? " disabled" : "";
    return '<div class="note" data-my-card="' + esc(x.key) + '"><b>' + esc(x.name) + "</b>" + (x.position ? " · " + esc(x.position) : "") + '<div class="lbl" style="text-transform:none;letter-spacing:0">' + esc([x.mobile, x.email, x.on].filter(Boolean).join(" · ")) + "</div><div>" + esc(x.why) + "</div>"
      + (x.files.length ? "<div>" + x.files.map(function (f) { return '<a href="' + esc(f.url) + '" target="_blank" rel="noopener">' + esc(f.title) + "</a>"; }).join(" · ") + "</div>" : "<div>No file was attached.</div>")
      + '<div class="row" style="margin-top:8px;flex-wrap:wrap;gap:8px"><select data-my-who="' + esc(x.key) + '" aria-label="Who is ' + esc(x.name) + '" style="flex:1 1 240px;min-width:0;max-width:100%"' + off + '><option value="">Who is this?</option>'
      + x.people.map(function (p) { return '<option value="' + esc(p.id) + '"' + (p.hired ? " disabled" : "") + ">" + esc(p.name + (p.position ? " · " + p.position : "") + " · " + p.stage + (p.on ? " · applied " + p.on : "")) + "</option>"; }).join("")
      + '<option value="new">A new application</option><option value="skip">Do not keep this one</option></select>'
      + '<button type="button" class="btn sm pri" data-my="pick" data-key="' + esc(x.key) + '"' + off + ">" + (busy === x.key ? "Saving…" : "Save") + "</button></div></div>";
  }
  function bodyHtml(v) {
    if (!v) return '<div class="stack"><div class="note" role="status">' + esc(said || "Checking…") + "</div></div>";
    var h = '<div class="stack">';
    if (!v.on) h += '<div class="note"><b>The mailbox is not connected yet.</b> Jeffrey connects it once. Until then, add the resume under Add their papers.</div>';
    else {
      h += '<div class="note">' + (v.error ? "<b>" + esc(v.error) + "</b> It tries again every 15 minutes." + (v.okAt ? " It last worked " + esc(when(v.okAt)) + "." : "") + " Tell Jeffrey if this stays."
        : "Resumes sent through Mynimo go on the applicant by themselves, every 15 minutes." + (v.okAt ? " Last checked " + esc(when(v.okAt)) + "." : ""))
        + "<div>" + esc(one(v.filed, "application", "applications")) + " put on people already on file, " + esc(one(v.added, "new applicant", "new applicants")) + " added.</div></div>";
    }
    if (said) h += '<div class="note" role="status">' + esc(said) + "</div>";
    if (v.ask.length) h += '<div class="sect-h"><h2>Who is this? (' + v.ask.length + ')</h2><span class="rule"></span></div>' + v.ask.map(cardHtml).join("");
    else if (v.on) h += '<div class="note">Nothing waits for you.</div>';
    if (v.failed.length) h += '<div class="sect-h"><h2>Could not be read</h2><span class="rule"></span></div><div class="note">Open these in the mailbox and add the papers by hand.<br>' + v.failed.map(function (f) { return esc([f.on, f.subject].filter(Boolean).join(" · ") || "An e-mail"); }).join("<br>") + "</div>";
    return h + "</div>";
  }
  function draw() {
    var at = root.document.getElementById("hr-my-body");
    if (at) at.innerHTML = bodyHtml(got);
    var b = root.document.getElementById("hr-my-run");
    if (b) { b.disabled = !!busy || !got || !got.on; b.textContent = busy === "run" ? "Checking…" : "Check now"; }
    button();
  }
  function ask(body, mark, ok) {
    if (busy) return Promise.resolve();
    busy = mark; said = ""; draw();
    return call(body).then(function (v) { got = v; said = ok(v) || ""; return fresh(body.action); }, function (e) { said = str(e && e.message); }).then(function () { busy = ""; draw(); });
  }
  /* the list behind this window shows what was just filed */
  function fresh(action) {
    var e = root.hrEmailApplicants;
    return action !== "view" && e && e.refreshApplicants ? e.refreshApplicants().then(function () { if (typeof root.render === "function") root.render(); }, function () {}) : null;
  }
  function open() {
    said = "";
    root.openModal({ title: "Mynimo applications", wide: true, body: '<div id="hr-my-body">' + bodyHtml(got) + "</div>",
      foot: '<button class="btn" type="button" id="hr-my-other">Other ways to import</button><button class="btn pri" type="button" id="hr-my-run">Check now</button>' });
    root.document.getElementById("hr-my-other").onclick = function () { if (root.hrEmailApplicants) root.hrEmailApplicants.openEmailDoor(); };
    root.document.getElementById("hr-my-run").onclick = function () {
      ask({ action: "run" }, "run", function (v) {
        var r = v.ran || {}, d = r.done || {};
        return r.error ? "" : one((d.on || 0) + (d.new || 0), "application", "applications") + " filed now." + (r.left ? " " + r.left + " more to read. Press Check now again." : "");
      });
    };
    ask({ action: "view" }, "view", function () { return ""; });
  }
  function button() {
    var d = root.document, log = d.getElementById("new-app"), old = d.getElementById("hr-email-import");
    if (!log) return;
    if (old) old.style.display = "none";
    var b = d.getElementById("hr-my");
    if (!b) { b = d.createElement("button"); b.type = "button"; b.id = "hr-my"; b.className = "btn sm"; b.onclick = open; log.parentNode.insertBefore(b, log); }
    var n = got ? got.ask.length : 0;
    b.textContent = "Mynimo" + (n ? " (" + n + " to pick)" : "");
    if (Date.now() - asked > 5 * 60000) { asked = Date.now(); call({ action: "view" }).then(function (v) { got = v; button(); }, function () {}); }
  }
  function attach(host) {
    if (host.__hrMynimo) return;
    host.__hrMynimo = true;
    var was = host.render;
    if (typeof was === "function") host.render = function () { var out = was.apply(this, arguments); try { button(); } catch (e) { /* no button */ } return out; };
    host.document.addEventListener("click", function (ev) {
      var t = ev.target.closest && ev.target.closest('[data-my="pick"]');
      if (!t) return;
      var s = host.document.querySelector('[data-my-who="' + t.dataset.key + '"]'), to = s && s.value;
      if (!to) { said = "Pick who it is first."; draw(); return; }
      ask({ action: "pick", key: t.dataset.key, to: to }, t.dataset.key, function () { return to === "skip" ? "Not kept. The file was deleted here. The e-mail stays in the mailbox." : to === "new" ? "Added as a new applicant." : "Put on the applicant."; });
    });
    button();
  }
  return { attach: attach, bodyHtml: bodyHtml, open: open };
});
