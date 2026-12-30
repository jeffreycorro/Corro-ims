/**
 * Salary Increases: the recommendation, its approval and the new rate
 * (2026-12-30).
 *
 * Jeffrey, 30 Dec 2026: "How about where can make recommendations for salary
 * increase so that it's paperless approval already". Heads and engineers
 * recommend on the staff site (netlify/lib/heads.js), HR completes the list,
 * and it waits in the Approver tab like a COE: one approval puts Marian's and
 * Jeffrey's signatures on the form and the new rates on the 201 files.
 *
 * The form is one register entry (docreg, series SIR) with raise = {from,
 * lines}. A line keeps the rate it was made from. The new rate is one more
 * entry in employee.rates, dated from its start, with ref = the form's id, so
 * it is added once however often this runs. The server uses applyRaise too
 * (netlify/lib/hr-approve-action.js).
 *
 * Loaded by claude-shim.js after hr-asks.js and hr-approver.js.
 */
/* global S, TODAY, put, allocate, currentRate, fmtRate, openModal, closeModal, askConfirm, activeEmps, unadopted, flipName, longDate, empPosition, pfHead, pfTitle, pfWrap, pfControl, pfISO, pfNote, memoChain, printDoc, savePDF */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof window !== "undefined" && window && window.document) {
    window.hrRaise = api;
    var go = function () { try { api.attach(window); } catch (e) { /* the portal keeps working without it */ } };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
    else go();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var VIEW = "raises", API = "/.netlify/functions/staff", KEEP = "hrRaiseDraft";
  var st = { rows: null, error: "", draft: null, busy: false, all: false };

  function str(v) { return v == null ? "" : String(v); }
  function esc(s) { return str(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  /* everybody employed now, also those the attendance has not seen lately */
  function staff() { var out = unadopted().map(function (e) { return e.id; }); return activeEmps().filter(function (e) { return out.indexOf(e.id) < 0; }); }
  function el(id) { return document.getElementById(id); }
  function toast(m, k) { if (typeof window.toast === "function") window.toast(m, k); }
  function peso(n) { return "₱" + Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function num(v) { var n = Number(str(v).replace(/[₱,\s]/g, "")); return isFinite(n) ? Math.round(n * 100) / 100 : NaN; }
  function day(iso) {
    var d = new Date(str(iso).slice(0, 10) + "T00:00:00Z");
    return isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-PH", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
  }

  /* ---- the rules, also used by the server ---- */

  function per(type) { return type === "Monthly" ? "month" : type === "Hourly" ? "hour" : "day"; }
  function pay(rate, allowance, type) { return peso(rate) + " / " + per(type) + (Number(allowance) ? " + " + peso(allowance) + " allowance" : ""); }
  function lineText(l) { return l.name + (l.no ? " (" + l.no + ")" : "") + ": " + pay(l.old, l.oldAllowance, l.rateType) + " to " + pay(l.rate, l.allowance, l.rateType) + (l.remark ? ". " + l.remark : ""); }
  /* What the raise adds in a month, a daily rate counted as 26 days like the payroll does. */
  function monthly(l) {
    var up = Number(l.rate) - Number(l.old || 0), more = Number(l.allowance || 0) - Number(l.oldAllowance || 0);
    return (l.rateType === "Monthly" ? up : up * (l.rateType === "Hourly" ? 208 : 26)) + more;
  }
  function inForce(rates, today) {
    var best = null;
    (rates || []).forEach(function (r) { if (r && (!r.from || r.from <= today) && (!best || str(r.from) >= str(best.from))) best = r; });
    return best;
  }
  function withCurrent(e, today) {
    var now = inForce(e.rates, today);
    if (now) { e.dailyRate = now.rate; e.rateType = now.rateType; e.allowance = now.allowance || 0; }
    return e;
  }
  /* The 201 with this form's new rate on it, or null when there is nothing to add. */
  function applyRaise(emp, doc, today) {
    if (!emp || !doc || !doc.raise || doc.approverStatus !== "Approved" || doc.status === "Void") return null;
    var l = (doc.raise.lines || []).filter(function (x) { return x.empId === emp.id; })[0];
    var rates = (emp.rates || []).slice();
    if (!l || !(Number(l.rate) > 0) || rates.some(function (r) { return r && r.ref === doc.id; })) return null;
    if (!rates.length && Number(emp.dailyRate) > 0) rates.push({ rate: emp.dailyRate, rateType: emp.rateType || "Daily", allowance: emp.allowance || 0, from: emp.dateHired || "", source: "on the employee record", on: today });
    rates.push({ rate: Number(l.rate), rateType: l.rateType, allowance: Number(l.allowance) || 0, from: doc.raise.from, source: doc.no + ", approved by " + str(doc.approvedBy) + " " + str(doc.approvedOn), on: today, ref: doc.id });
    return withCurrent(Object.assign({}, emp, { rates: rates }), today);
  }
  /* A raise dated ahead starts on its day: the plain rate field, which many
     screens read, follows it then. */
  function startRaise(emp, today) {
    var now = inForce(emp && emp.rates, today);
    if (!now || !now.ref || (Number(emp.dailyRate) === Number(now.rate) && emp.rateType === now.rateType && Number(emp.allowance || 0) === Number(now.allowance || 0))) return null;
    return withCurrent(Object.assign({}, emp), today);
  }
  function months(hired, today) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(str(hired)) || hired > today) return null;
    return (Number(today.slice(0, 4)) - Number(hired.slice(0, 4))) * 12 + Number(today.slice(5, 7)) - Number(hired.slice(5, 7)) - (today.slice(8) < hired.slice(8) ? 1 : 0);
  }
  function served(n) { return n == null ? "" : n < 12 ? n + (n === 1 ? " month" : " months") : Math.floor(n / 12) + (n < 24 ? " year" : " years") + (n % 12 ? " " + (n % 12) + (n % 12 === 1 ? " month" : " months") : ""); }
  function problem(draft) {
    if (!draft.lines.length) return "Add at least one person.";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(str(draft.from))) return "Choose the date the new rates start.";
    for (var i = 0; i < draft.lines.length; i += 1) {
      var l = draft.lines[i];
      if (!(Number(l.rate) > 0)) return "Type the new rate of " + l.name + ".";
      if (!(Number(l.allowance) >= 0)) return "Check the allowance of " + l.name + ".";
      if (!(monthly(l) > 0)) return "The new pay of " + l.name + " is not higher than the pay now.";
      if (!str(l.remark).trim()) return "Type the reason for " + l.name + ".";
    }
    return "";
  }

  /* ---- the draft HR is making ---- */

  function newDraft() {
    var a = new Uint8Array(12);
    window.crypto.getRandomValues(a);
    return { id: "d_r" + Array.prototype.map.call(a, function (x) { return ("0" + x.toString(16)).slice(-2); }).join(""), from: TODAY, lines: [] };
  }
  function draft() {
    if (!st.draft) { try { st.draft = JSON.parse(window.sessionStorage.getItem(KEEP)); } catch (e) { st.draft = null; } }
    if (!st.draft || !st.draft.id || !Array.isArray(st.draft.lines)) st.draft = newDraft();
    return st.draft;
  }
  function keep() { try { window.sessionStorage.setItem(KEEP, JSON.stringify(st.draft)); } catch (e) { /* it stays on this screen */ } }
  function clearDraft() { st.draft = null; try { window.sessionStorage.removeItem(KEEP); } catch (e) { /* nothing kept */ } }
  function add(empId, more) {
    var e = S.employees[empId], d = draft();
    if (!e) return false;
    var l = d.lines.filter(function (x) { return x.empId === empId; })[0];
    if (!l) {
      var r = currentRate(e) || {};
      l = { empId: empId, no: str(e.empNo), name: str(flipName(e.name)), position: str(empPosition(e) || e.position), hired: str(e.dateHired), rateType: r.rateType || e.rateType || "Daily", old: Number(r.rate) || 0, oldAllowance: Number(r.allowance) || 0, rate: "", allowance: Number(r.allowance) || 0, remark: "", by: "", asks: [] };
      d.lines.push(l);
    }
    more = more || {};
    if (more.ask && l.asks.indexOf(more.ask) < 0) l.asks.push(more.ask);
    if (more.by && l.by.indexOf(more.by) < 0) l.by = [l.by, more.by].filter(Boolean).join(", ");
    if (more.remark && l.remark.indexOf(more.remark) < 0) l.remark = [l.remark, more.remark].filter(Boolean).join(" ");
    /* only when it is said for the same period the person is paid by */
    if (more.add > 0 && !l.rate && l.old && per(l.rateType) === more.per) l.rate = Math.round((l.old + more.add) * 100) / 100;
    keep();
    return true;
  }

  function call(body) {
    return fetch(API, { method: "POST", credentials: "include", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (!res.ok) throw new Error(str(j.error) || "The HR server said no (" + res.status + ").");
        return j;
      });
    });
  }
  function forms() { return Object.values(S.docreg || {}).filter(function (d) { return d && d.raise && d.seriesKey === "SIR"; }).sort(function (a, b) { return str(b.date).localeCompare(str(a.date)) || str(b.no).localeCompare(str(a.no)); }); }
  function waiting() { return (st.rows || []).filter(function (r) { return r.kind === "raise" && r.status === "Sent"; }); }
  function refresh() { return call({ action: "head-list" }).then(function (r) { st.rows = r.rows; st.error = ""; }, function (err) { st.error = err.message; }).then(ensureNav); }
  function saved(ok) { if (ok === false || (ok && ok.ok === false)) throw new Error("It did not save. Check the internet, then press it again."); }

  async function send() {
    var d = draft(), bad = problem(d);
    if (bad) throw new Error(bad);
    if (!S.docreg[d.id]) {
      var lines = d.lines.map(function (l) { return Object.assign({}, l, { rate: Number(l.rate), allowance: Number(l.allowance) || 0, remark: str(l.remark).trim(), months: months(l.hired, TODAY) }); });
      await allocate("SIR", { id: d.id, title: "Salary increase, " + (lines.length === 1 ? lines[0].name : lines.length + " people") + ", from " + day(d.from), empId: lines.length === 1 ? lines[0].empId : "", module: "raise", refId: d.id, status: "Issued", date: TODAY, tags: ["salary increase"],
        approverStatus: "For approval", approvalLabel: "Evaluated — for approval", evaluatedBy: S.settings.hrHead || "HR", evaluatedAt: new Date().toISOString(), raise: { from: d.from, lines: lines } });
    }
    var rec = S.docreg[d.id];
    /* the screen has it; make sure everybody else does too */
    if (S.db) {
      var snap = await S.db.doc("docreg/" + d.id).get(), got = snap && (typeof snap.data === "function" ? snap.data() : snap.data);
      if (!got || !got.raise) saved(await put("docreg", d.id, rec));
    }
    clearDraft();
    await tell();
    return rec.no;
  }
  /* Tells each recommendation which form it is on. Runs again on the next refresh if it stops. */
  async function tell() {
    var on = {};
    forms().forEach(function (d) { d.raise.lines.forEach(function (l) { (l.asks || []).forEach(function (id) { if (d.status !== "Void") on[id] = d; }); }); });
    for (const r of waiting()) if (on[r.id]) { try { await call({ action: "raise-filed", id: r.id, recId: on[r.id].id, no: on[r.id].no }); r.status = "Filed"; } catch (e) { /* next time */ } }
  }

  /* The approved rates on the 201 files. */
  async function finish(id) {
    var d = S.docreg[id];
    if (!d || !d.raise || d.raise.appliedOn || d.approverStatus !== "Approved" || d.status === "Void") return;
    for (const l of d.raise.lines) {
      var next = applyRaise(S.employees[l.empId], d, TODAY);
      if (next) saved(await put("employees", l.empId, next));
    }
    d = S.docreg[id];
    saved(await put("docreg", id, Object.assign({}, d, { raise: Object.assign({}, d.raise, { appliedOn: TODAY }) })));
  }
  async function catchUp() {
    for (const d of forms()) if (d.approverStatus === "Approved" && !d.raise.appliedOn) { try { await finish(d.id); } catch (e) { /* the list says so */ } }
    for (const e of Object.values(S.employees)) { var next = startRaise(e, TODAY); if (next) await put("employees", e.id, next); }
    await tell();
  }

  /* ---- the printed form ---- */

  function paper(d) {
    var ls = d.raise.lines, cell = 'style="padding:4px 5px;border:1px solid #000;vertical-align:top', money = function (r, a) { return esc(peso(r)) + (Number(a) ? '<div style="font-size:8.5px">+ ' + esc(peso(a)) + " allow.</div>" : ""); };
    var th = function (t, w) { return "<th " + cell + ";font-size:9.5px;text-align:center" + (w ? ";width:" + w : "") + '">' + t + "</th>"; };
    return pfHead() + pfTitle("RECOMMENDATION FOR SALARY RATE INCREASE") + pfControl(d.no, "Date: " + longDate(d.date), !d.no)
      + pfNote("The employees listed here are recommended for a salary rate increase, for their work and their contribution to the company. The new rates take effect on <b>" + esc(longDate(d.raise.from)) + "</b>.")
      + '<table style="width:100%;border-collapse:collapse;font-size:10.5px"><thead><tr>' + th("No.", "24px") + th("Name of employee") + th("Emp. no.", "44px") + th("Designation", "15%") + th("Current rate", "13%") + th("New rate", "13%") + th("Employed", "10%") + th("Remarks", "24%") + "</tr></thead><tbody>"
      + ls.map(function (l, i) {
        return '<tr class="pf-keep"><td ' + cell + ';text-align:center">' + (i + 1) + "</td><td " + cell + '"><b>' + esc(l.name) + "</b></td><td " + cell + ';text-align:center">' + esc(l.no) + "</td><td " + cell + '">' + esc(l.position) + "</td><td " + cell + ';text-align:right">' + money(l.old, l.oldAllowance) + '<div style="font-size:8.5px">a ' + per(l.rateType) + "</div></td><td " + cell + ';text-align:right"><b>' + money(l.rate, l.allowance) + '</b><div style="font-size:8.5px">a ' + per(l.rateType) + "</div></td><td " + cell + '">' + esc(served(l.months)) + "</td><td " + cell + '">' + esc(l.remark) + (l.by ? '<div style="font-size:8.5px">Recommended by ' + esc(l.by) + "</div>" : "") + "</td></tr>";
      }).join("") + "</tbody></table>"
      + memoChain([["Prepared by:", S.settings.hrHead || "", "HR Dept. Head"], ["Approved by:", S.settings.adminHead || "", S.settings.adminTitle || "Administrative Head / Corp. Secretary"], ["Noted by:", S.settings.president || "", S.settings.presidentTitle || "CEO"]])
      + pfISO("raise");
  }
  function open(d) {
    if (!d || !d.raise) return;
    var show = function () {
      var body = paper(d);
      openModal({ title: "Salary increase: " + (d.no || ""), wide: true, body: pfWrap(body), foot: '<button type="button" class="btn" id="sir-pdf">Save as PDF</button><button type="button" class="btn pri" id="sir-print">Print</button>' });
      el("sir-pdf").onclick = function () { savePDF(d.no, body); };
      el("sir-print").onclick = function () { printDoc(d.no, body); };
    };
    if (window.hrApprover && window.hrApprover.withDocSigs) window.hrApprover.withDocSigs(window, d, null, show);
    else show();
  }

  /* ---- the screen ---- */

  function btn(a, t, o) { o = o || {}; return '<button type="button" class="btn sm' + (o.pri ? " pri" : "") + '" data-raise="' + a + '"' + (o.id != null ? ' data-id="' + esc(o.id) + '"' : "") + ">" + t + "</button>"; }
  function pill(k, t) { return '<span class="pill ' + k + '">' + esc(t) + "</span>"; }
  function sect(t, more) { return '<div class="sect-h"><h2>' + t + '</h2><span class="rule"></span>' + (more || "") + "</div>"; }
  function sub(t) { return '<div class="lbl" style="text-transform:none;letter-spacing:0">' + t + "</div>"; }
  function table(head, rows, none) { return '<div class="card">' + (rows.length ? '<div class="tw"><table><thead><tr>' + head.map(function (h) { return "<th>" + h + "</th>"; }).join("") + "</tr></thead><tbody>" + rows.join("") + "</tbody></table></div>" : '<div class="empty">' + none + "</div>") + "</div>"; }
  function total(d) {
    var sum = d.lines.reduce(function (n, l) { return n + (Number(l.rate) > 0 ? monthly(l) : 0); }, 0);
    return "Adds about <b>" + peso(sum) + "</b> a month (a daily rate counted as 26 days).";
  }
  function statusOf(d) {
    if (d.status === "Void") return pill("mut", "Withdrawn");
    if (d.approverStatus === "Approved") return d.raise.appliedOn ? pill("ok", "Approved, rates saved") : pill("warn", "Approved, rates not saved yet") + " " + btn("finish", "Save the rates", { id: d.id });
    if (d.approverStatus === "Rejected") return pill("crit", "Not approved") + (d.approverNote ? sub(esc(d.approverNote)) : "");
    return pill("warn", "Waiting for approval");
  }
  function viewHtml() {
    var d = draft(), used = {}, list = forms(), inp = "width:100%;min-width:84px;padding:5px 7px;border:1px solid var(--line2);border-radius:4px;background:var(--surface)";
    d.lines.forEach(function (l) { l.asks.forEach(function (id) { used[id] = 1; }); });
    var h = st.error ? '<div class="note" style="border-left-color:var(--crit)">' + esc(st.error) + "</div>" : "";
    h += sect("Recommended by heads and engineers", btn("reload", "Refresh")) + table(["Who", "Reason", "From", ""], waiting().map(function (r) {
      var p = r.payload;
      return '<tr><td class="nm">' + esc(p.forName) + sub(esc([p.forNo ? "ID " + p.forNo : "", p.forPosition].filter(Boolean).join(" · "))) + '</td><td style="white-space:pre-wrap;overflow-wrap:anywhere;max-width:420px">' + esc(p.reason) + (p.add ? sub("Suggested: " + peso(p.add) + " more a " + esc(p.per)) : "") + "</td><td>" + esc(r.person_name) + sub(esc(day(p.sentOn))) + '</td><td style="white-space:nowrap">' + (used[r.id] ? pill("acc", "On the list below") : btn("take", "Add to the list", { pri: 1, id: r.id }) + " " + btn("back", "Send back", { id: r.id })) + "</td></tr>";
    }), "Nothing new. Who may recommend is ticked under Staff Training, Sign-in cards.");
    h += sect("New list") + '<div class="card"><div class="card-b"><div class="grid2"><div class="f"><label for="sir-add">Add a person</label><select id="sir-add"><option value="">Choose from the 201 files</option>'
      + staff().sort(function (a, b) { return str(a.name).localeCompare(str(b.name)); }).map(function (e) { return '<option value="' + esc(e.id) + '">' + esc(personLabel(e)) + "</option>"; }).join("") + '</select></div><div class="f"><label for="sir-from">New rates start on</label><input id="sir-from" type="date" value="' + esc(d.from) + '"></div></div></div>'
      + (d.lines.length ? '<div class="tw"><table><thead><tr><th>Who</th><th>Rate now</th><th>New rate</th><th>New allowance</th><th>Reason</th><th></th></tr></thead><tbody>' + d.lines.map(function (l, i) {
        var f = function (k, extra) { return '<input data-sir="' + k + '" data-i="' + i + '" value="' + esc(l[k]) + '" aria-label="' + { rate: "New rate", allowance: "New allowance", remark: "Reason" }[k] + ", " + esc(l.name) + '" style="' + inp + '"' + extra + ">"; };
        return '<tr><td class="nm">' + esc(l.name) + sub(esc([l.no ? "ID " + l.no : "", l.position, served(months(l.hired, TODAY))].filter(Boolean).join(" · "))) + (l.by ? sub("Recommended by " + esc(l.by)) : "") + '</td><td class="mono">' + (l.old ? esc(pay(l.old, l.oldAllowance, l.rateType)) : '<span class="lbl">no rate on file</span>') + "</td><td>" + f("rate", ' inputmode="decimal"') + sub("a " + per(l.rateType)) + "</td><td>" + f("allowance", ' inputmode="decimal"') + '</td><td style="min-width:200px">' + f("remark", ' maxlength="300"') + "</td><td>" + btn("drop", "Remove", { id: i }) + "</td></tr>";
      }).join("") + '</tbody></table></div><div class="card-b" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;justify-content:space-between"><span id="sir-total">' + total(d) + "</span><span>" + btn("clear", "Clear the list") + " " + btn("send", "Send for approval", { pri: 1 }) + "</span></div>" : '<div class="empty">Add people, or take them from the recommendations above.</div>') + "</div>";
    h += sect("Sent", list.length > 20 ? btn("all", st.all ? "Show the last 20" : "Show all " + list.length) : "") + table(["No.", "People", "Starts", "Status", ""], (st.all ? list : list.slice(0, 20)).map(function (x) {
      var names = x.raise.lines.map(function (l) { return l.name; });
      return '<tr><td class="mono">' + esc(x.no) + sub(esc(day(x.date))) + "</td><td>" + esc(names.slice(0, 4).join(", ") + (names.length > 4 ? " and " + (names.length - 4) + " more" : "")) + "</td><td>" + esc(day(x.raise.from)) + "</td><td>" + statusOf(x) + '</td><td style="white-space:nowrap">' + btn("open", "Open", { id: x.id }) + (x.status !== "Void" && x.approverStatus === "For approval" ? " " + btn("void", "Withdraw", { id: x.id }) : "") + (x.approverStatus === "Rejected" || x.status === "Void" ? " " + btn("again", "Use again", { id: x.id }) : "") + "</td></tr>";
    }), "None yet.");
    return h;
  }
  function personLabel(e) { return str(e.name) + (e.empNo ? " · ID " + e.empNo : " · no ID number"); }
  function modalOpen() { return !!document.querySelector("#modal-root .modal"); }
  function typing() { var a = document.activeElement; return !!(a && a.closest && a.closest("#view") && /INPUT|TEXTAREA/.test(a.tagName)); }
  function redraw(always) { if (typeof S !== "undefined" && S.ui.view === VIEW && typeof window.render === "function" && !modalOpen() && (always || !typing())) window.render(); }

  function job(run, done) {
    if (st.busy) return;
    st.busy = true;
    run().then(function (r) { st.busy = false; if (done) toast(done(r), "ok"); return refresh(); }, function (err) { st.busy = false; toast(err.message, "err"); }).then(function () { redraw(true); });
  }
  function onClick(t) {
    var a = t.dataset.raise, id = t.dataset.id, d = S.docreg[id], r = (st.rows || []).filter(function (x) { return x.id === id; })[0];
    if (a === "reload") refresh().then(function () { redraw(true); });
    else if (a === "all") { st.all = !st.all; redraw(true); }
    else if (a === "open") open(d);
    else if (a === "take") { if (!add(r.payload.forId, { ask: r.id, by: r.person_name, remark: r.payload.reason, add: r.payload.add, per: r.payload.per })) toast("This person has no 201 file on this screen. Refresh the page.", "err"); redraw(true); }
    else if (a === "drop") { draft().lines.splice(Number(id), 1); keep(); redraw(true); }
    else if (a === "clear") askConfirm("Clear this list?\nThe recommendations stay above.", { yes: "Clear it" }).then(function (ok) { if (ok) { clearDraft(); redraw(true); } });
    else if (a === "finish") job(function () { return finish(id); }, function () { return "The new rates are saved."; });
    else if (a === "again") { clearDraft(); d.raise.lines.forEach(function (l) { if (add(l.empId, { remark: l.remark, by: l.by })) { var x = draft().lines.filter(function (y) { return y.empId === l.empId; })[0]; x.rate = l.rate; x.allowance = l.allowance; } }); draft().from = d.raise.from; keep(); redraw(true); }
    else if (a === "void") askConfirm("Withdraw " + d.no + "?\nIt leaves the approval list. No rate has changed.", { yes: "Withdraw" }).then(function (ok) {
      if (ok) job(async function () { var now = S.docreg[id]; if (now.approverStatus !== "For approval") throw new Error("This one was already decided."); saved(await put("docreg", id, Object.assign({}, now, { status: "Void" }))); }, function () { return d.no + " is withdrawn."; });
    });
    else if (a === "send") {
      var bad = problem(draft());
      if (bad) { toast(bad, "err"); return; }
      askConfirm("Send this list for approval?\n" + draft().lines.map(lineText).join("\n") + "\nThe rates change only when it is approved.", { yes: "Send for approval", danger: false }).then(function (ok) { if (ok) job(send, function (no) { return no + " is waiting for approval."; }); });
    } else if (a === "back") {
      openModal({ title: "Send back: " + r.payload.forName, body: '<div class="f"><label for="sir-note">Reason, for ' + esc(r.person_name) + '</label><textarea id="sir-note"></textarea></div>', foot: '<button type="button" class="btn" id="sir-no">Close</button><button type="button" class="btn pri" id="sir-ok">Send back</button>' });
      el("sir-no").onclick = closeModal;
      el("sir-ok").onclick = function () { call({ action: "head-back", id: id, note: el("sir-note").value }).then(function () { closeModal(); toast("Sent back.", "ok"); return refresh().then(function () { redraw(true); }); }, function (err) { toast(err.message, "err"); }); };
    }
  }

  function ensureNav() {
    var nav = el("nav");
    if (!nav || typeof S === "undefined") return;
    var b = nav.querySelector('[data-nav="' + VIEW + '"]');
    if (!b) {
      b = document.createElement("button");
      b.type = "button";
      b.setAttribute("data-nav", VIEW);
      var before = nav.querySelector('[data-nav="salaries"]');
      if (before) before.parentNode.insertBefore(b, before);
      else nav.appendChild(b);
      b.onclick = function () { window.go(VIEW); };
    }
    var n = waiting().length;
    b.className = "nav-i" + (S.ui.view === VIEW ? " on" : "");
    b.innerHTML = '<svg><use href="#i-peso"/></svg><span>Salary Increases</span>' + (n ? '<span class="cnt">' + n + "</span>" : "");
  }
  function attach(host) {
    if (host.__hrRaiseAttached) return;
    host.__hrRaiseAttached = true;
    var nav = host.renderNav, drawn = host.render;
    if (typeof nav === "function") host.renderNav = function () { var out = nav.apply(this, arguments); ensureNav(); return out; };
    if (typeof drawn === "function") host.render = function () {
      if (typeof S !== "undefined" && S.ready && S.ui.view === VIEW) {
        host.renderNav();
        if (typeof host.setCrumb === "function") host.setCrumb("Salary Increases", "Recommended, approved, then saved on the 201 with its start date");
        el("view").innerHTML = viewHtml();
        if (!st.here) { st.here = true; refresh().then(function () { redraw(); }); }
        return;
      }
      st.here = false;
      return drawn.apply(this, arguments);
    };
    document.addEventListener("click", function (ev) { var t = ev.target.closest && ev.target.closest("[data-raise]"); if (t) { ev.preventDefault(); onClick(t); } });
    document.addEventListener("input", function (ev) {
      var t = ev.target;
      if (t.dataset && t.dataset.sir) {
        var l = draft().lines[t.dataset.i], k = t.dataset.sir;
        l[k] = k === "remark" ? t.value : t.value.trim() === "" ? "" : num(t.value);
        keep();
        if (el("sir-total")) el("sir-total").innerHTML = total(draft());
      } else if (t.id === "sir-from") { draft().from = t.value; keep(); }
      else if (t.id === "sir-add" && t.value) { add(t.value); redraw(true); }
    });
    var tries = 0, boot = setInterval(function () {
      tries += 1;
      if (typeof S !== "undefined" && S.ready) { clearInterval(boot); refresh().then(catchUp).then(function () { redraw(); }, function () {}); } else if (tries > 240) clearInterval(boot);
    }, 500);
    setInterval(function () { if (document.visibilityState === "visible" && typeof S !== "undefined" && S.ready && !st.busy) refresh().then(catchUp).then(function () { redraw(); }, function () {}); }, 3 * 60000);
  }

  return { VIEW: VIEW, add: add, applyRaise: applyRaise, attach: attach, finish: finish, lineText: lineText, monthly: monthly, months: months, open: open, problem: problem, served: served, startRaise: startRaise, state: st };
});
