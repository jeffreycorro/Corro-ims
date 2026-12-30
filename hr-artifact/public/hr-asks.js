/**
 * Staff Requests: leave, cash advance and other requests staff send from the
 * staff site (2026-12-30).
 *
 * Accept makes the normal leave or cash advance record, with the next LRF or
 * CAF number and the company form signed by the person, and that record goes on
 * through the approvals the portal already has. Nothing here approves.
 *
 * The record's id comes with the request, so accepting again after a lost
 * connection continues the same record instead of making a second one.
 *
 * Needs public.hr_staff_requests
 * (supabase/migrations/20261230000050_hr_staff_requests.sql).
 * Loaded by claude-shim.js, after hr-staff.js.
 */
/* global S, put, openModal, closeModal, askConfirm, docAddLink, allocate, regFor, caPlan, leaveType */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof window !== "undefined" && window && window.document) {
    window.hrAsks = api;
    var go = function () { try { api.attach(window); } catch (e) { /* the portal keeps working without it */ } };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
    else go();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var VIEW = "staffasks";
  var API = "/.netlify/functions/staff";
  var st = { asks: null, error: "", all: false, busy: false };
  var LABEL = { leave: "Leave", ca: "Cash advance", other: "Other" };
  var DEAD = ["Cancelled", "Disapproved"];

  function str(v) { return v == null ? "" : String(v); }
  function esc(s) { return str(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function el(id) { return document.getElementById(id); }
  function toast(m, k) { if (typeof window.toast === "function") window.toast(m, k); }
  function day(iso) {
    var d = new Date(str(iso).slice(0, 10) + "T00:00:00Z");
    return isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-PH", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
  }
  function peso(n) { return "₱" + Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function call(body) {
    return fetch(API, { method: "POST", credentials: "include", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (!res.ok) throw new Error(str(j.error) || "The HR server said no (" + res.status + ").");
        return j;
      });
    });
  }
  function leaveName(k) { return typeof leaveType === "function" ? leaveType(k).n : str(k); }
  function modalOpen() { return !!document.querySelector("#modal-root .modal"); }
  function redraw() { if (typeof window.render === "function" && !modalOpen()) window.render(); }
  function refresh() {
    return call({ action: "ask-list" }).then(function (r) { st.asks = r.asks; st.error = ""; }, function (err) { st.error = err.message; }).then(ensureNav);
  }
  function waiting(list) { return (list || []).filter(function (a) { return a.status === "Sent" || a.status === "Taken"; }); }

  /* ---- the record a request becomes ---- */

  function leaveOf(a) {
    var p = a.payload;
    return { id: a.record_id, no: "", empId: a.emp_id, type: p.type, from: p.from, to: p.to, half: !!p.half, days: p.days, reason: p.reason, status: "Filed", filedOn: p.sentOn,
      approvedBy: "", approvedOn: "", covering: "", notes: "", contact: p.contact || "", project: p.project || "", printedOn: "", signedLink: "", signedTitle: "", signedOn: "", staffRequest: a.id };
  }
  function advanceOf(a, name, plan) {
    var p = a.payload;
    var r = { id: a.record_id, no: "", date: p.sentOn, empId: a.emp_id, requestedBy: name, receivedBy: name, purpose: p.purpose, particulars: p.particulars, project: p.project || "", amount: p.amount, chargeTo: "Project cost",
      mode: "Cash", releasedBy: "", releasedOn: "", status: "Requested", liquidations: [], deducted: 0, pcNo: "", deductPerPeriod: p.per || 0, planEvery: p.every || "Semi-monthly", planFrom: p.start || "", liqAuto: true, notes: "",
      neededOn: p.neededOn || "", liquidateBy: "", printedOn: "", signedLink: "", signedTitle: "", signedOn: "", staffRequest: a.id };
    var made = plan ? plan(r) : null;
    if (made && made.until) r.liquidateBy = made.until;
    return r;
  }
  /* What HR should know before accepting, from the records already there. */
  function warnings(a, S) {
    var p = a.payload, out = [];
    if (a.kind === "leave") Object.values(S.leaves || {}).forEach(function (l) {
      if (l.id !== a.record_id && l.empId === a.emp_id && DEAD.indexOf(l.status) < 0 && l.from && l.from <= p.to && (l.to || l.from) >= p.from) out.push("There is already a leave for these dates: " + (l.no || "no number") + ", " + day(l.from) + (l.to && l.to !== l.from ? " to " + day(l.to) : "") + ", " + l.status + ".");
    });
    if (a.kind === "ca") Object.values(S.advances || {}).forEach(function (c) {
      if (c.id === a.record_id || c.empId !== a.emp_id || DEAD.concat(["Liquidated", "Recovered from pay"]).indexOf(c.status) >= 0) return;
      var paid = (c.liquidations || []).reduce(function (n, x) { return n + (Number(x.amount) || 0); }, 0) + (Number(c.deducted) || 0), left = (Number(c.amount) || 0) - paid;
      if (left > 0.005) out.push("Earlier cash advance still open: " + (c.no || "no number") + ", " + peso(left) + " left, " + c.status + ".");
    });
    return out;
  }

  function ok(saved) { if (saved === false || (saved && saved.ok === false)) throw new Error("The record did not save. Press Accept again to continue."); }
  async function inStore(coll, id) {
    if (S[coll][id]) return S[coll][id];
    if (!S.db) return null;
    var snap = await S.db.doc(coll + "/" + id).get();
    var d = snap && (typeof snap.data === "function" ? snap.data() : snap.data);
    return d && d.id ? d : null;
  }
  async function accept(id) {
    var blocked = window.leaveCaPrintBlocked();
    if (blocked) throw new Error(blocked);
    var a = (await call({ action: "ask-take", id: id })).ask;
    var leave = a.kind === "leave", coll = leave ? "leaves" : "advances", e = S.employees[a.emp_id];
    if (!e) throw new Error("This person has no 201 file on this screen. Refresh the page.");
    var rec = Object.assign({}, (await inStore(coll, a.record_id)) || (leave ? leaveOf(a) : advanceOf(a, e.name, caPlan)));
    if (!rec.no) {
      var had = regFor(leave ? "leave" : "ca", rec.id);
      var entry = had || await allocate(leave ? "LV" : "CA", leave
        ? { title: leaveName(rec.type), empId: rec.empId, module: "leave", refId: rec.id, status: "Issued", date: rec.filedOn, tags: ["leave", rec.type] }
        : { title: rec.purpose + (rec.project ? " — " + rec.project : ""), empId: rec.empId, module: "ca", refId: rec.id, status: "Issued", date: rec.date, tags: [rec.project, rec.chargeTo].filter(Boolean) });
      if (!entry) throw new Error("No number could be given. Press Accept again.");
      rec.no = entry.no;
      ok(await put(coll, rec.id, rec));
    }
    if (!rec.signedLink) {
      /* the company's own form, with the person's signature on its line */
      var body = (leave ? window.printLeave : window.printCA)(rec, { asBody: true, sig: a.signature });
      var blob = body && await window.savePDF(rec.no, body, "blob");
      if (!blob || !blob.size) throw new Error("The signed form could not be made. Press Accept again.");
      var up = await window.uploadSigned(e, rec.no, leave ? "Leave Request Form" : "Cash Advance Request Form", new File([blob], rec.no + ".pdf", { type: "application/pdf" })).catch(function (err) { throw new Error(window.driveMessage(err) || "The signed form could not be stored. Press Accept again."); });
      rec = Object.assign({}, S[coll][rec.id] || rec, { signedLink: up.url, signedTitle: up.title || "", signedOn: a.payload.sentOn });
      if (blob.signBox && blob.signBox.ink && blob.signBox.date) rec.signBox = Object.assign({ link: up.url }, blob.signBox);
      ok(await put(coll, rec.id, rec));
      await onChecklist(e.id, leave ? "leaveform" : "ca", up);
    }
    await call({ action: "ask-filed", id: id, no: rec.no });
    return rec.no;
  }
  /* The same row an uploaded scan fills on the 201. */
  async function onChecklist(empId, row, up) {
    var c = Object.assign({}, S.employees[empId]);
    c.docs = Object.assign({}, c.docs);
    var v = Object.assign({ s: "miss", link: "", links: [], filed: "", expiry: "" }, c.docs[row]);
    v.links = (v.links || []).slice();
    docAddLink(v, up.url, up.title || "");
    if (v.s !== "exp") v.s = "on";
    if (!v.filed) v.filed = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    c.docs[row] = v;
    await put("employees", empId, c);
  }

  /* ---- drawing ---- */

  function btn(a, t, o) { o = o || {}; return '<button type="button" class="btn sm' + (o.pri ? " pri" : "") + '" data-ask="' + a + '"' + (o.id ? ' data-id="' + esc(o.id) + '"' : "") + ">" + t + "</button> "; }
  function pill(k, t) { return '<span class="pill ' + k + '">' + esc(t) + "</span>"; }
  function sect(t, more) { return '<div class="sect-h"><h2>' + t + '</h2><span class="rule"></span>' + (more || "") + "</div>"; }
  function what(a) {
    var p = a.payload;
    if (a.kind === "leave") return leaveName(p.type) + ", " + day(p.from) + (p.to !== p.from ? " to " + day(p.to) : "") + (p.half ? " (half day)" : " (" + p.days + (p.days === 1 ? " day)" : " days)"));
    return a.kind === "ca" ? peso(p.amount) + ", " + p.purpose : p.what;
  }
  function statusPill(a) {
    var r = a.kind === "leave" ? S.leaves[a.record_id] : a.kind === "ca" ? S.advances[a.record_id] : null;
    if (a.status === "Filed") return r ? pill(DEAD.indexOf(r.status) >= 0 ? "crit" : /For approval|Filed|Requested|For signature/.test(r.status) ? "warn" : "ok", r.status) : pill("mut", "Record removed");
    return pill({ Sent: "warn", Taken: "warn", Returned: "mut", Done: "ok", Cancelled: "mut" }[a.status], { Sent: "New", Taken: "Not finished", Returned: "Sent back", Cancelled: "Cancelled by the person" }[a.status] || a.status);
  }
  function rows(list) {
    if (!list.length) return '<div class="card"><div class="empty">Nothing here.</div></div>';
    return '<div class="card"><div class="tw"><table><thead><tr><th>Name</th><th>Request</th><th>Sent</th><th>Status</th><th></th></tr></thead><tbody>' + list.map(function (a) {
      var rec = a.kind === "leave" ? S.leaves[a.record_id] : a.kind === "ca" ? S.advances[a.record_id] : null, no = (rec && rec.no) || a.record_no;
      return '<tr><td class="nm">' + esc(a.person_name) + '<div class="lbl" style="text-transform:none;letter-spacing:0">' + esc([a.payload.position, a.payload.project].filter(Boolean).join(" · ")) + "</div></td><td>" + esc(LABEL[a.kind]) + '<div class="lbl" style="text-transform:none;letter-spacing:0">' + esc(what(a)) + "</div></td><td>" + esc(day(a.payload.sentOn)) + "</td><td>" + statusPill(a) + (no ? ' <span class="mono" style="font-size:12px;white-space:nowrap">' + esc(no) + "</span>" : "") + "</td><td>" + btn("open", waiting([a]).length ? "Check" : "Open", { pri: waiting([a]).length, id: a.id }) + "</td></tr>";
    }).join("") + "</tbody></table></div></div>";
  }
  function viewHtml() {
    var err = st.error ? '<div class="note" style="border-left-color:var(--danger)">' + esc(st.error) + "</div>" : "";
    if (!st.asks) return err || '<div class="card"><div class="empty">Loading…</div></div>';
    var wait = waiting(st.asks).reverse(), rest = st.asks.filter(function (a) { return wait.indexOf(a) < 0; });
    return err + sect("Waiting for HR", btn("reload", "Refresh")) + rows(wait)
      + sect("Handled", rest.length > 30 ? btn("all", st.all ? "Show the last 30" : "Show all " + rest.length) : "") + rows(st.all ? rest : rest.slice(0, 30));
  }

  function openAsk(id) {
    return call({ action: "ask-get", id: id }).then(function (out) {
      var a = out.ask, p = a.payload, wait = a.status === "Sent" || a.status === "Taken", e = S.employees[a.emp_id] || {};
      var line = function (k, v) { return v ? '<tr><td class="lbl" style="width:170px;vertical-align:top">' + k + '</td><td style="white-space:pre-wrap;overflow-wrap:anywhere">' + esc(v) + "</td></tr>" : ""; };
      var often = { "Weekly": "every week", "Semi-monthly": "every payroll (twice a month)", "Monthly": "every month" }[p.every];
      var info = line("Position", p.position) + line("Site", p.project) + (a.kind === "leave" ? line("Leave", what(a)) + line("Reason", p.reason) + line("Phone while on leave", p.contact)
        : a.kind === "ca" ? line("Amount", peso(p.amount)) + line("For", p.purpose) + line("Details", p.particulars) + line("Needed on", day(p.neededOn)) + line("Payback from pay", p.per ? peso(p.per) + " " + often + (p.start ? ", from " + day(p.start) : "") : "None given")
        : line("Needs", p.what) + line("Details", p.details) + line("Needed on", p.neededOn ? day(p.neededOn) : "")) + line("Sent", day(p.sentOn)) + line("HR's answer", a.note) + line("Handled by", a.handled_by);
      /* once its record exists it can only go on */
      var back = wait && !(a.kind === "leave" ? S.leaves[a.record_id] : a.kind === "ca" ? S.advances[a.record_id] : null);
      var warn = wait ? warnings(a, S) : [];
      openModal({ title: LABEL[a.kind] + " request: " + a.person_name, wide: true,
        body: '<div class="stack">' + warn.map(function (w) { return '<div class="note" style="border-left-color:var(--crit)">' + esc(w) + "</div>"; }).join("")
          + '<div class="tw"><table><tbody>' + info + "</tbody></table></div>"
          + (a.signature ? '<div class="f"><label>Signature</label><div><img src="' + esc(a.signature) + '" alt="Signature of ' + esc(a.person_name) + '" style="max-height:80px;max-width:100%;background:#fff;border:1px solid var(--line);padding:6px"></div></div>' : "")
          + (wait && a.kind !== "other" ? '<div class="note">Accept gives it the next number, files the signed company form on the 201 and sends it for final approval.' + (e.supervisor ? " Immediate supervisor: <b>" + esc(e.supervisor) + "</b>. They do not sign online, so ask them first." : " The immediate supervisor does not sign online, so ask them first.") + "</div>" : "")
          + (back ? '<div class="f"><label for="ask-note">Answer to the person</label><textarea id="ask-note" placeholder="' + (a.kind === "other" ? "For example: your certificate is ready at the office." : "Needed only when you send it back.") + '"></textarea></div>' : "") + "</div>",
        foot: '<button type="button" class="btn" id="ask-no">Close</button>' + (wait ? (back ? '<button type="button" class="btn danger" id="ask-back">Send back</button>' : "") + '<button type="button" class="btn pri" id="ask-ok">' + (a.kind === "other" ? "Mark as done" : a.status === "Taken" ? "Accept, continue" : "Accept") + "</button>" : "") });
      el("ask-no").onclick = function () { if (!st.busy) closeModal(); };
      var run = function (b, job, done) {
        if (st.busy) return;
        st.busy = true;
        var was = b.textContent, all = [el("ask-ok"), el("ask-back"), el("ask-no")].filter(Boolean);
        all.forEach(function (x) { x.disabled = true; }); b.textContent = "Working…";
        job().then(function (r) { st.busy = false; closeModal(); toast(done(r), "ok"); return refresh().then(redraw); }, function (err) {
          st.busy = false; toast(err.message, "err"); b.textContent = was; all.forEach(function (x) { x.disabled = false; });
          return refresh();
        });
      };
      var answer = function (how) { return function () { return call({ action: "ask-answer", id: id, how: how, note: el("ask-note").value }); }; };
      if (el("ask-back")) el("ask-back").onclick = function () { run(this, answer("Returned"), function () { return "Sent back. The person sees your answer."; }); };
      if (el("ask-ok")) el("ask-ok").onclick = function () {
        if (a.kind === "other") run(this, answer("Done"), function () { return "Done. The person sees your answer."; });
        else run(this, function () { return accept(id); }, function (no) { return no + " is filed and waiting for final approval."; });
      };
    }).catch(function (err) { toast(err.message, "err"); });
  }

  function ensureNav() {
    var nav = el("nav");
    if (!nav || typeof S === "undefined") return;
    var b = nav.querySelector('[data-nav="' + VIEW + '"]');
    if (!b) {
      b = document.createElement("button");
      b.type = "button";
      b.setAttribute("data-nav", VIEW);
      var before = nav.querySelector('[data-nav="leave"]');
      if (before) before.parentNode.insertBefore(b, before);
      else nav.appendChild(b);
      b.onclick = function () { window.go(VIEW); };
    }
    var n = waiting(st.asks).length;
    b.className = "nav-i" + (S.ui.view === VIEW ? " on" : "");
    b.innerHTML = '<svg><use href="#i-clock"/></svg><span>Staff Requests</span>' + (n ? '<span class="cnt">' + n + "</span>" : "");
  }
  function attach(host) {
    if (host.__hrAsksAttached) return;
    host.__hrAsksAttached = true;
    var nav = host.renderNav;
    if (typeof nav === "function") host.renderNav = function () { var out = nav.apply(this, arguments); ensureNav(); return out; };
    var draw = host.render;
    if (typeof draw === "function") host.render = function () {
      if (typeof S !== "undefined" && S.ready && S.ui.view === VIEW) {
        host.renderNav();
        if (typeof host.setCrumb === "function") host.setCrumb("Staff Requests", "Leave, cash advance and other requests sent from the staff site");
        el("view").innerHTML = viewHtml();
        return;
      }
      return draw.apply(this, arguments);
    };
    document.addEventListener("click", function (ev) {
      var t = ev.target.closest && ev.target.closest("[data-ask]");
      if (!t) return;
      ev.preventDefault();
      if (t.dataset.ask === "open") openAsk(t.dataset.id);
      else if (t.dataset.ask === "all") { st.all = !st.all; redraw(); }
      else refresh().then(redraw);
    });
    var tries = 0;
    var boot = setInterval(function () {
      tries += 1;
      if (typeof S !== "undefined" && S.ready) { clearInterval(boot); refresh().then(function () { if (S.ui.view === VIEW) redraw(); }); } else if (tries > 240) clearInterval(boot);
    }, 500);
    setInterval(function () { if (document.visibilityState === "visible" && typeof S !== "undefined" && S.ready && !st.busy) refresh().then(function () { if (S.ui.view === VIEW) redraw(); }); }, 2 * 60000);
  }

  return { VIEW: VIEW, advanceOf: advanceOf, attach: attach, leaveOf: leaveOf, onChecklist: onChecklist, state: st, viewHtml: viewHtml, waiting: waiting, warnings: warnings };
});
