/**
 * Employee e-signature links (2026-12-08f).
 *
 * Jeffrey, 7–8 Dec 2026: employees get a link and tap "I received this"; "so
 * that they dont have to scan copies, is there a way that employees can do an
 * actual docu sign in the ipad ?"
 *
 * Once Jeffrey approves a COE, contract, Notice to Explain or Disciplinary
 * Memo, the document's window in the portal gets a "Send to employee" panel.
 * It makes a link (doc-sign function) that HR texts, emails or copies to the
 * employee, or opens on the office iPad for the employee to sign in person.
 * The employee sees the form exactly as approved and signs with a finger or
 * Apple Pencil (sign.html); the panel also shows the in-person link as a QR
 * code (hr-qr.js) to scan with the office iPad. After that, every reprint carries the employee's
 * signature on their line and the date they signed, and Marian's and
 * Jeffrey's lines carry the date he approved.
 *
 * Needs public.hr_doc_sign (supabase/migrations/20261208000001_hr_doc_sign.sql).
 * Loaded by claude-shim.js after hr-doc-approval.js and hr-qr.js. Does not rewrite the artifact.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.hrDocSign = api;
  if (typeof window !== "undefined" && window) {
    window.hrDocSign = api;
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

  /* A clear 1×1 picture on the employee's line of an approved form. The
     signing page swaps it for the signature; on paper it shows nothing. */
  var MARK = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

  var SERIES = {
    CON: { sign: true, label: "Employment Contract" },
    COE: { sign: false, label: "Certificate of Employment" },
    NTE: { sign: true, label: "Notice to Explain" },
    DM: { sign: true, label: "Disciplinary Memorandum" },
  };

  var EMPLOYEE_PLAIN = /\bemployee\b|\baffiant\b|project employee/;

  function str(v) {
    return v == null ? "" : String(v);
  }

  function esc(s) {
    return str(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function sendable(rec) {
    return !!(rec && typeof rec === "object" && Object.prototype.hasOwnProperty.call(SERIES, str(rec.seriesKey))
      && rec.approverStatus === "Approved" && rec.pdfIncludesSignature && rec.status !== "Void");
  }

  /* rows arrive newest first: keep the newest per document */
  function latestByReg(rows) {
    var out = {};
    (rows || []).forEach(function (r) {
      if (!r || !r.reg_id) return;
      var prev = out[r.reg_id];
      if (!prev || str(r.created_at) > str(prev.created_at)) out[r.reg_id] = r;
    });
    return out;
  }

  function state(host) {
    if (!host.__hrDocSignState) host.__hrDocSignState = { rows: {}, links: {}, loadedAt: 0, pending: null, error: "" };
    return host.__hrDocSignState;
  }

  function rowFor(host, rec) {
    return (rec && rec.id && state(host).rows[rec.id]) || null;
  }

  function receiptFor(host, rec) {
    var r = rowFor(host, rec);
    return r && r.status === "Signed" ? r : null;
  }

  /* What goes on the employee's line while `rec` draws. */
  function employeeSrc(host, rec) {
    if (!sendable(rec)) return "";
    var r = receiptFor(host, rec);
    if (r) return str(r.signature);
    return SERIES[rec.seriesKey].sign ? MARK : "";
  }

  function manilaDate(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    try {
      return d.toLocaleDateString("en-PH", { timeZone: "Asia/Manila", year: "numeric", month: "long", day: "numeric" });
    } catch (e) {
      return d.toDateString();
    }
  }

  function manilaStamp(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return str(iso);
    try {
      return d.toLocaleString("en-PH", { timeZone: "Asia/Manila", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
    } catch (e) {
      return d.toString();
    }
  }

  function dayText(host, on) {
    var s = str(on);
    if (!s) return "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(s) && typeof host.longDate === "function") return host.longDate(s);
    return manilaDate(s);
  }

  /* The Date: cell under a signature line (index.html pfSign asks). */
  function columnDate(host, o) {
    o = o || {};
    var rec = host.__hrDocRec;
    if (!rec || !o.src || o.src === MARK) return "";
    var r = receiptFor(host, rec);
    if (r && r.signature && o.src === r.signature) return manilaDate(r.signed_at);
    var sigs = host.__hrDocSigs;
    if (sigs && sigs.approved && sigs.on && (o.src === sigs.admin || o.src === sigs.signatory)) return dayText(host, sigs.on);
    var stamp = host.__hrStamp;
    if (stamp && stamp.on && o.src === stamp.src) return dayText(host, stamp.on);
    /* Any other signature on an approved form is HR's (Prepared / Issued by):
       it carries the day the document was issued. */
    if ((sigs && sigs.approved) || (stamp && stamp.on)) return dayText(host, rec.date);
    return "";
  }

  /* ---- the doc-sign function ---- */
  function call(host, body) {
    var f = host.fetch || (typeof fetch === "function" ? fetch : null);
    if (!f) return Promise.reject(new Error("This browser cannot reach the HR server."));
    return f("/.netlify/functions/doc-sign", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (!res.ok) {
          var msg = str(j.error);
          if (/hr_doc_sign|does not exist|relation|schema cache/i.test(msg)) {
            msg = "Employee links are not switched on yet: the hr_doc_sign table has to be added in Supabase first.";
          }
          var e = new Error(msg || "The HR server said no (" + res.status + ").");
          e.code = j.code;
          throw e;
        }
        return j;
      });
    });
  }

  function refresh(host, force) {
    var st = state(host);
    if (st.pending) return st.pending;
    if (!force && st.loadedAt && Date.now() - st.loadedAt < 20000) return Promise.resolve(st.rows);
    st.pending = call(host, { action: "status" })
      .then(function (out) {
        st.rows = latestByReg(out.rows);
        st.loadedAt = Date.now();
        st.error = "";
        return st.rows;
      })
      .catch(function (err) {
        st.error = str(err && err.message);
        return st.rows;
      })
      .then(function (rows) {
        st.pending = null;
        return rows;
      });
    return st.pending;
  }

  /* The form's own rules, so the employee's page draws it like the portal. */
  function formCss(host) {
    var out = [];
    var doc = host.document || (typeof document !== "undefined" ? document : null);
    if (doc && doc.styleSheets) {
      Array.prototype.forEach.call(doc.styleSheets, function (sheet) {
        var rules;
        try { rules = sheet.cssRules; } catch (e) { return; }
        Array.prototype.forEach.call(rules || [], function (r) {
          if (r.type === 1 && /\.pf|\.kvt|:root/.test(str(r.selectorText))) out.push(r.cssText);
          else if (r.type === 5) out.push(r.cssText);
        });
      });
    }
    if (typeof host.pfPrintCSS === "function") {
      try { out.push(host.pfPrintCSS()); } catch (e) {}
    }
    return out.join("\n");
  }

  function storeOf(host) {
    var a = host.hrApprover;
    if (a && typeof a.bindStore === "function") return a.bindStore(host);
    return host.S || host.__hrS || {};
  }

  function employeeOf(host, rec) {
    var S = storeOf(host);
    return (S.employees && rec && S.employees[rec.empId]) || {};
  }

  function displayName(host, e) {
    var n = str(e.name);
    if (typeof host.flipName === "function") {
      try { return host.flipName(n) || n; } catch (err) {}
    }
    return n;
  }

  function firstName(full) {
    return str(full).trim().split(/\s+/)[0] || "";
  }

  function smsHref(mobile, text) {
    var num = str(mobile).replace(/[^\d+]/g, "");
    return "sms:" + num + "?&body=" + encodeURIComponent(text);
  }

  function messageFor(rec, name, url) {
    var s = SERIES[rec.seriesKey] || { sign: false, label: "document" };
    return "CORCONDEV HR: Hi " + (firstName(name) || "there") + ", your " + s.label + " (" + str(rec.no) + ") is ready. "
      + "Open this link to read and " + (s.sign ? "sign" : "confirm receipt of") + " it: " + url;
  }

  function inPersonUrl(url) {
    return str(url).replace("#t=", "#p=1&t=");
  }

  /* Jeffrey, 8 Dec 2026: "if domingo makes the forms in the PC … they can
     scan the QR code in the Ipad". The code carries the in-person link, so
     the employee signs on the office iPad while Domingo is there. It sits in
     the panel, never on the form: printing copies only the form sheet. */
  function qrHtml(host, rec, link) {
    var qr = host.hrQr;
    if (!qr || typeof qr.svg !== "function" || !link || !link.url) return "";
    var s = SERIES[rec.seriesKey] || { sign: false };
    var svg;
    try {
      svg = qr.svg(inPersonUrl(link.url), { px: 196, title: "QR code: " + (s.sign ? "sign" : "confirm") + " on the office iPad" });
    } catch (e) {
      return "";
    }
    return '<div id="ds-qr" style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-top:10px">'
      + '<div style="background:#fff;padding:4px;border:1px solid var(--line2,#ccc);border-radius:6px;line-height:0">' + svg + "</div>"
      + '<div style="flex:1;min-width:180px"><b>' + (s.sign ? "Scan to sign here" : "Scan to confirm here") + "</b>"
      + '<div class="hint" style="margin-top:4px">Open the camera on the office iPad and point it at this code. The form opens ready to '
      + (s.sign ? "sign" : "confirm") + ", and it is recorded as done in person.</div>"
      + '<div class="hint" style="margin-top:4px;font-style:italic">I-scan kini gamit ang camera sa iPad aron mo' + (s.sign ? "pirma" : "dawat") + ".</div>"
      + "</div></div>";
  }

  /* The link HR made in this sitting, so the QR is still there when the same
     document is reopened. Only the browser's memory keeps it; the server
     holds just a hash of the token. */
  function rememberLink(host, rec, out) {
    var st = state(host);
    if (!st.links) st.links = {};
    var r = rowFor(host, rec);
    st.links[rec.id] = { url: out.url, expiresAt: out.expiresAt, createdAt: r ? str(r.created_at) : "" };
  }

  function linkFor(host, rec) {
    var st = state(host);
    var l = st.links && rec && st.links[rec.id];
    var r = rowFor(host, rec);
    if (!l || !r || r.status !== "Sent" || str(r.created_at) !== l.createdAt) return null;
    return l;
  }

  /* ---- the panel in the document's window ---- */
  function panelHtml(host, rec, link) {
    var s = SERIES[rec.seriesKey];
    var e = employeeOf(host, rec);
    var name = displayName(host, e);
    var st = state(host);
    var r = rowFor(host, rec);
    var h = '<div class="note" id="ds-panel" style="margin-bottom:12px">';
    if (r && r.status === "Signed") {
      h += "<b>" + (s.sign ? "Signed" : "Received") + " by " + esc(r.signed_name || name) + "</b> on " + esc(manilaStamp(r.signed_at))
        + (r.via === "in person" ? " — in person, on the office device" : " — on the employee's link") + ".";
      if (r.signature) h += ' <img src="' + esc(r.signature) + '" alt="Employee signature" style="max-height:34px;vertical-align:middle;margin-left:6px">';
      h += '<div class="row" style="margin-top:8px"><button class="btn" id="ds-new">Send a fresh link</button></div>';
    } else {
      if (r && r.status === "Sent") {
        h += "Link sent " + esc(manilaStamp(r.created_at)) + (r.opened_at ? ", opened " + esc(manilaStamp(r.opened_at)) : ", not opened yet")
          + ". <b>Not " + (s.sign ? "signed" : "confirmed") + " yet.</b>";
      } else {
        h += "Send this to <b>" + esc(name || "the employee") + "</b> to " + (s.sign ? "read and sign" : "receive")
          + " on their phone, or let them " + (s.sign ? "sign" : "confirm") + " here on the office iPad.";
      }
      h += '<div class="row" style="margin-top:8px;flex-wrap:wrap;gap:6px">'
        + '<button class="btn pri" id="ds-make">' + (r && r.status === "Sent" ? "Make a new link" : "Send to employee") + "</button>"
        + (r && r.status === "Sent" ? '<button class="btn" id="ds-stop">Stop the link</button>' : "")
        + "</div>";
    }
    if (link) {
      var msg = messageFor(rec, name, link.url);
      h += '<div style="margin-top:10px">'
        + '<input id="ds-url" readonly value="' + esc(link.url) + '" style="width:100%;font-family:var(--f-mono,monospace);font-size:12px" onclick="this.select()">'
        + '<div class="row" style="margin-top:6px;flex-wrap:wrap;gap:6px">'
        + '<button class="btn" id="ds-copy">Copy link</button>'
        + (e.mobile ? '<a class="btn" id="ds-sms" href="' + esc(smsHref(e.mobile, msg)) + '">Text ' + esc(e.mobile) + "</a>" : "")
        + (e.email ? '<a class="btn" id="ds-mail" href="mailto:' + esc(e.email) + "?subject=" + encodeURIComponent((s.label || "Document") + " " + str(rec.no)) + "&body=" + encodeURIComponent(msg) + '">Email</a>' : "")
        + '<a class="btn" id="ds-here" href="' + esc(inPersonUrl(link.url)) + '" target="_blank" rel="noopener">' + (s.sign ? "Sign here on this iPad" : "Confirm here on this iPad") + "</a>"
        + "</div>"
        + '<div class="hint" style="margin-top:6px">The link works for 30 days and only for this document. Making a new link stops the old one.'
        + (e.mobile ? "" : " No mobile number on the 201 file — copy the link into Messenger instead.") + "</div>"
        + qrHtml(host, rec, link)
        + (host.hrScreen ? host.hrScreen.slot({ ref: "doc:" + rec.id, url: inPersonUrl(link.url), person: name, what: s.label, onSigned: function () { signedThere(host, rec); } }) : "")
        + "</div>";
    }
    if (st.error) h += '<div class="hint" style="margin-top:6px;color:#9c3131">' + esc(st.error) + "</div>";
    return h + "</div>";
  }

  function modalBody(host) {
    var doc = host.document || (typeof document !== "undefined" ? document : null);
    return doc ? doc.querySelector("#modal-root .modal .modal-b") : null;
  }

  function toast(host, msg, kind) {
    if (typeof host.toast === "function") {
      try { host.toast(msg, kind); return; } catch (e) {}
    }
  }

  /* signed on the tablet: draw the document again, now with the signature */
  function signedThere(host, rec) {
    refresh(host, true).then(function () {
      if (modalBody(host) && modalBody(host).querySelector("#ds-panel") && host.hrDocApproval) host.hrDocApproval.open(rec);
    });
  }

  function showPanel(host, rec, link) {
    var body = modalBody(host);
    if (!body) return;
    var old = body.querySelector("#ds-panel");
    var wrap = host.document.createElement("div");
    wrap.innerHTML = panelHtml(host, rec, link);
    var panel = wrap.firstChild;
    if (old) old.parentNode.replaceChild(panel, old);
    else body.insertBefore(panel, body.firstChild);
    wire(host, rec, panel, link);
  }

  function wire(host, rec, panel, link) {
    var make = panel.querySelector("#ds-make") || panel.querySelector("#ds-new");
    if (make) make.onclick = function () {
      make.disabled = true;
      make.textContent = "Making the link…";
      send(host, rec).then(function (out) {
        rememberLink(host, rec, out);
        showPanel(host, rec, out);
      }).catch(function (err) {
        state(host).error = str(err && err.message);
        showPanel(host, rec, null);
        toast(host, str(err && err.message), "err");
      });
    };
    var stop = panel.querySelector("#ds-stop");
    if (stop) stop.onclick = function () {
      stop.disabled = true;
      call(host, { action: "revoke", regId: rec.id }).then(function () {
        return refresh(host, true);
      }).then(function () {
        toast(host, "The link no longer works.", "ok");
        showPanel(host, rec, null);
      }).catch(function (err) {
        toast(host, str(err && err.message), "err");
        stop.disabled = false;
      });
    };
    var copy = panel.querySelector("#ds-copy");
    if (copy && link) copy.onclick = function () {
      var done = function () { toast(host, "Link copied.", "ok"); };
      try {
        host.navigator.clipboard.writeText(link.url).then(done, function () {
          panel.querySelector("#ds-url").select();
          host.document.execCommand("copy");
          done();
        });
      } catch (e) {
        panel.querySelector("#ds-url").select();
        try { host.document.execCommand("copy"); done(); } catch (e2) {}
      }
    };
  }

  /* The form as drawn now (Marian's and Jeffrey's signatures on, the
     employee's line marked) is what the employee sees and signs. */
  function snapshot(host) {
    var doc = host.document;
    var page = doc && (doc.querySelector("#modal-root #pf-page") || doc.querySelector("#modal-root .pf"));
    return page ? page.innerHTML : "";
  }

  function send(host, rec) {
    var html = snapshot(host);
    if (!html) return Promise.reject(new Error("Open the document first, then send it."));
    var e = employeeOf(host, rec);
    return call(host, {
      action: "create",
      regId: rec.id,
      html: html,
      css: formCss(host),
      title: (SERIES[rec.seriesKey] || {}).label || str(rec.title),
      empName: displayName(host, e),
      empId: rec.empId,
    }).then(function (out) {
      return refresh(host, true).then(function () { return out; });
    });
  }

  /* After a document window opens: the panel, and a redraw if a signature
     arrived since it was drawn. */
  function decorate(host, rec) {
    if (!sendable(rec)) return;
    var ap = host.hrApprover;
    if (ap && ap.paperChanged && ap.paperChanged(ap.bindStore(host), rec)) return; /* reworded after he signed */
    var drawnSigned = !!receiptFor(host, rec);
    showPanel(host, rec, linkFor(host, rec));
    refresh(host, false).then(function () {
      if (!modalBody(host)) return;
      if (!drawnSigned && receiptFor(host, rec) && !host.__hrDocSignRedraw) {
        var h = host.hrDocApproval;
        host.__hrDocSignRedraw = true;
        try { if (h && typeof h.open === "function") h.open(rec); } finally { host.__hrDocSignRedraw = false; }
        return;
      }
      showPanel(host, rec, linkFor(host, rec));
    });
  }

  function wrapDraw(host, name) {
    if (typeof host[name] !== "function" || host[name]._hrDocSign) return;
    var orig = host[name];
    var wrapped = function () {
      /* inside an outer draw (contract paperBody) the outer record stands */
      if (!host.__hrDocRec) host.__hrLastDocRec = null;
      var out = orig.apply(this, arguments);
      var rec = host.__hrLastDocRec;
      try { if (rec) decorate(host, rec); } catch (e) {}
      return out;
    };
    wrapped._hrDocSign = true;
    wrapped._orig = orig;
    host[name] = wrapped;
  }

  function wrapSignatures(host) {
    if (typeof host.companySigForColumn === "function" && !host.companySigForColumn._hrDocSign) {
      var col = host.companySigForColumn;
      var c2 = function (c) {
        c = c || {};
        if (typeof host.employeeSigLine === "function" && host.employeeSigLine(c.who, c.role) === "employee") {
          var src = employeeSrc(host, host.__hrDocRec);
          if (src) return src;
        }
        return col.apply(this, arguments);
      };
      c2._hrDocSign = true;
      c2._orig = col;
      host.companySigForColumn = c2;
    }
    if (typeof host.companySigForPlain === "function" && !host.companySigForPlain._hrDocSign) {
      var plain = host.companySigForPlain;
      var p2 = function (name, role) {
        var blob = (str(role) + " " + str(name)).toLowerCase();
        if (EMPLOYEE_PLAIN.test(blob) && !/\bwitness\b|\bnotary\b/.test(blob)) {
          var src = employeeSrc(host, host.__hrDocRec);
          if (src) return src;
        }
        return plain.apply(this, arguments);
      };
      p2._hrDocSign = true;
      p2._orig = plain;
      host.companySigForPlain = p2;
    }
    host.pfColumnDate = function (o) {
      return columnDate(host, o);
    };
  }

  function attach(host) {
    host = host || (typeof window !== "undefined" ? window : null);
    if (!host || host.__hrDocSignAttached) return api;
    host.__hrDocSignAttached = true;
    wrapSignatures(host);
    ["printCOE", "previewNTE", "printDiscipline", "reopenDoc", "drawCompose"].forEach(function (n) {
      wrapDraw(host, n);
    });
    refresh(host, true);
    return api;
  }

  var api = {
    MARK: MARK,
    SERIES: SERIES,
    attach: attach,
    columnDate: columnDate,
    employeeSrc: employeeSrc,
    formCss: formCss,
    inPersonUrl: inPersonUrl,
    latestByReg: latestByReg,
    linkFor: linkFor,
    messageFor: messageFor,
    panelHtml: panelHtml,
    qrHtml: qrHtml,
    receiptFor: receiptFor,
    refresh: refresh,
    sendable: sendable,
    smsHref: smsHref,
    state: state,
  };
  return api;
});
