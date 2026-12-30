/**
 * Message desk, the reading side (2026-12-30): what staff sent from /desk.
 * Rules and who reads what: netlify/lib/desk.js. Loaded by claude-shim.js.
 * Needs public.hr_desk (supabase/migrations/20261230000040_hr_desk.sql).
 */
/* global S, openModal, closeModal */
(function () {
  "use strict";
  if (typeof window === "undefined" || window.__hrDesk) return;
  window.__hrDesk = true;
  var VIEW = "desk", list = [], all = false, error = "", loaded = false, shut = false;

  function str(v) { return v == null ? "" : String(v); }
  function esc(s) { return str(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function el(id) { return document.getElementById(id); }
  function toast(m, k) { if (typeof window.toast === "function") window.toast(m, k); }
  function when(iso) { return new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); }
  function ready() { return typeof S !== "undefined" && S.ready; }
  function modalOpen() { return !!document.querySelector("#modal-root .modal"); }
  function call(body) {
    return fetch("/.netlify/functions/desk", { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(str(j.error) || "The HR server said no (" + r.status + ")."); return j; });
    });
  }
  function from(m) { return m.named ? m.name + " (ID " + m.empNo + ")" : "Anonymous"; }
  function keep(m) { list = list.map(function (x) { return x.id === m.id ? m : x; }); nav(); }

  function refresh() {
    return call({ action: "list" }).then(function (o) { list = o.messages; all = o.all; error = ""; }, function (e) { error = e.message; }).then(function () {
      loaded = true;
      nav();
      if (S.ui.view === VIEW && !modalOpen()) draw();
    });
  }

  function nav() {
    var box = el("nav");
    if (!box || !ready()) return;
    var b = box.querySelector('[data-nav="' + VIEW + '"]');
    if (!b) {
      b = document.createElement("button");
      b.type = "button";
      b.setAttribute("data-nav", VIEW);
      var dash = box.querySelector('[data-nav="dash"]');
      if (dash) dash.parentNode.insertBefore(b, dash.nextSibling); else box.appendChild(b);
      b.onclick = function () { window.go(VIEW); };
    }
    var n = list.filter(function (m) { return m.waiting; }).length;
    b.className = "nav-i" + (S.ui.view === VIEW ? " on" : "");
    b.innerHTML = '<svg><use href="#i-check"/></svg><span>Staff Messages</span>' + (n ? '<span class="cnt alert">' + n + "</span>" : "");
  }

  function draw() {
    var rows = list.filter(function (m) { return m.closed === shut; }).sort(function (a, b) { return (b.waiting - a.waiting) || str(b.lastAt).localeCompare(a.lastAt); });
    var link = window.location.origin + "/desk";
    var h = '<div class="card"><div class="card-h"><div class="seg"><button data-dk="open"' + (shut ? "" : ' class="on"') + '>Open</button><button data-dk="shut"' + (shut ? ' class="on"' : "") + '>Closed</button></div><button class="btn sm" data-dk="reload">Refresh</button>'
      + '<span class="hint">' + (all ? "You see everything. HR does not see the ones marked Only you." : "Messages about someone in HR go to Jeffrey Corro only.") + "</span></div>";
    if (error) h += '<div class="note" style="margin:12px">' + esc(error) + "</div>";
    if (!loaded) h += '<div class="empty">Loading…</div>';
    else if (!rows.length) h += '<div class="empty">' + (shut ? "No closed messages." : "No open messages. Staff write at " + esc(link) + ".") + "</div>";
    else h += '<div style="overflow-x:auto"><table><thead><tr><th>Type</th><th>From</th><th>Message</th><th>Last message</th><th>Status</th></tr></thead><tbody>' + rows.map(function (m) {
      var t = m.messages[m.messages.length - 1].text;
      return '<tr data-dk="read" data-id="' + esc(m.id) + '" style="cursor:pointer"><td><b>' + esc(m.kind) + "</b>" + (m.topic ? "<br>" + esc(m.topic) : "") + "</td><td>" + esc(from(m)) + (m.aboutHr ? '<br><span style="color:var(--crit)">About HR. Only you.</span>' : "")
        + '</td><td><button type="button" class="btn sm" data-dk="read" data-id="' + esc(m.id) + '" style="float:right;margin-left:8px">Open</button>' + esc(t.length > 140 ? t.slice(0, 140) + "…" : t) + "</td><td>" + esc(when(m.lastAt)) + "</td><td>" + (m.closed ? "Closed" : m.isNew ? "<b>New</b>" : m.waiting ? "Needs a reply" : "Replied") + "</td></tr>";
    }).join("") + "</tbody></table></div>";
    el("view").innerHTML = h + "</div>";
  }

  function read(id) { call({ action: "open", id: id }).then(function (o) { keep(o.message); modal(o.message); }, function (e) { toast(e.message, "err"); }); }
  function modal(m) {
    var who = m.signedIn ? esc(from(m)) + ". They signed in on the staff site." : m.named ? esc(from(m)) + (m.match ? ". The ID number matches this name on the 201." : '. <b style="color:var(--crit)">The ID number and name do not match the 201.</b> Check with them first.') + " They typed this without signing in."
      : "Anonymous. The portal does not know who sent this. Please do not try to find out.";
    openModal({
      title: m.kind + (m.topic ? ": " + m.topic : ""),
      body: '<div class="note" style="margin-bottom:12px">' + who + "</div>" + m.messages.map(function (x) {
        var staff = x.from === "staff";
        return '<div style="border:1px solid var(--line);border-radius:6px;padding:9px 12px;margin:0 0 8px;' + (staff ? "margin-right:40px" : "margin-left:40px;background:var(--accent-soft)") + ';white-space:pre-wrap;overflow-wrap:anywhere"><b style="display:block;font-size:11.5px">' + (staff ? (m.named ? esc(m.name) : "Anonymous") : esc(x.by)) + " · " + (staff && !m.named ? "received " : "") + esc(when(x.at)) + "</b>" + esc(x.text) + "</div>";
      }).join("") + (m.closed ? "" : '<label for="dk-text" style="display:block;margin:12px 0 4px">Your reply. They read it with their private code.</label><textarea id="dk-text" rows="4" maxlength="4000" style="width:100%"></textarea>'),
      foot: m.closed ? '<button class="btn" id="dk-re">Open again</button>' : '<button class="btn" id="dk-close">Close message</button><button class="btn pri" id="dk-send">Send reply</button>',
    });
    var act = function (b, body, done) {
      if (b) b.onclick = function () {
        b.disabled = true;
        call(body()).then(function (o) { keep(o.message); closeModal(); draw(); toast(done, "ok"); }, function (e) { b.disabled = false; toast(e.message, "err"); });
      };
    };
    act(el("dk-send"), function () { return { action: "reply", id: m.id, text: el("dk-text").value }; }, "Reply sent.");
    act(el("dk-close"), function () { return { action: "reply", id: m.id, text: el("dk-text").value, close: true }; }, "Message closed.");
    act(el("dk-re"), function () { return { action: "reopen", id: m.id }; }, "Message is open again.");
  }

  function attach() {
    var oldNav = window.renderNav, oldDraw = window.render;
    if (typeof oldNav === "function") window.renderNav = function () { var out = oldNav.apply(this, arguments); nav(); return out; };
    if (typeof oldDraw === "function") window.render = function () {
      if (!ready() || S.ui.view !== VIEW) return oldDraw.apply(this, arguments);
      window.renderNav();
      if (typeof window.setCrumb === "function") window.setCrumb("Staff Messages", "Requests, concerns, ideas and complaints");
      draw();
    };
    document.addEventListener("click", function (ev) {
      var t = ev.target.closest && ev.target.closest("[data-dk]");
      if (!t) return;
      var a = t.dataset.dk;
      if (a === "read") read(t.dataset.id);
      else if (a === "reload") refresh();
      else { shut = a === "shut"; draw(); }
    });
    var boot = setInterval(function () { if (ready()) { clearInterval(boot); refresh(); } }, 500);
    setInterval(function () { if (document.visibilityState === "visible" && ready()) refresh(); }, 300000);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", attach); else attach();
})();
