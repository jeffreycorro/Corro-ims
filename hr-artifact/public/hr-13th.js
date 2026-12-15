/**
 * 13th Month Pay (2026-12-15c). Jeffrey, 15 Dec 2026, sending the Final
 * Computation PDF: "this is the 13th month how can we put this in the portal
 * and approve" ... "Yes, build it".
 *
 * The Final Computation (basic pay Jan 1 – Dec 15 ÷ 12, each amount rounded up
 * to the nearest ₱10, Cath's sheet beside it) is one document, meta/
 * thirteenth-<year>, loaded once from the PDF. HR checks it here, picks how
 * each person is paid (Cash, BDO or another bank, as on a payroll) and presses
 * Submit for approval. That files one Request for Disbursement (payKind
 * "13th", id 13th|<year>) through hr-disburse.js, so it waits in Jeffrey's
 * Approver tab and on the approval connector like a payroll's RFD. His
 * approval signs the RFD; the Final Computation and the slips print his
 * signature only once that RFD is approved.
 *
 * No deductions: 13th month pay up to ₱90,000 is tax-exempt and carries no
 * SSS, PhilHealth or Pag-IBIG, so each person's net is the amount.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.hr13th = api;
  if (typeof window !== "undefined" && window) {
    window.hr13th = api;
    if (typeof document !== "undefined") {
      var go = function () { try { api.attach(window); } catch (e) { /* the portal still works */ } };
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
      else go();
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var VIEW = "thirteenth";
  var YEAR = 2026;
  var DOC_COLL = "meta";
  var FOR_APPROVAL = "For approval";
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  function str(v) { return v == null ? "" : String(v); }
  function esc(s) {
    return str(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function cents(n) { var x = Number(n); return isFinite(x) ? Math.round(x * 100) : 0; }
  function money(n) {
    var c = cents(n);
    var neg = c < 0;
    c = Math.abs(c);
    var whole = String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return (neg ? "-" : "") + whole + "." + String(c % 100).padStart(2, "0");
  }
  function peso(n) { return "₱" + money(n); }
  function docId(year) { return "thirteenth-" + (year || YEAR); }
  function runId(year) { return "13th|" + (year || YEAR); }

  function bindStore(host) {
    var a = host && host.hrApprover;
    if (a && typeof a.bindStore === "function") return a.bindStore(host);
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
    var st = S.ui.t13 || (S.ui.t13 = { loaded: false, loading: false, error: "", doc: null, dirty: false, busy: false });
    return st;
  }
  function disb(host) {
    return (host && host.hrDisburse) || (typeof globalThis !== "undefined" && globalThis.hrDisburse) || null;
  }
  function toast(host, msg, kind) { if (host && typeof host.toast === "function") host.toast(msg, kind); }
  function rerender(host) { if (host && typeof host.render === "function") host.render(); }
  function settingsOf(S) { return (S && S.settings) || {}; }
  function preparerOf(S) { return str(settingsOf(S).payrollBy || "Catherine A. Largo"); }
  function approverOf(S) { var st = settingsOf(S); return str(st.signatory || st.president || "Jeffrey James M. Corro"); }

  function rfdOf(S, doc) {
    var id = (doc && doc.runId) || runId(doc && doc.year);
    return (S && S.rfds && S.rfds[id]) || null;
  }
  /* The request carries the state once it is filed: Draft, For approval, Approved */
  function statusOf(doc, rfd) {
    if (rfd && str(rfd.status) === "Approved") return "Approved";
    if (rfd && str(rfd.status) === FOR_APPROVAL) return FOR_APPROVAL;
    return "Draft";
  }
  function rowsOf(doc) { return (doc && Array.isArray(doc.rows) ? doc.rows : []).filter(function (r) { return r && r.empId; }); }

  /* How each person was paid on their latest approved payroll request: the
     201 holds no pay method for most people, and the office is paid by BDO
     (RFD2026-002: 22 of 23), the site in cash. */
  function lastPaid(S) {
    var out = {};
    var rfds = Object.keys((S && S.rfds) || {}).map(function (k) { return S.rfds[k]; }).filter(function (r) {
      return r && str(r.status) === "Approved" && str(r.payKind).toLowerCase() !== "13th" && Array.isArray(r.payees);
    }).sort(function (a, b) { return str(b.to || b.approvedAt).localeCompare(str(a.to || a.approvedAt)); });
    rfds.forEach(function (r) {
      r.payees.forEach(function (p) {
        if (!p || !p.empId || out[p.empId]) return;
        var m = str(p.method).toLowerCase();
        if (m !== "cash" && m !== "bdo" && m !== "other") return;
        out[p.empId] = { payMethod: m, payBank: m === "other" ? str(p.bank) : "", rfdNo: str(r.no) };
      });
    });
    return out;
  }
  /* Each person as a payroll line: the amount is gross and net, nothing deducted;
     how it is paid: what HR picked here, else as on their last payroll, else their 201 */
  function linesOf(host, S, doc) {
    var d = disb(host);
    var last = lastPaid(S);
    return rowsOf(doc).map(function (r) {
      var L = { empId: r.empId, empNo: str(r.empNo), name: str(r.name), gross: Number(r.amount) || 0, ded: 0, net: Number(r.amount) || 0 };
      var emp = (S.employees && S.employees[r.empId]) || {};
      var saved = (doc.lines && doc.lines[r.empId]) || null;
      var from = "";
      if (!saved && last[r.empId]) { saved = { payMethod: last[r.empId].payMethod, payBank: last[r.empId].payBank }; from = last[r.empId].rfdNo; }
      L = d && typeof d.applyLine === "function" ? d.applyLine(L, emp, saved) : L;
      if (from) L.payFrom = from;
      return L;
    });
  }
  function totalsOf(doc) {
    var out = { Site: { n: 0, amount: 0, cath: 0, basic: 0 }, Office: { n: 0, amount: 0, cath: 0, basic: 0 }, all: { n: 0, amount: 0, cath: 0, basic: 0 } };
    rowsOf(doc).forEach(function (r) {
      var sec = r.section === "Office" ? "Office" : "Site";
      [out[sec], out.all].forEach(function (t) {
        t.n += 1;
        t.amount += cents(r.amount);
        t.cath += cents(r.cath13);
        t.basic += cents(r.total);
      });
    });
    ["Site", "Office", "all"].forEach(function (k) {
      out[k].amount /= 100; out[k].cath /= 100; out[k].basic /= 100;
    });
    return out;
  }
  /* Admin or Labor, by the payroll's own rule (hr-project-pay.js payCostType): laborers and trades on site are Labor;
     the office staff and any day on the office are Admin. Left out when that rule is not loaded. */
  function costOf(r, emp, site) {
    if (r.section === "Office" || site === "CORCONDEV Office") return "admin";
    try { if (typeof payCostType === "function") return payCostType({ position: emp.position }); } catch (e) { /* not in the portal */ }
    return "";
  }
  /* Each person's project on the request: their 201 project, the office for office staff */
  function splitOf(S, doc) {
    var split = {};
    rowsOf(doc).forEach(function (r) {
      var emp = (S.employees && S.employees[r.empId]) || {};
      var site = str(emp.project).trim() || (r.section === "Office" ? "CORCONDEV Office" : "Unassigned");
      var amount = Number(r.amount) || 0;
      var part = { site: site, days: 0, net: amount, gross: amount };
      var cost = costOf(r, emp, site);
      if (cost) part.cost = cost;
      split[r.empId] = [part];
    });
    return split;
  }
  function runOf(doc) {
    var year = doc.year || YEAR;
    return { id: doc.runId || runId(year), kind: "13th", from: year + "-01-01", to: str(doc.cutoff) || year + "-12-15", lines: doc.lines || {} };
  }

  /* ---- loading and saving the computation ---- */
  function dbOf(host, S) { return (S && S.db) || (host && host.S && host.S.db) || null; }
  function load(host) {
    var S = bindStore(host);
    var st = state(S);
    var db = dbOf(host, S);
    if (!db) { st.loaded = true; st.error = "The shared store is not connected. Reload the portal."; rerender(host); return Promise.resolve(null); }
    st.loading = true;
    st.error = "";
    rerender(host);
    return db.doc(DOC_COLL + "/" + docId()).get().then(function (snap) {
      var data = snap && (typeof snap.data === "function" ? snap.data() : snap.data);
      st.doc = snap && snap.exists !== false && data ? JSON.parse(JSON.stringify(data)) : null;
      st.loaded = true;
      st.loading = false;
      st.dirty = false;
      rerender(host);
      return st.doc;
    }, function (err) {
      st.loaded = true;
      st.loading = false;
      st.error = "Could not load the 13th month computation: " + str(err && err.message);
      rerender(host);
      return null;
    });
  }
  function saveDoc(host, S, doc) {
    var db = dbOf(host, S);
    if (!db) return Promise.reject(new Error("The shared store is not connected. Reload the portal."));
    doc.updatedAt = new Date().toISOString();
    return db.doc(DOC_COLL + "/" + docId(doc.year)).set(doc);
  }
  function putRfd(host, S, plan) {
    if (!plan || !plan.ok) return Promise.reject(new Error((plan && plan.error) || "The request was not made."));
    if (plan.frozen || plan.skipped || !plan.rfd) return Promise.resolve(plan.rfd || null);
    S.rfds = S.rfds || {};
    S.series = S.series || {};
    var put = typeof host.put === "function" ? host.put : null;
    if (!put) return Promise.reject(new Error("Saving is not available on this screen."));
    return Promise.resolve(put("rfds", plan.rfd.id, plan.rfd)).then(function (ok) {
      if (ok === false) throw new Error("The request did not save to the shared store.");
      if (plan.series) return put("series", "RFD", plan.series);
      return true;
    }).then(function () { return plan.rfd; });
  }
  function syncRfd(host, S, doc, mode) {
    var d = disb(host);
    if (!d || typeof d.sync !== "function") return Promise.reject(new Error("The disbursement form is not loaded. Reload the portal."));
    var plan = d.sync(S, runOf(doc), linesOf(host, S, doc), { mode: mode, now: new Date().toISOString(), split: splitOf(S, doc) });
    return putRfd(host, S, plan);
  }

  function save(host) {
    var S = bindStore(host);
    var st = state(S);
    var doc = st.doc;
    if (!doc || st.busy) return Promise.resolve(false);
    if (statusOf(doc, rfdOf(S, doc)) !== "Draft") { toast(host, "Take it back first: it is waiting for approval or approved.", "err"); return Promise.resolve(false); }
    st.busy = true;
    return syncRfd(host, S, doc, "save").then(function () {
      doc.savedBy = preparerOf(S);
      doc.savedAt = new Date().toISOString();
      return saveDoc(host, S, doc);
    }).then(function () {
      st.busy = false;
      st.dirty = false;
      toast(host, "Saved.", "ok");
      rerender(host);
      return true;
    }, function (err) {
      st.busy = false;
      toast(host, str(err && err.message) || "Not saved.", "err");
      rerender(host);
      return false;
    });
  }

  function submit(host) {
    var S = bindStore(host);
    var st = state(S);
    var doc = st.doc;
    if (!doc || st.busy) return Promise.resolve(false);
    var status = statusOf(doc, rfdOf(S, doc));
    if (status !== "Draft") { toast(host, "It is already " + (status === "Approved" ? "approved." : "waiting for approval."), "err"); return Promise.resolve(false); }
    var rows = rowsOf(doc);
    if (!rows.length) { toast(host, "Nobody is on the computation.", "err"); return Promise.resolve(false); }
    var missing = rows.filter(function (r) { return !(S.employees && S.employees[r.empId]); });
    if (missing.length) { toast(host, "Not in the 201: " + missing.map(function (r) { return r.name; }).join(", ") + ". Fix them before submitting.", "err"); return Promise.resolve(false); }
    st.busy = true;
    rerender(host);
    return syncRfd(host, S, doc, "finalize").then(function (rfd) {
      doc.submittedBy = preparerOf(S);
      doc.submittedAt = new Date().toISOString();
      doc.rfdNo = (rfd && rfd.no) || doc.rfdNo || "";
      return saveDoc(host, S, doc).then(function () { return rfd; });
    }).then(function (rfd) {
      st.busy = false;
      st.dirty = false;
      toast(host, "Submitted: " + ((rfd && rfd.no) || "the request") + " waits in the Approver tab for " + approverOf(S) + ".", "ok");
      rerender(host);
      return true;
    }, function (err) {
      st.busy = false;
      toast(host, str(err && err.message) || "Not submitted.", "err");
      rerender(host);
      return false;
    });
  }

  function takeBack(host) {
    var S = bindStore(host);
    var st = state(S);
    var doc = st.doc;
    if (!doc || st.busy) return Promise.resolve(false);
    if (statusOf(doc, rfdOf(S, doc)) !== FOR_APPROVAL) return Promise.resolve(false);
    st.busy = true;
    return syncRfd(host, S, doc, "return").then(function () {
      doc.takenBackAt = new Date().toISOString();
      return saveDoc(host, S, doc);
    }).then(function () {
      st.busy = false;
      toast(host, "Taken back. Change what you need, then submit again.", "ok");
      rerender(host);
      return true;
    }, function (err) {
      st.busy = false;
      toast(host, str(err && err.message) || "Not taken back.", "err");
      rerender(host);
      return false;
    });
  }

  /* ---- the screen ---- */
  function payCell(L, editable) {
    var m = L.payMethod || "cash";
    if (!editable) {
      var label = m === "bdo" ? "BDO (ATM)" : m === "other" ? (L.payBank || "Other bank") : "Cash";
      return esc(label) + (m !== "cash" && cents(L.payCashAmt) ? '<div class="hint">cash ' + esc(peso(L.payCashAmt)) + "</div>" : "");
    }
    var opt = function (v, t) { return '<option value="' + v + '"' + (m === v ? " selected" : "") + ">" + t + "</option>"; };
    var h = '<select data-t13-pay="' + esc(L.empId) + '">' + opt("cash", "Cash") + opt("bdo", "BDO (ATM)") + opt("other", "Other bank") + "</select>";
    if (m === "other") h += '<div style="margin-top:4px"><input data-t13-bank="' + esc(L.empId) + '" value="' + esc(L.payBank || "") + '" placeholder="Bank" style="width:110px"></div>';
    if (m !== "cash") h += '<div style="margin-top:4px"><input data-t13-cash="' + esc(L.empId) + '" inputmode="decimal" value="' + (L.payCash == null ? "" : esc(L.payCash)) + '" placeholder="Part in cash" style="width:110px"></div>';
    if (L.payFrom) h += '<div class="hint">as on ' + esc(L.payFrom) + "</div>";
    return h;
  }
  function monthsTable(r) {
    var cell = function (v) { return v == null || v === "" ? "" : esc(money(v)); };
    var head = MONTHS.map(function (m) { return "<th>" + m + "</th>"; }).join("");
    var ours = MONTHS.map(function (_, i) { return '<td class="num">' + cell(r.months && r.months[i]) + "</td>"; }).join("");
    var cath = MONTHS.map(function (_, i) { return '<td class="num">' + cell(r.cathMonths && r.cathMonths[i]) + "</td>"; }).join("");
    return '<div class="tbl-wrap" style="margin-top:6px"><table class="tbl" style="font-size:11px"><thead><tr><th></th>' + head + "<th>Total</th></tr></thead><tbody>"
      + "<tr><td>Payroll</td>" + ours + '<td class="num"><b>' + cell(r.total) + "</b></td></tr>"
      + "<tr><td>Cath</td>" + cath + '<td class="num">' + cell(r.cathTotal) + "</td></tr></tbody></table></div>";
  }
  /* The PDF spelling is shown only where it is really different from the 201
     (not for a missing middle initial or JR.) */
  function nameParts(n) {
    var u = str(n).normalize ? str(n).normalize("NFD").replace(/[\u0300-\u036f]/g, "") : str(n);
    u = u.toUpperCase().replace(/[^A-Z, ]/g, " ");
    var i = u.indexOf(",");
    var last = (i < 0 ? u : u.slice(0, i)).replace(/\s+/g, " ").trim();
    var first = (i < 0 ? "" : u.slice(i + 1)).split(/[\s,]+/).filter(function (w) { return w.length > 1 && !/^(JR|SR|II|III|IV)$/.test(w); });
    return { last: last, first: first };
  }
  function nameDiffers(pdfName, name) {
    if (!str(pdfName).trim()) return false;
    var a = nameParts(pdfName), b = nameParts(name);
    if (a.last !== b.last) return true;
    return a.first.some(function (w) { return b.first.indexOf(w) < 0; });
  }
  function sectionTable(rows, lines, editable, title, t) {
    var byId = {};
    lines.forEach(function (L) { byId[L.empId] = L; });
    var body = rows.map(function (r) {
      var L = byId[r.empId] || { empId: r.empId, payMethod: "cash" };
      var diff = (Number(r.amount) || 0) - (Number(r.cath13) || 0);
      return "<tr><td>" + esc(r.no) + '</td><td class="nm">' + esc(r.name) + (r.empNo ? ' <span class="hint">· ' + esc(r.empNo) + "</span>" : "")
        + (nameDiffers(r.pdfName, r.name) ? '<div class="hint">on the PDF as ' + esc(r.pdfName) + "</div>" : "")
        + '<details><summary class="hint" style="cursor:pointer">months</summary>' + monthsTable(r) + "</details></td>"
        + '<td class="num">' + esc(money(r.total)) + '</td><td class="num">' + esc(money(r.div12)) + '</td><td class="num"><b>' + esc(money(r.amount)) + "</b></td>"
        + '<td class="num">' + esc(money(r.cath13)) + '</td><td class="num"' + (diff < 0 ? ' style="color:var(--crit,#a33)"' : "") + ">" + esc(money(diff)) + "</td>"
        + "<td>" + payCell(L, editable) + "</td></tr>";
    }).join("");
    return '<h4 style="margin:16px 0 6px">' + esc(title) + ' <span class="hint" style="font-weight:400">· ' + t.n + " people · " + esc(peso(t.amount)) + "</span></h4>"
      + '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>No.</th><th>Name</th><th class="num">Basic pay Jan 1 – cut-off</th><th class="num">÷ 12</th><th class="num">13th month</th><th class="num">Cath\'s</th><th class="num">Difference</th><th>Paid by</th></tr></thead><tbody>'
      + body + '<tr><td></td><td><b>Total</b></td><td class="num"><b>' + esc(money(t.basic)) + '</b></td><td></td><td class="num"><b>' + esc(money(t.amount)) + '</b></td><td class="num">' + esc(money(t.cath)) + '</td><td class="num">' + esc(money(t.amount - t.cath)) + "</td><td></td></tr>"
      + "</tbody></table></div>";
  }
  function tile(v, k, sub) {
    return '<div class="kpi" style="min-width:150px;padding:10px 12px;border:1px solid var(--line,#ddd);border-radius:8px"><div class="hint">' + esc(k) + '</div><div style="font-size:18px;font-weight:700">' + esc(v) + "</div>" + (sub ? '<div class="hint">' + esc(sub) + "</div>" : "") + "</div>";
  }
  /* "Dec 15, 2026 10:30 AM" in Manila. An approval time is written without a
     zone (hr-approver isoNow, the approver's own clock): it is read as is. */
  function whenText(iso) {
    var s = str(iso).trim();
    var parts = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(s);
    if (!parts) return s;
    var y = +parts[1], mo = +parts[2] - 1, da = +parts[3], h = parts[4] == null ? null : +parts[4], mi = parts[5] == null ? 0 : +parts[5];
    if (/(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
      var d = new Date(s);
      if (!isNaN(d.getTime())) {
        var m = new Date(d.getTime() + 8 * 3600000);
        y = m.getUTCFullYear(); mo = m.getUTCMonth(); da = m.getUTCDate(); h = m.getUTCHours(); mi = m.getUTCMinutes();
      }
    }
    var day = MONTHS[mo] + " " + da + ", " + y;
    if (h == null) return day;
    return day + " " + ((h % 12) || 12) + ":" + String(mi).padStart(2, "0") + (h < 12 ? " AM" : " PM");
  }

  function viewHtml(host, S) {
    var st = state(S);
    var h = '<div class="card"><div class="card-h"><h3>13th Month Pay ' + YEAR + '</h3><span class="sub">Final Computation · basic pay only · ÷ 12 · rounded up to ₱10</span></div><div class="card-b">';
    if (st.error) return h + '<div style="color:var(--crit,#a33)">' + esc(st.error) + "</div></div></div>";
    if (!st.loaded || st.loading) return h + "Loading…</div></div>";
    var doc = st.doc;
    if (!doc || !rowsOf(doc).length) return h + "The " + YEAR + " Final Computation is not in the portal yet.</div></div>";
    var rfd = rfdOf(S, doc);
    var status = statusOf(doc, rfd);
    var editable = status === "Draft";
    var lines = linesOf(host, S, doc);
    var t = totalsOf(doc);
    var d = disb(host);
    var pay = d && typeof d.totals === "function" ? d.totals(lines) : { cash: t.all.amount, bdo: 0, other: 0 };
    var pill = status === "Approved" ? '<span class="pill ok">approved</span>' : status === FOR_APPROVAL ? '<span class="pill warn">for approval</span>' : '<span class="pill mut">draft</span>';
    var line = "";
    if (status === "Approved") {
      line = "Approved by " + esc(rfd.approvedBy || approverOf(S)) + (rfd.approvedAt ? ", " + esc(whenText(rfd.approvedAt)) : "") + " · " + esc(rfd.no || "")
        + (rfd.approvedPdfLink ? ' · <a href="' + esc(rfd.approvedPdfLink) + '" target="_blank" rel="noopener">Open the signed request</a>' : "")
        + ". Send the signed request to Disbursement to release.";
    } else if (status === FOR_APPROVAL) {
      line = esc(rfd.no || "The request") + " waits in the Approver tab for " + esc(approverOf(S)) + (doc.submittedBy ? " · submitted by " + esc(doc.submittedBy) + (doc.submittedAt ? ", " + esc(whenText(doc.submittedAt)) : "") : "") + ".";
    } else {
      line = "Check the amounts and how each person is paid, then submit. Nothing is paid until " + esc(approverOf(S)) + " approves the request.";
    }
    h += '<div class="note" style="margin-bottom:12px">' + pill + " " + line + "</div>";
    h += '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px">'
      + tile(peso(t.all.amount), "13th month, " + t.all.n + " people", "Cath's sheet " + peso(t.all.cath))
      + tile(peso(t.Site.amount), "Site, " + t.Site.n + " people")
      + tile(peso(t.Office.amount), "Office, " + t.Office.n + " people")
      + tile(peso(pay.cash), "In cash", "BDO " + peso(pay.bdo) + (cents(pay.other) ? " · other banks " + peso(pay.other) : ""))
      + "</div>";
    if (Array.isArray(doc.basis) && doc.basis.length) {
      h += '<details style="margin-bottom:10px"><summary style="cursor:pointer">How it is computed</summary><ul style="margin:6px 0 0 18px;padding:0">'
        + doc.basis.map(function (b) { return "<li>" + esc(b) + "</li>"; }).join("") + "</ul></details>";
    }
    var actions = [];
    if (editable) {
      actions.push('<button class="btn sm" data-t13-save' + (st.busy ? " disabled" : "") + ">Save</button>");
      actions.push('<button class="btn sm pri" data-t13-submit' + (st.busy ? " disabled" : "") + ">Submit for approval</button>");
    } else if (status === FOR_APPROVAL) {
      actions.push('<button class="btn sm" data-t13-back' + (st.busy ? " disabled" : "") + ">Take back to change</button>");
    }
    actions.push('<button class="btn sm" data-t13-print>Print the Final Computation</button>');
    actions.push('<button class="btn sm" data-t13-slips>Print the slips (4 a page)</button>');
    h += '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' + actions.join(" ") + (st.dirty ? '<span class="hint">Not saved yet.</span>' : "") + "</div>";
    var rows = rowsOf(doc);
    h += sectionTable(rows.filter(function (r) { return r.section !== "Office"; }), lines, editable, "Site", t.Site);
    h += sectionTable(rows.filter(function (r) { return r.section === "Office"; }), lines, editable, "Office", t.Office);
    h += '<p class="hint" style="margin-top:10px">No deductions: 13th month pay up to ₱90,000 is tax-exempt and carries no SSS, PhilHealth or Pag-IBIG. People who left this year are paid theirs with their final pay, so they are not on this list.</p>';
    return h + "</div></div>";
  }

  /* ---- printing ---- */
  function signOff(S, doc, rfd) {
    var approved = rfd && str(rfd.status) === "Approved";
    var sig = approved && rfd.pdfIncludesSignature ? str(rfd.signatureStamp).trim() : "";
    var img = sig ? '<img src="' + esc(sig) + '" alt="E-signature of ' + esc(rfd.approvedBy || approverOf(S)) + '" style="max-height:42px;max-width:180px">' : "";
    var prep = doc.submittedBy || preparerOf(S);
    return '<table style="width:100%;margin-top:22px;border-collapse:collapse;font-size:11px"><tr>'
      + '<td style="width:33%;padding:4px 10px">Prepared by:</td><td style="width:33%;padding:4px 10px">Checked by:</td><td style="width:34%;padding:4px 10px">Approved by:</td></tr><tr>'
      + '<td style="height:46px;padding:0 10px;vertical-align:bottom;border-bottom:1px solid #000"></td><td style="padding:0 10px;vertical-align:bottom;border-bottom:1px solid #000"></td>'
      + '<td style="padding:0 10px;vertical-align:bottom;border-bottom:1px solid #000">' + img + "</td></tr><tr>"
      + '<td style="padding:4px 10px"><b>' + esc(prep) + '</b><br>' + (doc.submittedAt ? esc(whenText(doc.submittedAt)) : "") + '</td><td style="padding:4px 10px"></td>'
      + '<td style="padding:4px 10px"><b>' + esc(approved ? rfd.approvedBy || approverOf(S) : approverOf(S)) + "</b><br>President"
      + (approved ? "<br>Approved " + esc(whenText(rfd.approvedAt || rfd.approvedOn)) + " · " + esc(rfd.no || "") : "") + "</td></tr></table>";
  }
  function computationHtml(S, doc, rfd, head) {
    var t = totalsOf(doc);
    var status = statusOf(doc, rfd);
    var css = '<style>@page{size:A4 landscape;margin:10mm}.t13 table.g{width:100%;border-collapse:collapse;font-size:8.5px}.t13 table.g th,.t13 table.g td{border:1px solid #999;padding:2px 3px}'
      + ".t13 .num{text-align:right;white-space:nowrap}.t13 tr.ours td{background:#e6f3f8;color:#145a73}.t13 h2{font-size:15px;margin:10px 0 4px;color:#1f7fa0}</style>";
    var h = css + '<div class="t13">' + (head || "");
    h += "<h2>13th Month Pay " + esc(doc.year || YEAR) + " · Final Computation</h2>";
    h += '<div style="font-size:11px">' + (status === "Approved" ? "<b>APPROVED</b> · " + esc(rfd.no || "") : status === FOR_APPROVAL ? "For approval · " + esc((rfd && rfd.no) || "") + " · the approver's signature is not on this copy yet" : "Draft · not yet submitted") + "</div>";
    h += '<table class="g" style="width:auto;margin:8px 0;font-size:11px"><thead><tr><th></th><th>Employees</th><th>Cath\'s computation</th><th>Final Computation</th></tr></thead><tbody>'
      + ["Site", "Office"].map(function (k) { return "<tr><td>" + k + '</td><td class="num">' + t[k].n + '</td><td class="num">' + esc(peso(t[k].cath)) + '</td><td class="num">' + esc(peso(t[k].amount)) + "</td></tr>"; }).join("")
      + '<tr><td><b>Grand total</b></td><td class="num"><b>' + t.all.n + '</b></td><td class="num"><b>' + esc(peso(t.all.cath)) + '</b></td><td class="num"><b>' + esc(peso(t.all.amount)) + "</b></td></tr></tbody></table>";
    if (Array.isArray(doc.basis) && doc.basis.length) h += '<ul style="font-size:9.5px;margin:4px 0 0 16px;padding:0">' + doc.basis.map(function (b) { return "<li>" + esc(b) + "</li>"; }).join("") + "</ul>";
    ["Site", "Office"].forEach(function (sec) {
      var rows = rowsOf(doc).filter(function (r) { return (r.section === "Office" ? "Office" : "Site") === sec; });
      if (!rows.length) return;
      h += '<h2 style="page-break-before:always">' + sec + " (" + rows.length + " employees)</h2>";
      h += '<table class="g"><thead><tr><th>No.</th><th>Name</th>' + MONTHS.map(function (m) { return "<th>" + m + "</th>"; }).join("") + '<th>Total</th><th>13th month (total ÷ 12)</th><th>Final</th></tr></thead><tbody>';
      rows.forEach(function (r) {
        var cell = function (v) { return '<td class="num">' + (v == null || v === "" ? "" : esc(money(v))) + "</td>"; };
        h += "<tr><td>" + esc(r.no) + "</td><td>" + esc(r.pdfName || r.name) + " · Cath</td>" + MONTHS.map(function (_, i) { return cell(r.cathMonths && r.cathMonths[i]); }).join("") + cell(r.cathTotal) + cell(r.cath13) + "<td></td></tr>";
        h += '<tr class="ours"><td></td><td>' + esc(r.name) + (r.empNo ? " · " + esc(r.empNo) : "") + "</td>" + MONTHS.map(function (_, i) { return cell(r.months && r.months[i]); }).join("") + cell(r.total) + cell(r.div12) + '<td class="num"><b>' + esc(money(r.amount)) + "</b></td></tr>";
      });
      h += '<tr><td></td><td><b>Total</b></td>' + MONTHS.map(function () { return "<td></td>"; }).join("") + '<td class="num"><b>' + esc(money(t[sec].basic)) + '</b></td><td class="num">' + esc(money(t[sec].cath)) + ' (Cath)</td><td class="num"><b>' + esc(money(t[sec].amount)) + "</b></td></tr>";
      h += "</tbody></table>";
    });
    h += signOff(S, doc, rfd);
    return h + "</div>";
  }
  function slipsHtml(S, doc, rfd, lines) {
    var byId = {};
    lines.forEach(function (L) { byId[L.empId] = L; });
    var approved = rfd && str(rfd.status) === "Approved";
    var css = "<style>@page{size:A4 portrait;margin:8mm}.t13s{display:grid;grid-template-columns:1fr 1fr;gap:6mm}.t13s .slip{border:1px solid #000;padding:8px 10px;font-size:10.5px;page-break-inside:avoid;min-height:128mm;box-sizing:border-box}"
      + ".t13s .slip h4{margin:0;font-size:11px}.t13s .slip table{width:100%;border-collapse:collapse;margin-top:6px}.t13s .slip td{padding:2px 0}.t13s .num{text-align:right}</style>";
    var cards = rowsOf(doc).map(function (r) {
      var L = byId[r.empId] || {};
      var m = L.payMethod === "bdo" ? "BDO (ATM)" : L.payMethod === "other" ? (L.payBank || "Other bank") : "Cash";
      if (L.payMethod && L.payMethod !== "cash" && cents(L.payCashAmt)) m += " (cash " + peso(L.payCashAmt) + ")";
      return '<div class="slip"><h4>CORRO CONST. DEVELOPMENT AND TRADE CORPORATION</h4><div>13TH MONTH PAY ' + esc(doc.year || YEAR) + "</div>"
        + "<table><tr><td>Name</td><td><b>" + esc(r.name) + "</b></td></tr><tr><td>Employee no.</td><td>" + esc(r.empNo || "—") + "</td></tr><tr><td>Group</td><td>" + esc(r.section) + "</td></tr></table>"
        + "<table><tr><td>Basic pay, Jan 1 – " + esc(str(doc.cutoffText) || "Dec 15") + '</td><td class="num">' + esc(peso(r.total)) + "</td></tr>"
        + '<tr><td>÷ 12</td><td class="num">' + esc(peso(r.div12)) + "</td></tr>"
        + '<tr><td><b>13th month pay</b> (rounded up to ₱10)</td><td class="num"><b>' + esc(peso(r.amount)) + "</b></td></tr>"
        + '<tr><td>Deductions</td><td class="num">' + esc(peso(0)) + "</td></tr>"
        + '<tr><td><b>Net pay</b></td><td class="num"><b>' + esc(peso(r.amount)) + "</b></td></tr>"
        + "<tr><td>Paid by</td><td class=\"num\">" + esc(m) + "</td></tr></table>"
        + '<div style="margin-top:6px">' + (approved ? "Approved · " + esc(rfd.no || "") : "Not yet approved") + "</div>"
        + '<div style="margin-top:14px">I received the amount above as my 13th month pay for ' + esc(doc.year || YEAR) + ".</div>"
        + '<table style="margin-top:22px"><tr><td style="border-top:1px solid #000;width:58%">Signature over printed name</td><td style="width:6%"></td><td style="border-top:1px solid #000">Date</td></tr></table></div>';
    }).join("");
    return css + '<div class="t13s">' + cards + "</div>";
  }
  function printComputation(host) {
    var S = bindStore(host);
    var st = state(S);
    if (!st.doc) return false;
    if (typeof host.printDoc !== "function") { toast(host, "Printing is not available on this screen.", "err"); return false; }
    var head = typeof host.pfHead === "function" ? host.pfHead() : "";
    return host.printDoc("13th Month " + (st.doc.year || YEAR), computationHtml(S, st.doc, rfdOf(S, st.doc), head));
  }
  function printSlips(host) {
    var S = bindStore(host);
    var st = state(S);
    if (!st.doc) return false;
    if (typeof host.printDoc !== "function") { toast(host, "Printing is not available on this screen.", "err"); return false; }
    return host.printDoc("13th Month slips " + (st.doc.year || YEAR), slipsHtml(S, st.doc, rfdOf(S, st.doc), linesOf(host, S, st.doc)));
  }

  /* ---- what HR changes on screen ---- */
  function setPay(host, empId, field, value) {
    var S = bindStore(host);
    var st = state(S);
    var doc = st.doc;
    if (!doc || statusOf(doc, rfdOf(S, doc)) !== "Draft") return false;
    doc.lines = doc.lines || {};
    var L = doc.lines[empId] || (doc.lines[empId] = {});
    if (field === "method") L.payMethod = str(value);
    else if (field === "bank") L.payBank = str(value);
    else if (field === "cash") {
      var raw = str(value).trim();
      L.payCash = raw === "" ? null : (parseFloat(raw.replace(/,/g, "")) || 0);
    }
    L.payTouched = true;
    st.dirty = true;
    return true;
  }

  function ensureNav(host) {
    var doc = host.document;
    var nav = doc && doc.getElementById && doc.getElementById("nav");
    if (!nav) return;
    var S = bindStore(host);
    var btn = nav.querySelector('[data-nav="' + VIEW + '"]');
    if (!btn) {
      btn = doc.createElement("button");
      btn.type = "button";
      btn.setAttribute("data-nav", VIEW);
      var after = nav.querySelector('[data-nav="paymaker"]') || nav.querySelector('[data-nav="payroll"]');
      if (after && after.parentNode) after.parentNode.insertBefore(btn, after.nextSibling);
      else nav.appendChild(btn);
    }
    var st = state(S);
    var waiting = st.doc && statusOf(st.doc, rfdOf(S, st.doc)) === FOR_APPROVAL;
    btn.className = "nav-i" + (S.ui && S.ui.view === VIEW ? " on" : "");
    btn.innerHTML = '<svg><use href="#i-doc"/></svg><span>13th Month</span>' + (waiting ? '<span class="cnt">1</span>' : "");
  }

  function bindClicks(host) {
    if (host.__hr13thClicks) return;
    host.__hr13thClicks = true;
    var doc = host.document;
    doc.addEventListener("click", function (ev) {
      var t = ev.target && ev.target.closest ? ev.target.closest("[data-t13-save],[data-t13-submit],[data-t13-back],[data-t13-print],[data-t13-slips]") : null;
      if (!t || t.disabled) return;
      if (t.hasAttribute("data-t13-save")) save(host);
      else if (t.hasAttribute("data-t13-submit")) submit(host);
      else if (t.hasAttribute("data-t13-back")) takeBack(host);
      else if (t.hasAttribute("data-t13-print")) printComputation(host);
      else if (t.hasAttribute("data-t13-slips")) printSlips(host);
    });
    doc.addEventListener("change", function (ev) {
      var t = ev.target;
      if (!t || !t.getAttribute) return;
      var id;
      if ((id = t.getAttribute("data-t13-pay"))) { if (setPay(host, id, "method", t.value)) rerender(host); }
      else if ((id = t.getAttribute("data-t13-bank"))) { if (setPay(host, id, "bank", t.value)) rerender(host); }
      else if ((id = t.getAttribute("data-t13-cash"))) { if (setPay(host, id, "cash", t.value)) rerender(host); }
    });
  }

  function attach(host) {
    host = host || (typeof window !== "undefined" ? window : null);
    if (!host || host.__hr13thAttached) return apiObj;
    if (typeof host.renderNav === "function" && !host.renderNav._hr13th) {
      var origNav = host.renderNav;
      host.renderNav = function () {
        var out = origNav.apply(this, arguments);
        try { ensureNav(host); } catch (e) { /* nav still drawn */ }
        return out;
      };
      host.renderNav._hr13th = true;
    }
    if (typeof host.go === "function" && !host.go._hr13th) {
      var origGo = host.go;
      host.go = function (view) {
        if (view === VIEW) {
          var S = bindStore(host);
          S.ui = S.ui || {};
          S.ui.view = VIEW;
          if (typeof host.scrollTo === "function") host.scrollTo(0, 0);
          var st = state(S);
          if (!st.dirty) load(host);
          else rerender(host);
          return;
        }
        return origGo.apply(this, arguments);
      };
      host.go._hr13th = true;
    }
    if (typeof host.render === "function" && !host.render._hr13th) {
      var origRender = host.render;
      host.render = function () {
        var S = bindStore(host);
        if (S.ui && S.ui.view === VIEW) {
          if (typeof host.renderNav === "function") host.renderNav();
          if (typeof host.setCrumb === "function") host.setCrumb("13th Month", "Payroll");
          var view = host.document.getElementById("view");
          if (view) {
            try { view.innerHTML = viewHtml(host, S); }
            catch (err) { view.innerHTML = '<div class="card"><div class="card-b">The 13th month screen did not draw: ' + esc(err && err.message) + "</div></div>"; }
          }
          return;
        }
        return origRender.apply(this, arguments);
      };
      host.render._hr13th = true;
    }
    bindClicks(host);
    try { ensureNav(host); } catch (e) { /* drawn on the next renderNav */ }
    host.__hr13thAttached = true;
    apiObj.attached = true;
    return apiObj;
  }

  var apiObj = {
    attached: false,
    attach: attach,
    VIEW: VIEW,
    docId: docId,
    runId: runId,
    statusOf: statusOf,
    linesOf: linesOf,
    lastPaid: lastPaid,
    nameDiffers: nameDiffers,
    totalsOf: totalsOf,
    splitOf: splitOf,
    runOf: runOf,
    load: load,
    save: save,
    submit: submit,
    takeBack: takeBack,
    setPay: setPay,
    viewHtml: viewHtml,
    computationHtml: computationHtml,
    slipsHtml: slipsHtml,
    money: money,
  };
  return apiObj;
});
