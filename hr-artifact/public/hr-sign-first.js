/**
 * No print or PDF before Jeffrey signs (2027-01-02).
 *
 * Jeffrey, 2 Jan 2027: "When making memos , nte , and any certificate , let Hr
 * make it it portal and i will just sign it via e-signature . Goal is i should
 * sign online before letting them print if needed to be printed."
 *
 * hr-approver.js SIGN_FIRST lists the papers. hr-doc-approval.js sets, while
 * one is drawn, whether he has signed it. This file:
 *   - puts a mark in the head of an unsigned paper, and refuses to print or
 *     save anything that carries the mark (also the browser's own Print);
 *   - takes Print and Save as PDF off the window and says why;
 *   - gives Jeffrey Sign and Return in that window once the Approver is open;
 *   - lists on HR's pages what is with him, returned, or ready to print.
 *
 * Loaded by claude-shim.js after hr-doc-approval.js.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.hrSignFirst = api;
  if (typeof window !== "undefined" && window) {
    window.hrSignFirst = api;
    var go = function () {
      try { api.attach(window); } catch (e) { /* the page keeps working without it */ }
    };
    if (typeof document !== "undefined" && document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
    else go();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var MARK = "hr-unsigned";
  var READY_DAYS = 7;
  /* what each HR page lists */
  var PAGES = {
    viewMemos: ["CM"],
    viewNTE: ["NTE", "NOD"],
    viewWriteups: ["WW"],
    viewDiscipline: ["DM", "NTE", "NOD", "WW"],
    viewCOE: ["COE"],
    viewContracts: ["CON"],
  };

  function str(v) { return v == null ? "" : String(v); }
  function esc(s) {
    return str(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; });
  }
  function appr(host) {
    return (host && host.hrApprover) || (typeof globalThis !== "undefined" && globalThis.hrApprover) || null;
  }
  function store(host) { return appr(host).bindStore(host); }
  function win() { return typeof window !== "undefined" ? window : null; }

  /* waiting, returned, changed, ready, or "" for a paper outside this flow */
  function stateOf(S, rec, a) {
    if (!rec || !a || !a.signsFirst(rec.seriesKey) || rec.status === "Void" || rec.status === "Superseded") return "";
    if (rec.approverStatus === a.FOR_APPROVAL) return "waiting";
    if (rec.approverStatus === "Rejected") return "returned";
    if (rec.approverStatus === "Approved" && rec.pdfIncludesSignature) return a.paperChanged(S, rec) ? "changed" : "ready";
    return "";
  }

  var LABEL = {
    waiting: ["warn", "With Jeffrey to sign"],
    returned: ["crit", "Returned"],
    changed: ["crit", "Changed after signing"],
    ready: ["ok", "Signed, ready to print"],
  };
  function pillFor(state) {
    return state ? '<span class="pill ' + LABEL[state][0] + '">' + LABEL[state][1] + "</span>" : "";
  }
  function pill(rec) {
    var host = win();
    var a = appr(host);
    return rec && a ? pillFor(stateOf(store(host), rec, a)) : "";
  }

  /* "leaves" or "advances" while one of those forms is drawn on the screen */
  function requestNow(host) {
    return { leave: "leaves", ca: "advances" }[host.__hrStampKind] || "";
  }

  /* is the paper being drawn now one that he has not signed? */
  function unsignedNow(host) {
    var a = appr(host);
    var sigs = host.__hrDocSigs;
    if (requestNow(host)) return a.requestLocked(host.__hrDocRec);
    if (/-file$/.test(str(host.__hrStampKind))) return false; /* the form the employee's signature goes on */
    return !!(sigs && !sigs.approved && a && a.signsFirst(host.__hrDocSeries));
  }

  function blocked(body) {
    return str(body).indexOf('class="' + MARK + '"') >= 0;
  }

  var REFUSE = "Not signed yet. You can print or save this after Jeffrey signs it online.";

  function wrapPrint(host, name) {
    if (typeof host[name] !== "function" || host[name]._hrSignFirst) return;
    var orig = host[name];
    host[name] = function (no, body) {
      var what = body;
      if (!what && host.document) {
        var el = host.document.querySelector(".modal .pf") || host.document.querySelector(".modal .doc");
        what = el ? el.innerHTML : "";
      }
      if (blocked(what)) {
        if (typeof host.toast === "function") host.toast(REFUSE, "err");
        return name === "savePDF" ? Promise.resolve(null) : false;
      }
      return orig.apply(this, arguments);
    };
    host[name]._hrSignFirst = true;
  }

  /* The other papers are sent from the window that writes them. */
  function canSend(rec) {
    return !!(rec && rec.id && (rec.seriesKey === "DM" || rec.seriesKey === "CON") && (!rec.status || rec.status === "Draft") && !rec.approverStatus);
  }

  function requestNote(host, rec, coll) {
    var a = appr(host);
    var kept = (store(host)[coll] || {})[rec.id];
    var ids = ' data-sf-kind="' + (coll === "leaves" ? "leave" : "ca") + '"';
    if (rec.status === a.FOR_APPROVAL) {
      var when = a.whenText(rec.evaluatedAt);
      return (a.isApproverUnlocked()
        ? '<button type="button" class="btn sm pri" data-sf-sign="' + esc(rec.id) + '"' + ids + '>Sign</button> '
          + '<button type="button" class="btn sm" data-sf-return="' + esc(rec.id) + '"' + ids + ">Do not approve</button> "
        : "<b>With Jeffrey to sign.</b> Print and Save as PDF open once he has signed. ")
        + (when ? '<span class="lbl" style="text-transform:none;letter-spacing:0">Requested ' + esc(when) + "</span>" : "");
    }
    if (/^(Disapproved|Cancelled)$/.test(str(rec.status))) return "<b>" + esc(rec.status) + ".</b> This form does not print.";
    return "<b>Not signed yet.</b> The employee signs first, then Jeffrey. Print and Save as PDF open after that. "
      + (kept && kept.no && host.hrEmpSign ? '<button type="button" class="btn sm pri" data-sf-emp="' + esc(rec.id) + '" data-sf-coll="' + coll + '">Employee signs here</button>' : "Save the form first.");
  }

  function noteHtml(host, rec, sigs) {
    var a = appr(host);
    if (requestNow(host)) return requestNote(host, rec || {}, requestNow(host));
    var when = rec && a.whenText(rec.requestedAt || rec.evaluatedAt);
    var boss = a.isApproverUnlocked() && rec;
    var id = rec ? esc(rec.id) : "";
    if (sigs.changed) {
      return "<b>Changed after Jeffrey signed it.</b> His signature is for the earlier wording. "
        + '<button type="button" class="btn sm pri" data-sf-again="' + id + '">Send again</button>';
    }
    if (rec && rec.approverStatus === "Rejected") {
      return "<b>Returned by Jeffrey.</b> " + (rec.approverNote ? "“" + esc(rec.approverNote) + "” " : "")
        + "Correct it, then send it again. "
        + '<button type="button" class="btn sm pri" data-sf-again="' + id + '">Send again</button>';
    }
    if (rec && rec.approverStatus === a.FOR_APPROVAL) {
      return (boss
        ? '<button type="button" class="btn sm pri" data-sf-sign="' + id + '">Sign</button> '
          + '<button type="button" class="btn sm" data-sf-return="' + id + '">Return to HR</button> '
        : "<b>With Jeffrey to sign.</b> Print and Save as PDF open once he has signed. ")
        + (when ? '<span class="lbl" style="text-transform:none;letter-spacing:0">Requested ' + esc(when) + (rec.requestedBy ? " by " + esc(rec.requestedBy) : "") + "</span>" : "");
    }
    if (rec && rec.approverStatus === "Approved") return "<b>Signed on the iPad.</b> Print it from the signing panel in this window.";
    if (rec && rec.status === "Void") return "<b>Void.</b> This number is cancelled.";
    return "<b>Draft.</b> Check it, then send it to Jeffrey. Print and Save as PDF open once he has signed."
      + (canSend(rec) ? ' <button type="button" class="btn sm pri" data-sf-send="' + id + '">Send to Jeffrey to sign</button>' : "");
  }

  /* On a phone the whole width of the paper is shown, so Jeffrey can read it
     before signing. The page gauge still measures it at full size. */
  function fitPhone(host) {
    var d = host.document;
    var page = d && d.getElementById && d.getElementById("pf-page");
    if (!page || !page.parentNode || !(host.innerWidth <= 720)) return;
    page.style.display = "none";
    var room = page.parentNode.clientWidth - 20;
    page.style.display = "";
    page.style.width = "186mm";
    page.style.maxWidth = "none";
    page.style.zoom = "";
    var full = page.offsetWidth;
    if (room > 100 && full > room) page.style.zoom = String(room / full);
  }
  function wrapMeasure(host) {
    if (typeof host.pfMeasure !== "function" || host.pfMeasure._hrSignFirst) return;
    var orig = host.pfMeasure;
    host.pfMeasure = function () {
      var page = host.document && host.document.getElementById("pf-page");
      var z = page && page.style.zoom;
      if (z) page.style.zoom = "";
      try { return orig.apply(this, arguments); } finally { if (z) page.style.zoom = z; }
    };
    host.pfMeasure._hrSignFirst = true;
  }

  /* openModal is called while the paper is drawn, so its state is known here */
  function wrapModal(host) {
    if (typeof host.openModal !== "function" || host.openModal._hrSignFirst) return;
    var orig = host.openModal;
    host.openModal = function (o) {
      var lock = unsignedNow(host) && /class="pf-sheet/.test(str(o && o.body));
      if (lock) {
        o = Object.assign({}, o, {
          body: '<div class="note" data-sf-note="1" style="border-left-color:var(--warn);margin-bottom:12px">'
            + noteHtml(host, host.__hrDocRec, host.__hrDocSigs) + "</div>" + o.body,
        });
      }
      var out = orig.call(this, o);
      if (lock && host.document && host.document.querySelectorAll) {
        Array.prototype.forEach.call(host.document.querySelectorAll(".modal-f button[id]"), function (b) {
          if (/-(print2?|html|pdf|txt)$/.test(b.id)) b.style.display = "none";
        });
      }
      if (requestNow(host) || (host.__hrDocSigs && appr(host).SIGN_FIRST[host.__hrDocSeries])) fitPhone(host);
      return out;
    };
    ["_hrApprover", "_orig"].forEach(function (k) { if (orig[k]) host.openModal[k] = orig[k]; });
    host.openModal._hrSignFirst = true;
  }

  function wrapHead(host) {
    if (typeof host.pfHead !== "function" || host.pfHead._hrSignFirst) return;
    var orig = host.pfHead;
    host.pfHead = function () {
      var html = orig.apply(this, arguments);
      return unsignedNow(host) ? html + '<span class="' + MARK + '" hidden></span>' : html;
    };
    host.pfHead._hrApprover = orig._hrApprover;
    host.pfHead._hrSignFirst = true;
  }

  function listHtml(host, series) {
    var a = appr(host);
    var S = store(host);
    var since = new Date(Date.now() - READY_DAYS * 86400000).toISOString().slice(0, 10);
    var order = { returned: 0, changed: 1, waiting: 2, ready: 3 };
    var rows = Object.keys(S.docreg || {}).map(function (k) { return S.docreg[k]; }).filter(function (d) {
      return d && series.indexOf(d.seriesKey) >= 0;
    }).map(function (d) { return { d: d, state: stateOf(S, d, a) }; }).filter(function (r) {
      return r.state && (r.state !== "ready" || str(r.d.approvedOn) >= since);
    }).sort(function (x, y) {
      return order[x.state] - order[y.state] || str(y.d.requestedAt || y.d.date).localeCompare(str(x.d.requestedAt || x.d.date));
    });
    if (!rows.length) return "";
    return '<div class="card" data-sf-list="1" style="margin-bottom:14px"><div class="card-h"><h3>For Jeffrey’s signature</h3>'
      + '<span class="lbl">print after he signs</span></div><div class="tw"><table><thead><tr>'
      + "<th>Number</th><th>Paper</th><th>Requested</th><th>Status</th><th></th></tr></thead><tbody>"
      + rows.map(function (r) {
        var d = r.d;
        var e = (S.employees || {})[d.empId];
        return '<tr><td class="mono"><b>' + esc(d.no) + '</b></td><td class="nm">' + esc(d.title || a.APPROVAL_SERIES[d.seriesKey])
          + (e && str(d.title).indexOf(e.name) < 0 ? '<div class="lbl" style="text-transform:none;letter-spacing:0">' + esc(e.name) + "</div>" : "")
          + "</td><td>" + esc(a.whenText(d.requestedAt || d.evaluatedAt) || d.date)
          + (d.requestedBy ? '<div class="lbl" style="text-transform:none;letter-spacing:0">by ' + esc(d.requestedBy) + "</div>" : "")
          + "</td><td>" + pillFor(r.state)
          + (r.state === "ready" ? '<div class="lbl" style="text-transform:none;letter-spacing:0">' + esc(a.whenText(d.approvedAt)) + "</div>" : "")
          + (r.state === "returned" && d.approverNote ? "<div>“" + esc(d.approverNote) + "”</div>" : "")
          + '</td><td style="white-space:nowrap"><button type="button" class="btn sm' + (r.state === "ready" ? " pri" : "") + '" data-sf-open="' + esc(d.id) + '">'
          + (r.state === "ready" ? "Open to print" : "Open") + "</button>"
          + (r.state === "returned" || r.state === "changed" ? ' <button type="button" class="btn sm pri" data-sf-again="' + esc(d.id) + '">Send again</button>' : "")
          + "</td></tr>";
      }).join("") + "</tbody></table></div></div>";
  }

  function wrapViews(host) {
    Object.keys(PAGES).forEach(function (name) {
      if (typeof host[name] !== "function" || host[name]._hrSignFirst) return;
      var orig = host[name];
      host[name] = function () {
        var html = orig.apply(this, arguments);
        var top = "";
        try { top = listHtml(host, PAGES[name]); } catch (e) { top = ""; }
        return typeof html === "string" ? top + html : html;
      };
      host[name]._hrSignFirst = true;
    });
  }

  async function send(host, id) {
    var rec = (store(host).docreg || {})[id];
    if (!canSend(rec)) return;
    await host.put("docreg", id, Object.assign({}, rec, { status: "Issued" }));
    done(host, rec);
  }
  function done(host, rec) {
    if (typeof host.toast === "function") host.toast(rec.no + " is with Jeffrey to sign.", "ok");
    if (typeof host.closeModal === "function") host.closeModal();
    if (typeof host.render === "function") host.render();
  }

  async function sendAgain(host, id) {
    var a = appr(host);
    var S = store(host);
    var rec = S.docreg && S.docreg[id];
    if (!rec || ["returned", "changed"].indexOf(stateOf(S, rec, a)) < 0) return;
    await a.commit(host, "docreg", id, a.sendAgain(rec));
    done(host, rec);
  }

  function onClick(host, ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest("[data-sf-emp],[data-sf-open],[data-sf-send],[data-sf-again],[data-sf-sign],[data-sf-return]") : null;
    if (!t) return;
    if (t.hasAttribute("data-sf-emp")) { host.hrEmpSign.open(t.getAttribute("data-sf-coll"), t.getAttribute("data-sf-emp")); return; }
    var a = appr(host);
    var S = store(host);
    var id = t.getAttribute("data-sf-open") || t.getAttribute("data-sf-send") || t.getAttribute("data-sf-again") || t.getAttribute("data-sf-sign") || t.getAttribute("data-sf-return");
    if (t.hasAttribute("data-sf-open")) { host.hrDocApproval.open(S.docreg[id]); return; }
    if (t.disabled) return;
    t.disabled = true;
    if (t.hasAttribute("data-sf-send")) { send(host, id).finally(function () { t.disabled = false; }); return; }
    if (t.hasAttribute("data-sf-again")) { sendAgain(host, id).finally(function () { t.disabled = false; }); return; }
    if (!a.isApproverUnlocked()) return;
    var kind = t.getAttribute("data-sf-kind") || (a.isEmploymentContract((S.docreg || {})[id]) ? "contract" : "doc");
    if (t.hasAttribute("data-sf-sign")) Promise.resolve(a.approveItem(host, kind, id)).finally(function () { t.disabled = false; });
    else a.rejectItem(host, kind, id);
  }

  function attach(host) {
    host = host || win();
    if (!host || host.__hrSignFirstAttached || !appr(host)) return api;
    host.__hrSignFirstAttached = true;
    wrapHead(host);
    wrapMeasure(host);
    wrapModal(host);
    wrapPrint(host, "printDoc");
    wrapPrint(host, "savePDF");
    wrapViews(host);
    var doc = host.document;
    if (doc && doc.addEventListener) doc.addEventListener("click", function (ev) { onClick(host, ev); });
    if (doc && doc.createElement && doc.head) {
      /* the browser's own Print, with the window open */
      var css = doc.createElement("style");
      css.textContent = "@media print{.pf:has(." + MARK + "){display:none!important}}";
      doc.head.appendChild(css);
    }
    return api;
  }

  var api = {
    MARK: MARK,
    REFUSE: REFUSE,
    attach: attach,
    blocked: blocked,
    fitPhone: fitPhone,
    listHtml: listHtml,
    pill: pill,
    sendAgain: sendAgain,
    stateOf: stateOf,
  };
  return api;
});
