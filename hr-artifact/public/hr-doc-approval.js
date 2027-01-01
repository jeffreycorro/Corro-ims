/**
 * COE, Notice to Explain, Disciplinary Memo, Company Memo and contracts wait
 * for Jeffrey (2026-12-08a).
 *
 * Jeffrey, 7 Dec 2026: "i want to improve the making of COE and contracts in
 * the portal and once i approve it adds marian and my signature", "same goes
 * with the notices", "everything should run in the portal for me to approve
 * and no more physical paper if possible". He chose: his Approve puts both
 * Marian's (Administrative Head) and his own e-signature on; the HR Officer
 * signs as Prepared / Issued by, as before.
 *
 * hr-approver.js holds the rules (which series wait, the queue, Approve). This
 * file makes every screen that draws one of these documents draw it the same
 * way: while a document is drawn, window.__hrDocSigs says whether Marian's and
 * Jeffrey's lines carry a signature (index.html signatorySig / adminLineSig /
 * docSignatoryLine read it). It also opens each document with its own form,
 * so a COE opened from the register or the Approver tab is the company form
 * that was issued, not the plain template.
 *
 * Loaded by claude-shim.js after hr-approver.js. Does not rewrite the artifact.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.hrDocApproval = api;
  if (typeof window !== "undefined" && window) {
    window.hrDocApproval = api;
    var go = function () {
      try { api.attach(window); } catch (e) { /* the page keeps working without it */ }
    };
    if (typeof document !== "undefined" && document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", go);
    } else {
      go();
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function str(v) {
    return v == null ? "" : String(v);
  }

  function values(map) {
    if (!map || typeof map !== "object") return [];
    return Object.keys(map).map(function (k) { return map[k]; }).filter(Boolean);
  }

  function approver(host) {
    return (host && host.hrApprover) || (typeof globalThis !== "undefined" && globalThis.hrApprover) || null;
  }

  function store(host) {
    var a = approver(host);
    if (a && typeof a.bindStore === "function") return a.bindStore(host);
    return (host && (host.S || host.__hrS)) || {};
  }

  /* "COE2026 - 05" and "coe2026-5" are one number: compare the way index.html does. */
  function sameNo(a, b) {
    var norm = function (x) {
      var m = str(x).toUpperCase().match(/([A-Z][A-Z.]*)\s*-?\s*((?:19|20)\d{2})\s*[-–]\s*(\d{1,6})(?!\d)/);
      return m ? m[1].replace(/\./g, "") + "|" + m[2] + "|" + parseInt(m[3], 10) : str(x).toUpperCase().replace(/\s+/g, "");
    };
    return !!str(a) && !!str(b) && norm(a) === norm(b);
  }

  function regByNo(S, series, no) {
    if (!no) return null;
    var hits = values(S && S.docreg).filter(function (d) {
      return (!series || d.seriesKey === series) && sameNo(d.no, no) && d.status !== "Void";
    });
    return hits[0] || null;
  }

  function regByRef(S, module, refId) {
    if (!refId) return null;
    return values(S && S.docreg).find(function (d) {
      return d.module === module && d.refId === refId && d.status !== "Void";
    }) || null;
  }

  /* Run fn with the document's signature state set (hr-approver withDocSigs). */
  function drawWith(host, rec, opts, fn) {
    var a = approver(host);
    if (!a || typeof a.withDocSigs !== "function") return fn();
    return a.withDocSigs(host, rec, opts || null, fn);
  }

  function composeNow(host) {
    if (typeof host.__hrGetCompose === "function") return host.__hrGetCompose();
    try {
      if (typeof document !== "undefined" && document.createElement) {
        var s = document.createElement("script");
        s.textContent = "window.__hrGetCompose=function(){return typeof COMPOSE==='undefined'?null:COMPOSE;};";
        (document.documentElement || document.head || document.body).appendChild(s);
        if (s.parentNode) s.parentNode.removeChild(s);
      }
    } catch (e) {}
    return typeof host.__hrGetCompose === "function" ? host.__hrGetCompose() : null;
  }

  function wrap(host, name, pick) {
    if (typeof host[name] !== "function" || host[name]._hrDocApproval) return;
    var orig = host[name];
    var wrapped = function () {
      var args = arguments;
      var self = this;
      var how = pick(store(host), args) || {};
      return drawWith(host, how.rec || null, how.opts || null, function () {
        return orig.apply(self, args);
      });
    };
    wrapped._hrDocApproval = true;
    wrapped._orig = orig;
    host[name] = wrapped;
  }

  function isDraft(opt) {
    return !!(opt && opt.draft);
  }

  /* Open a register entry with the form it was issued on. */
  function open(host, d) {
    host = host || (typeof window !== "undefined" ? window : null);
    var S = store(host);
    if (!d) return false;
    var e = S.employees && S.employees[d.empId];
    if (d.seriesKey === "COE" && e && !d.body && typeof host.printCOE === "function") {
      host.printCOE(e, d.no, {});
      return true;
    }
    if (d.seriesKey === "SIR" && host.hrRaise && typeof host.hrRaise.open === "function") {
      host.hrRaise.open(d);
      return true;
    }
    if (d.seriesKey === "CM" && typeof host.printCompanyMemo === "function") {
      var memo = (d.refId && S.memos && S.memos[d.refId]) || values(S.memos).find(function (m) { return sameNo(m.no, d.no); });
      if (memo) {
        host.printCompanyMemo(memo, d.no);
        return true;
      }
    }
    if (d.seriesKey === "NTE" && typeof host.previewNTE === "function") {
      var nte = (d.refId && S.nte && S.nte[d.refId]) || values(S.nte).find(function (n) { return sameNo(n.no, d.no); });
      if (nte) {
        host.previewNTE(nte.id);
        return true;
      }
    }
    if (d.seriesKey === "DM" && typeof host.printDiscipline === "function") {
      var dm = (d.refId && S.discipline && S.discipline[d.refId]) || values(S.discipline).find(function (x) { return sameNo(x.no, d.no); });
      if (dm) {
        var prevDraft = S.ui && S.ui.dmDraft;
        if (S.ui) S.ui.dmDraft = dm;
        try { host.printDiscipline(dm, d.no, {}); } finally { if (S.ui) S.ui.dmDraft = prevDraft; }
        return true;
      }
    }
    if (typeof host.reopenDoc === "function") {
      host.reopenDoc(d.id);
      return true;
    }
    return false;
  }

  function attach(host) {
    host = host || (typeof window !== "undefined" ? window : null);
    if (!host || host.__hrDocApprovalAttached) return api;

    wrap(host, "printCOE", function (S, a) {
      return isDraft(a[2]) || !a[1] ? { opts: { series: "COE" } } : { rec: regByNo(S, "COE", a[1]), opts: { series: "COE" } };
    });
    wrap(host, "printCompanyMemo", function (S, a) {
      var m = a[0] || {};
      var rec = regByNo(S, "CM", a[1] || m.no) || regByRef(S, "memo", m.id);
      /* source: what is on the screen, which may not be what he signed */
      return rec ? { rec: rec, opts: { source: m } } : { opts: { series: "CM" } };
    });
    /* the memo editor's preview draws the same sheet */
    wrap(host, "previewMemo", function (S, a) {
      var m = a[0] || {};
      var rec = regByRef(S, "memo", m.id) || regByNo(S, "CM", m.no);
      return rec ? { rec: rec, opts: { source: m } } : { opts: { series: "CM" } };
    });
    wrap(host, "previewNTE", function (S, a) {
      var n = (S.nte && S.nte[a[0]]) || null;
      if (!n || !n.no) return { opts: { series: "NTE" } };
      return { rec: regByNo(S, "NTE", n.no) || regByRef(S, "nte", n.id), opts: { series: "NTE" } };
    });
    wrap(host, "printDiscipline", function (S, a) {
      return isDraft(a[2]) || !a[1] ? { opts: { series: "DM" } } : { rec: regByNo(S, "DM", a[1]), opts: { series: "DM", source: a[0] } };
    });
    wrap(host, "drawCompose", function (S) {
      var c = composeNow(host);
      if (!c || !c.entry) return null;
      if (c.draft || !c.entry.id) return { opts: { series: c.entry.seriesKey } };
      var kept = (S.docreg && S.docreg[c.entry.id]) || c.entry;
      /* the composer shows wording that is not saved yet */
      if (kept.body && typeof host.composeText === "function") kept = Object.assign({}, kept, { body: host.composeText() });
      return { rec: kept };
    });

    /* The register's Open: the issued form, with its signature state. */
    if (typeof host.reopenDoc === "function" && !host.reopenDoc._hrDocApproval) {
      var origReopen = host.reopenDoc;
      var reopen = function (id) {
        var S = store(host);
        var d = S.docreg && S.docreg[id];
        if (d && !d.body && /^(COE|CM|NTE|DM|SIR)$/.test(str(d.seriesKey))) {
          var prev = host.reopenDoc;
          host.reopenDoc = origReopen; /* open() falls back to the original, never back into here */
          try { if (open(host, d)) return; } finally { host.reopenDoc = prev; }
        }
        var args = arguments;
        return drawWith(host, d || null, null, function () { return origReopen.apply(host, args); });
      };
      reopen._hrDocApproval = true;
      host.reopenDoc = reopen;
    }

    host.__hrDocApprovalAttached = true;
    api.attached = true;
    return api;
  }

  var api = {
    attached: false,
    attach: attach,
    open: function (d) { return open(typeof window !== "undefined" ? window : null, d); },
    openIn: open,
    sameNo: sameNo,
    regByNo: regByNo,
  };
  return api;
});
