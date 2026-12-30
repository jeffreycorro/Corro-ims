/**
 * Evaluation Reports: HR asks a supervisor for the Performance Evaluation
 * Form (R43) of a person, and the supervisor answers and signs it on the
 * staff site (2026-12-30).
 *
 * Jeffrey, 30 Dec 2026: "sometimes Jun will ask reports of staff from their
 * supervisors, how can we make it paperless also", "Like evaluation reports".
 *
 * Filing gives it the next PE number, draws the company form with the answers
 * and the supervisor's signature, and puts it on the 201. The register entry's
 * id comes with the request, so filing again after a lost connection continues
 * the same one. The person rated is not shown the form and does not sign it.
 *
 * Rules: netlify/lib/heads.js. Loaded by claude-shim.js after hr-asks.js.
 */
/* global S, TODAY, put, allocate, openModal, closeModal, askConfirm, activeEmps, unadopted, longDate, pfHead, pfTitle, pfWrap, pfControl, pfISO, pfNote, pfRows, pfBand, pfSign, pfFoot, pfCheckRows, printDoc, savePDF */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof window !== "undefined" && window && window.document) {
    window.hrEvals = api;
    var go = function () { try { api.attach(window); } catch (e) { /* the portal keeps working without it */ } };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
    else go();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /* that line stays open for a pen: without this pfSign puts a stored signature on it */
  var BLANK = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
  var VIEW = "evals", API = "/.netlify/functions/staff";
  var st = { rows: null, error: "", all: false, busy: false };

  function str(v) { return v == null ? "" : String(v); }
  function esc(s) { return str(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  /* everybody employed now, also those the attendance has not seen lately */
  function staff() { var out = unadopted().map(function (e) { return e.id; }); return activeEmps().filter(function (e) { return out.indexOf(e.id) < 0; }); }
  function el(id) { return document.getElementById(id); }
  function toast(m, k) { if (typeof window.toast === "function") window.toast(m, k); }
  function day(iso) {
    var d = new Date(str(iso).slice(0, 10) + "T00:00:00Z");
    return isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-PH", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
  }
  function call(body) {
    return fetch(API, { method: "POST", credentials: "include", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (!res.ok) throw new Error(str(j.error) || "The HR server said no (" + res.status + ").");
        return j;
      });
    });
  }
  function rowsOf(list) { return (st.rows || []).filter(function (r) { return list.indexOf(r.status) >= 0; }); }
  function refresh() { return call({ action: "head-list" }).then(function (r) { st.rows = r.rows.filter(function (x) { return x.kind === "eval"; }); st.error = ""; }, function (err) { st.error = err.message; }).then(ensureNav); }
  function result(s) { return s ? s.average.toFixed(2) + " average, " + (s.passed ? "passed" : "did not pass") : ""; }

  /* ---- the filled form ---- */

  function paper(a, form, no) {
    var p = a.payload, x = p.answers || {}, s = p.score, n = 0;
    var head = '<tr><td style="width:34px;font-weight:700;text-align:center">No.</td><td style="font-weight:700;text-align:center">Indicator</td>' + [1, 2, 3, 4, 5].map(function (k) { return '<td style="width:26px;text-align:center;font-weight:700">' + k + "</td>"; }).join("") + '<td style="width:20%;font-weight:700;text-align:center">Remarks</td></tr>';
    var lines = function (list) {
      return '<table class="pf-t">' + head + list.map(function (it, i) {
        var k = n++, v = x.rate ? x.rate[k] : null, note = (x.note || {})[k];
        return '<tr><td style="text-align:center">' + (i + 1) + "</td><td>" + (Array.isArray(it) ? "<b>" + esc(it[0]) + ":</b> " + esc(it[1]) : esc(it)) + "</td>" + [1, 2, 3, 4, 5].map(function (q) { return '<td style="text-align:center;font-weight:700">' + (v === q ? "&#10004;" : "&nbsp;") + "</td>"; }).join("") + "<td>" + esc([v === 0 ? "Not applicable." : "", note].filter(Boolean).join(" ")) + "</td></tr>";
      }).join("") + "</table>";
    };
    var rec = x.recommend === "Others, specify" ? "Others, specify: " + x.other : x.recommend;
    return pfHead() + pfTitle("CONFIDENTIAL PERFORMANCE REPORT", "Answered online by the immediate supervisor")
      + pfControl(no, "Answered on " + longDate(p.sentOn || TODAY), !no)
      + pfRows([["Period covering", esc(longDate(p.from) + "  to  " + longDate(p.to))], ["Name of employee", esc(p.forName) + (p.forNo ? " (" + esc(p.forNo) + ")" : "")], ["Position title", esc(p.forPosition)], ["Project", esc(p.forProject)]])
      + pfBand("I. PERFORMANCE EVALUATION")
      + pfNote("<b>Rating scale.</b> 1 — Poor &nbsp; 2 — Fair &nbsp; 3 — Satisfactory &nbsp; 4 — Very Good &nbsp; 5 — Excellent. An employee must score Satisfactory or better on at least 80% of the criteria to pass.")
      + '<div class="pf-band" style="font-size:11.5px">A. Administrative core competencies</div>' + lines(form.core)
      + '<div class="pf-band" style="font-size:11.5px">B. Individual traits and behaviour</div>' + lines(form.traits)
      + pfRows([["Result", s ? "<b>" + s.good + " of " + s.rated + "</b> rated lines are Satisfactory or better. Average <b>" + s.average.toFixed(2) + "</b>. <b>" + (s.passed ? "Passed" : "Did not pass") + "</b>" : ""]])
      + '<div class="pf-band" style="font-size:11.5px">C. Overall assessment</div>' + pfCheckRows("Overall", form.overall, x.overall)
      + '<div class="pf-pg"></div>' + pfHead() + pfBand("II. COMMENTS TO ACCOMPANY THE PERFORMANCE REPORT")
      + '<table class="pf-t">' + form.comments.map(function (q, i) { return '<tr><td style="width:26px;text-align:center;font-weight:700">' + (i + 1) + '</td><td><div style="font-weight:700;margin-bottom:2px">' + esc(q) + '</div><div style="white-space:pre-wrap;min-height:18px">' + esc((x.comments || {})[i] || "—") + "</div></td></tr>"; }).join("") + "</table>"
      + pfBand("III. RECOMMENDATIONS") + pfNote("<b>Confidential — not to be shown to the employee being rated.</b>")
      + pfCheckRows("Recommendation", form.recommend.map(function (o) { return o === "Others, specify" && x.recommend === o ? rec : o; }), rec)
      + pfBand("SIGNATURES")
      + pfSign([{ who: "Immediate Supervisor (Rater)", name: a.person_name, role: p.position || "Signature over printed name", src: a.signature, date: p.sentOn ? longDate(p.sentOn) : "" }, { who: "Department / Division Head", name: "\u00a0", role: "Signature over printed name", src: BLANK, date: "" }])
      + pfFoot("Performance Evaluation No.", no) + pfISO("evaluation");
  }

  function saved(ok) { if (ok === false || (ok && ok.ok === false)) throw new Error("It did not save. Press File it again to continue."); }
  async function file(id) {
    var out = await call({ action: "eval-take", id: id }), a = out.ask, form = (await call({ action: "head-get", id: id })).form;
    var e = S.employees[a.payload.forId];
    if (!e) throw new Error("This person has no 201 file on this screen. Refresh the page.");
    var rec = S.docreg[a.record_id] || await allocate("PE", { id: a.record_id, title: "Performance Evaluation", empId: e.id, module: "evaluation", refId: a.id, status: "Issued", date: TODAY, tags: ["evaluation"] });
    if (!rec) throw new Error("No number could be given. Press File it again.");
    if (!rec.link) {
      var blob = await window.savePDF(rec.no, paper(a, form, rec.no), "blob");
      if (!blob || !blob.size) throw new Error("The form could not be made. Press File it again.");
      var up = await window.uploadSigned(e, rec.no, "Performance Evaluation", new File([blob], rec.no + ".pdf", { type: "application/pdf" })).catch(function (err) { throw new Error((err && err.message) || "The form did not reach the 201 folder. Press File it again."); });
      rec = Object.assign({}, S.docreg[rec.id] || rec, { link: up.url });
      saved(await put("docreg", rec.id, rec));
      await window.hrAsks.onChecklist(e.id, "perfeval", up);
    }
    await call({ action: "eval-filed", id: id, no: rec.no });
    return rec.no;
  }

  /* ---- the screen ---- */

  function btn(a, t, o) { o = o || {}; return '<button type="button" class="btn sm' + (o.pri ? " pri" : "") + '" data-eval="' + a + '"' + (o.id ? ' data-id="' + esc(o.id) + '"' : "") + ">" + t + "</button>"; }
  function pill(k, t) { return '<span class="pill ' + k + '">' + esc(t) + "</span>"; }
  function sect(t, more) { return '<div class="sect-h"><h2>' + t + '</h2><span class="rule"></span>' + (more || "") + "</div>"; }
  function sub(t) { return '<div class="lbl" style="text-transform:none;letter-spacing:0">' + t + "</div>"; }
  function table(rows, none) { return '<div class="card">' + (rows.length ? '<div class="tw"><table><thead><tr><th>Who</th><th>Supervisor</th><th>Period</th><th>Status</th><th></th></tr></thead><tbody>' + rows.join("") + "</tbody></table></div>" : '<div class="empty">' + none + "</div>") + "</div>"; }
  function row(r, status, tools) { var p = r.payload; return '<tr><td class="nm">' + esc(p.forName) + sub(esc([p.forNo ? "ID " + p.forNo : "", p.forPosition].filter(Boolean).join(" · "))) + "</td><td>" + esc(r.person_name) + "</td><td>" + esc(day(p.from) + " to " + day(p.to)) + "</td><td>" + status + '</td><td style="white-space:nowrap">' + tools + "</td></tr>"; }
  function viewHtml() {
    var err = st.error ? '<div class="note" style="border-left-color:var(--crit)">' + esc(st.error) + "</div>" : "";
    if (!st.rows) return err || '<div class="card"><div class="empty">Loading…</div></div>';
    var done = rowsOf(["Filed"]);
    return err + sect("Answered, for HR to check", btn("reload", "Refresh") + btn("new", "Ask for an evaluation", { pri: 1 })) + table(rowsOf(["Sent", "Taken"]).map(function (r) { return row(r, r.status === "Taken" ? pill("warn", "Not finished") : pill("acc", result(r.payload.score)) + sub(esc(r.payload.answers.recommend)), btn("open", "Check", { pri: 1, id: r.id })); }), "Nothing to check.")
      + sect("Waiting for the supervisor") + table(rowsOf(["Asked", "Returned"]).sort(function (a, b) { return a.payload.due.localeCompare(b.payload.due); }).map(function (r) {
        return row(r, pill(r.payload.due < TODAY ? "crit" : "mut", (r.payload.due < TODAY ? "Late, was due " : "Due ") + day(r.payload.due)) + sub(r.status === "Returned" ? "Sent back to correct" : r.payload.answers ? "Started" : "Not started"), btn("drop", "Withdraw", { id: r.id }));
      }), "Nobody still has to answer.")
      + sect("On the 201", done.length > 30 ? btn("all", st.all ? "Show the last 30" : "Show all " + done.length) : "") + table((st.all ? done : done.slice(0, 30)).map(function (r) { return row(r, pill(r.payload.score.passed ? "ok" : "crit", result(r.payload.score)) + sub(esc(r.record_no + " · " + r.payload.answers.recommend)), btn("open", "Open", { id: r.id })); }), "None yet.");
  }
  function modalOpen() { return !!document.querySelector("#modal-root .modal"); }
  function redraw() { if (typeof S !== "undefined" && S.ui.view === VIEW && typeof window.render === "function" && !modalOpen()) window.render(); }

  function openOne(id) {
    return call({ action: "head-get", id: id }).then(function (out) {
      var a = out.ask, wait = a.status === "Sent" || a.status === "Taken", up = /merit increase/i.test(a.payload.answers.recommend), body = paper(a, out.form, a.record_no);
      openModal({ title: "Evaluation: " + a.payload.forName, wide: true,
        body: '<div class="stack">' + (a.status === "Sent" ? '<div class="f"><label for="ev-note">To send it back, type what to correct</label><textarea id="ev-note" style="min-height:52px"></textarea></div>' : "") + pfWrap(body) + "</div>",
        foot: '<button type="button" class="btn" id="ev-no">Close</button>' + (up ? '<button type="button" class="btn" id="ev-up">Add to a salary increase list</button>' : "") + (a.status === "Sent" ? '<button type="button" class="btn" id="ev-back">Send back</button>' : "") + (wait ? '<button type="button" class="btn pri" id="ev-ok">File it on the 201</button>' : '<button type="button" class="btn" id="ev-pdf">Save as PDF</button><button type="button" class="btn pri" id="ev-print">Print</button>') });
      el("ev-no").onclick = function () { if (!st.busy) closeModal(); };
      if (el("ev-pdf")) el("ev-pdf").onclick = function () { savePDF(a.record_no, body); };
      if (el("ev-print")) el("ev-print").onclick = function () { printDoc(a.record_no, body); };
      if (up) el("ev-up").onclick = function () {
        if (!window.hrRaise.add(a.payload.forId, { by: a.person_name, remark: "Recommended for a merit increase in the evaluation" + (a.record_no ? " " + a.record_no : "") + ", average " + a.payload.score.average.toFixed(2) + "." })) { toast("This person has no 201 file on this screen. Refresh the page.", "err"); return; }
        closeModal(); window.go(window.hrRaise.VIEW);
      };
      var run = function (b, work, done) {
        if (st.busy) return;
        st.busy = true;
        var was = b.textContent, all = [].slice.call(b.parentNode.querySelectorAll("button"));
        all.forEach(function (x) { x.disabled = true; }); b.textContent = "Working…";
        work().then(function (r) { st.busy = false; closeModal(); toast(done(r), "ok"); return refresh().then(redraw); }, function (err) { st.busy = false; toast(err.message, "err"); b.textContent = was; all.forEach(function (x) { x.disabled = false; }); return refresh(); });
      };
      if (el("ev-back")) el("ev-back").onclick = function () { run(this, function () { return call({ action: "head-back", id: id, note: el("ev-note").value }); }, function () { return "Sent back to " + a.person_name + "."; }); };
      if (el("ev-ok")) el("ev-ok").onclick = function () { run(this, function () { return file(id); }, function (no) { return no + " is on the 201 of " + a.payload.forName + "."; }); };
    }).catch(function (err) { toast(err.message, "err"); });
  }

  function askNew() {
    var list = staff().sort(function (a, b) { return str(a.name).localeCompare(str(b.name)); }), y = Number(TODAY.slice(0, 4));
    var name = function (e) { return str(e.name) + (e.empNo ? " · ID " + e.empNo : " · no ID number") + (e.position ? " · " + e.position : ""); };
    var due = new Date(Date.parse(TODAY + "T00:00:00Z") + 7 * 86400000).toISOString().slice(0, 10);
    openModal({ title: "Ask for an evaluation", wide: true,
      body: '<div class="stack"><div class="f"><label for="ev-sup">Supervisor who answers</label><select id="ev-sup"><option value="">Choose one</option>' + list.map(function (e) { return '<option value="' + esc(e.id) + '">' + esc(name(e)) + "</option>"; }).join("") + '</select></div><div class="grid3"><div class="f"><label for="ev-from">Period from</label><input id="ev-from" type="date" value="' + y + '-01-01"></div><div class="f"><label for="ev-to">to</label><input id="ev-to" type="date" value="' + TODAY + '"></div><div class="f"><label for="ev-due">Needed by</label><input id="ev-due" type="date" min="' + TODAY + '" value="' + due + '"></div></div>'
        + '<div class="f"><label for="ev-find">People to evaluate</label><input id="ev-find" type="text" autocomplete="off" placeholder="Type a name or ID number to shorten the list"><div id="ev-list" style="max-height:230px;overflow:auto;border:1px solid var(--line2);border-radius:4px;margin-top:6px;padding:4px 8px">' + list.map(function (e) { return '<label data-n="' + esc(name(e).toLowerCase()) + '" style="display:flex;gap:8px;align-items:center;padding:4px 0;font-size:13px"><input type="checkbox" value="' + esc(e.id) + '" style="width:auto">' + esc(name(e)) + "</label>"; }).join("") + '</div><span class="hint" id="ev-count">Nobody ticked yet</span></div>'
        + '<div class="f"><label for="ev-ask">Note to the supervisor (optional)</label><textarea id="ev-ask" maxlength="600"></textarea></div></div>',
      foot: '<button type="button" class="btn" id="ev-no">Close</button><button type="button" class="btn pri" id="ev-send">Send to the supervisor</button>' });
    var ticked = function () { return [].slice.call(el("ev-list").querySelectorAll("input:checked")).map(function (x) { return x.value; }); };
    el("ev-find").oninput = function () { var w = this.value.toLowerCase().split(/\s+/); el("ev-list").querySelectorAll("label").forEach(function (l) { l.style.display = w.every(function (x) { return l.dataset.n.indexOf(x) >= 0; }) ? "flex" : "none"; }); };
    el("ev-list").onchange = function () { var n = ticked().length; el("ev-count").textContent = n ? n + " ticked" : "Nobody ticked yet"; };
    el("ev-no").onclick = closeModal;
    el("ev-send").onclick = function () {
      var b = this;
      b.disabled = true;
      call({ action: "eval-ask", supervisor: el("ev-sup").value, ids: ticked(), from: el("ev-from").value, to: el("ev-to").value, due: el("ev-due").value, note: el("ev-ask").value }).then(function (r) {
        closeModal();
        toast(!r.made ? "This supervisor was already asked for these people." : r.canSignIn ? "Sent. It is on the supervisor's page now." : "Sent, but this supervisor has no PIN for the staff site yet. Print a sign-in card under Staff Training.", r.made && r.canSignIn ? "ok" : "err");
        return refresh().then(redraw);
      }, function (err) { toast(err.message, "err"); b.disabled = false; });
    };
  }

  function onClick(t) {
    var a = t.dataset.eval, id = t.dataset.id;
    if (a === "reload") refresh().then(redraw);
    else if (a === "all") { st.all = !st.all; redraw(); }
    else if (a === "new") askNew();
    else if (a === "open") openOne(id);
    else if (a === "drop") askConfirm("Withdraw this evaluation?\nThe supervisor no longer sees it.", { yes: "Withdraw" }).then(function (ok) { if (ok) call({ action: "eval-drop", id: id }).then(function () { toast("Withdrawn.", "ok"); }, function (err) { toast(err.message, "err"); }).then(refresh).then(redraw); });
  }
  function ensureNav() {
    var nav = el("nav");
    if (!nav || typeof S === "undefined") return;
    var b = nav.querySelector('[data-nav="' + VIEW + '"]');
    if (!b) {
      b = document.createElement("button");
      b.type = "button";
      b.setAttribute("data-nav", VIEW);
      var before = nav.querySelector('[data-nav="coe"]');
      if (before) before.parentNode.insertBefore(b, before);
      else nav.appendChild(b);
      b.onclick = function () { window.go(VIEW); };
    }
    var n = rowsOf(["Sent", "Taken"]).length;
    b.className = "nav-i" + (S.ui.view === VIEW ? " on" : "");
    b.innerHTML = '<svg><use href="#i-check"/></svg><span>Evaluation Reports</span>' + (n ? '<span class="cnt">' + n + "</span>" : "");
  }
  function attach(host) {
    if (host.__hrEvalsAttached) return;
    host.__hrEvalsAttached = true;
    var nav = host.renderNav, drawn = host.render;
    if (typeof nav === "function") host.renderNav = function () { var out = nav.apply(this, arguments); ensureNav(); return out; };
    if (typeof drawn === "function") host.render = function () {
      if (typeof S !== "undefined" && S.ready && S.ui.view === VIEW) {
        host.renderNav();
        if (typeof host.setCrumb === "function") host.setCrumb("Evaluation Reports", "Asked from supervisors, answered and signed on the staff site");
        el("view").innerHTML = viewHtml();
        if (!st.here) { st.here = true; refresh().then(function () { redraw(); }); }
        return;
      }
      st.here = false;
      return drawn.apply(this, arguments);
    };
    document.addEventListener("click", function (ev) { var t = ev.target.closest && ev.target.closest("[data-eval]"); if (t) { ev.preventDefault(); onClick(t); } });
    var tries = 0, boot = setInterval(function () {
      tries += 1;
      if (typeof S !== "undefined" && S.ready) { clearInterval(boot); refresh().then(redraw); } else if (tries > 240) clearInterval(boot);
    }, 500);
    setInterval(function () { if (document.visibilityState === "visible" && typeof S !== "undefined" && S.ready && !st.busy) refresh().then(redraw); }, 3 * 60000);
  }

  return { VIEW: VIEW, attach: attach, paper: paper, state: st };
});
