/**
 * iPad / phone page for a notice or written warning (/notice#t=<token>).
 *
 * The token stays in the fragment. This page asks the notice-sign function
 * for the notice, lets staff type answers and save a draft, and captures one
 * signature per person with a finger or Apple Pencil. A signer who already
 * signed is shown their mark and the Manila time; that pad does not open again.
 *
 * Also draws the notice HTML the tests check. The portal admin screen uses
 * the PDF helper, not this page.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.hrNoticeSign = api;
  if (typeof document !== "undefined" && document.body && document.body.getAttribute("data-page") === "notice") {
    var go = function () {
      try { api.start(document); } catch (e) {
        var app = document.getElementById("app");
        if (app) app.textContent = "This page could not open the notice.";
      }
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
    else go();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var COMPANY = "CORRO CONSTRUCTION DEVELOPMENT AND TRADE CORPORATION";
  var STATUS = { open: "Open", partially_signed: "Partially Signed", completed: "Completed" };
  var PNG_RE = /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/;

  function str(v) {
    return v == null ? "" : String(v);
  }

  function esc(s) {
    return str(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function statusLabel(status) {
    return STATUS[status] || "Open";
  }

  function manila(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return str(iso);
    try {
      return d.toLocaleString("en-PH", {
        timeZone: "Asia/Manila",
        year: "numeric",
        month: "long",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
    } catch (e) {
      return d.toString();
    }
  }

  function safePng(src) {
    return PNG_RE.test(str(src)) ? str(src) : "";
  }

  function missingRequired(prompts, responses) {
    return (prompts || []).filter(function (p) {
      return p && p.required && !str(responses && responses[p.key]).trim();
    }).map(function (p) { return p.label || p.key; });
  }

  function draftLabel(saved, current, saving) {
    if (saving) return "Saving draft…";
    if (saved === current) return "Draft saved";
    return "Not saved yet";
  }

  function responseSnapshot(responses, prompts) {
    return (prompts || []).map(function (p) {
      return p.key + "=" + str(responses && responses[p.key]);
    }).join("\n");
  }

  function sectionsHtml(sections) {
    return (sections || []).map(function (sec) {
      if (!sec) return "";
      if (sec.type === "bullets") {
        return '<ul class="bullets">' + (sec.items || []).map(function (item) {
          return "<li>" + esc(item) + "</li>";
        }).join("") + "</ul>";
      }
      if (sec.type === "table") {
        var headers = sec.headers || [];
        var head = headers.length
          ? "<thead><tr>" + headers.map(function (h) { return "<th>" + esc(h) + "</th>"; }).join("") + "</tr></thead>"
          : "";
        var body = (sec.rows || []).map(function (row) {
          return "<tr>" + (row || []).map(function (cell) { return "<td>" + esc(cell) + "</td>"; }).join("") + "</tr>";
        }).join("");
        var foot = (sec.footer || []).some(function (c) { return str(c).trim(); })
          ? "<tfoot><tr>" + sec.footer.map(function (c) { return "<td>" + esc(c) + "</td>"; }).join("") + "</tr></tfoot>"
          : "";
        return '<div class="table-wrap">'
          + (sec.title ? '<div class="table-title">' + esc(sec.title) + "</div>" : "")
          + '<table class="data">' + head + "<tbody>" + body + "</tbody>" + foot + "</table></div>";
      }
      return '<p class="prose">' + esc(sec.text).replace(/\n/g, "<br>") + "</p>";
    }).join("");
  }

  function metaRow(label, value) {
    if (!str(value).trim()) return "";
    return '<div class="meta-row"><span>' + esc(label) + "</span><b>" + esc(value) + "</b></div>";
  }

  function documentHtml(notice) {
    var n = notice || {};
    return '<article class="paper" id="paper">'
      + '<div class="co-name">' + esc(COMPANY) + "</div>"
      + '<div class="co-sub">Human Resources</div>'
      + "<h1>" + esc(n.title || "Notice") + "</h1>"
      + '<div class="meta">'
      + metaRow("Date", n.notice_date)
      + metaRow("To", n.to_line)
      + metaRow("From", n.from_line)
      + metaRow("Subject", n.subject)
      + metaRow("Reference", n.reference_line)
      + "</div>"
      + sectionsHtml(n.sections)
      + "</article>";
  }

  function responsesHtml(notice) {
    var prompts = (notice && notice.prompts) || [];
    if (!prompts.length) return "";
    var locked = !!(notice && notice.locked);
    var responses = (notice && notice.responses) || {};
    return '<section class="card" id="responses"><h2>Your written response</h2>'
      + prompts.map(function (p) {
        var val = str(responses[p.key]);
        return '<label class="field" for="p-' + esc(p.key) + '">'
          + esc(p.label) + (p.required ? ' <span class="req">Required</span>' : "")
          + (p.helper ? '<span class="help">' + esc(p.helper) + "</span>" : "")
          + "</label>"
          + '<textarea id="p-' + esc(p.key) + '" data-prompt="' + esc(p.key) + '" rows="5"'
          + (locked ? " disabled" : "") + ">" + esc(val) + "</textarea>"
          + '<div class="count" data-count-for="' + esc(p.key) + '">' + String(val.length) + " characters</div>";
      }).join("")
      + '<div class="row">'
      + '<button type="button" class="btn" id="save-draft"' + (locked ? " disabled" : "") + ">Save Draft</button>"
      + '<span class="save-state" id="save-state">' + (locked ? "Signed — answers are locked" : "Draft saved") + "</span>"
      + "</div></section>";
  }

  function padHtml(signer) {
    var s = signer || {};
    if (s.signed_at) {
      var png = safePng(s.signature_png);
      var when = s.signed_at_manila || manila(s.signed_at);
      return '<section class="pad-card locked" data-signer="' + esc(s.id) + '" data-locked="1">'
        + "<h3>" + esc(s.name) + (s.role ? ' <span class="role">' + esc(s.role) + "</span>" : "") + "</h3>"
        + (png ? '<img class="done-sig" alt="Signature of ' + esc(s.name) + '" src="' + esc(png) + '">' : "")
        + '<p class="when">Signed ' + esc(when) + "</p>"
        + '<p class="help">This signature is locked.</p></section>';
    }
    return '<section class="pad-card" data-signer="' + esc(s.id) + '">'
      + "<h3>" + esc(s.name) + (s.role ? ' <span class="role">' + esc(s.role) + "</span>" : "") + "</h3>"
      + '<div class="pad" style="touch-action:none"><span class="x" aria-hidden="true">×</span><span class="base"></span>'
      + '<canvas style="touch-action:none" aria-label="Signature of ' + esc(s.name) + '"></canvas></div>'
      + '<div class="row spread">'
      + '<button type="button" class="btn" data-clear="' + esc(s.id) + '">Clear</button>'
      + '<button type="button" class="btn pri" data-sign="' + esc(s.id) + '">Save &amp; Sign</button>'
      + "</div></section>";
  }

  function padsHtml(notice) {
    var signers = (notice && notice.signers) || [];
    var open = signers.filter(function (s) { return s && !s.signed_at; }).length;
    return '<section class="card" id="pads"><h2>Signatures</h2>'
      + '<p class="help">Sign with a finger or Apple Pencil. You can sign one person now and the next person later, on this same iPad.</p>'
      + '<div class="pad-grid">' + signers.map(padHtml).join("") + "</div>"
      + (open > 1 ? '<button type="button" class="btn pri block" id="sign-all">Save &amp; sign everyone drawn below</button>' : "")
      + "</section>";
  }

  function issuerHtml(notice) {
    var n = notice || {};
    return '<section class="card issuer" id="issuer"><h2>Issued &amp; Reviewed By</h2>'
      + '<div class="issuer-name">' + esc(n.issuer_name || "") + "</div>"
      + '<div class="issuer-title">' + esc(n.issuer_title || "") + "</div></section>";
  }

  function pageHtml(notice) {
    var n = notice || {};
    var banner = n.locked
      ? '<div class="msg ok" id="status-banner">Completed. Every signature is on file.</div>'
      : '<div class="msg" id="status-banner">' + esc(statusLabel(n.status)) + "</div>";
    return banner
      + documentHtml(n)
      + responsesHtml(n)
      + padsHtml(n)
      + issuerHtml(n)
      + '<div class="row no-print"><button type="button" class="btn" id="download-pdf">Download signed PDF</button></div>'
      + '<div class="msg err" id="err" hidden></div>';
  }

  function readResponses(root) {
    var out = {};
    if (!root || !root.querySelectorAll) return out;
    Array.prototype.forEach.call(root.querySelectorAll("[data-prompt]"), function (el) {
      out[el.getAttribute("data-prompt")] = el.value || "";
    });
    return out;
  }

  function makePad(box) {
    var canvas = box.querySelector("canvas");
    if (!canvas) return null;
    var ctx = canvas.getContext("2d");
    var dpr = Math.max(1, (typeof window !== "undefined" && window.devicePixelRatio) || 1);
    var drawing = false, last = null, length = 0, bounds = null, strokes = [];

    function size() {
      var r = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(r.width * dpr));
      canvas.height = Math.max(1, Math.round(r.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#13245f";
      redraw();
    }
    function redraw() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      strokes.forEach(function (s) {
        for (var i = 1; i < s.length; i++) seg(s[i - 1], s[i]);
      });
    }
    function seg(a, b) {
      ctx.lineWidth = 1.6 + 2.4 * (b.p || 0.5);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    function at(ev) {
      var r = canvas.getBoundingClientRect();
      var p = ev.pressure && ev.pointerType === "pen" ? ev.pressure : 0.5;
      return { x: ev.clientX - r.left, y: ev.clientY - r.top, p: p };
    }
    function grow(pt) {
      if (!bounds) bounds = { x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y };
      bounds.x0 = Math.min(bounds.x0, pt.x); bounds.y0 = Math.min(bounds.y0, pt.y);
      bounds.x1 = Math.max(bounds.x1, pt.x); bounds.y1 = Math.max(bounds.y1, pt.y);
    }
    canvas.addEventListener("pointerdown", function (ev) {
      ev.preventDefault();
      try { canvas.setPointerCapture(ev.pointerId); } catch (e) {}
      drawing = true;
      last = at(ev);
      strokes.push([last]);
      grow(last);
      seg(last, { x: last.x + 0.1, y: last.y + 0.1, p: last.p });
    });
    canvas.addEventListener("pointermove", function (ev) {
      if (!drawing) return;
      ev.preventDefault();
      var list = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [ev];
      list.forEach(function (e) {
        var pt = at(e);
        seg(last, pt);
        length += Math.hypot(pt.x - last.x, pt.y - last.y);
        strokes[strokes.length - 1].push(pt);
        grow(pt);
        last = pt;
      });
    });
    function end() { drawing = false; }
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
    window.addEventListener("resize", function () { if (!drawing) size(); });
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(size);
    else size();

    return {
      empty: function () { return length < 24; },
      clear: function () { strokes = []; length = 0; bounds = null; redraw(); },
      png: function () {
        if (!bounds || length < 24) return "";
        var pad = 10;
        var x0 = Math.max(0, bounds.x0 - pad);
        var y0 = Math.max(0, bounds.y0 - pad);
        var w = Math.min(canvas.width / dpr - x0, bounds.x1 - bounds.x0 + 2 * pad);
        var h = Math.min(canvas.height / dpr - y0, bounds.y1 - bounds.y0 + 2 * pad);
        var k = Math.min(2, 640 / Math.max(1, w));
        var out = document.createElement("canvas");
        out.width = Math.max(1, Math.round(w * k));
        out.height = Math.max(1, Math.round(h * k));
        out.getContext("2d").drawImage(canvas, x0 * dpr, y0 * dpr, w * dpr, h * dpr, 0, 0, out.width, out.height);
        return out.toDataURL("image/png");
      },
    };
  }

  function start(doc, deps) {
    deps = deps || {};
    var app = doc.getElementById("app");
    var params = new URLSearchParams(str(doc.location && doc.location.hash || (typeof location !== "undefined" ? location.hash : "")).replace(/^#/, ""));
    var token = params.get("t") || "";
    var fetchFn = deps.fetch || (typeof fetch === "function" ? fetch : null);
    var pads = {};
    var notice = null;
    var savedSnap = "";

    function showError(msg) {
      var el = doc.getElementById("err");
      if (!el) {
        app.innerHTML = '<div class="msg err">' + esc(msg) + "</div>";
        return;
      }
      el.hidden = !msg;
      el.textContent = msg || "";
    }

    function call(method, body) {
      var opts = {
        method: method,
        headers: { accept: "application/json", "x-notice-token": token },
        credentials: "omit",
        cache: "no-store",
      };
      if (body) {
        opts.headers["content-type"] = "application/json";
        body.token = token;
        opts.body = JSON.stringify(body);
      }
      return fetchFn("/.netlify/functions/notice-sign", opts).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (j) {
          if (!res.ok) {
            var e = new Error(j.error || "Something went wrong (" + res.status + ").");
            e.code = j.code;
            throw e;
          }
          return j;
        });
      });
    }

    function paint() {
      app.innerHTML = pageHtml(notice);
      pads = {};
      Array.prototype.forEach.call(app.querySelectorAll(".pad"), function (box) {
        var card = box.closest("[data-signer]");
        if (!card) return;
        pads[card.getAttribute("data-signer")] = makePad(box);
      });
      savedSnap = responseSnapshot(readResponses(app), notice.prompts);
      var state = doc.getElementById("save-state");
      if (state && !notice.locked) state.textContent = "Draft saved";
      wire();
    }

    function refreshCounts() {
      Array.prototype.forEach.call(app.querySelectorAll("[data-prompt]"), function (el) {
        var key = el.getAttribute("data-prompt");
        var count = doc.querySelector('[data-count-for="' + key + '"]');
        if (count) count.textContent = String((el.value || "").length) + " characters";
      });
      var state = doc.getElementById("save-state");
      if (!state || notice.locked) return;
      state.textContent = draftLabel(savedSnap, responseSnapshot(readResponses(app), notice.prompts), false);
    }

    function currentResponses() {
      return Object.assign({}, notice.responses || {}, readResponses(app));
    }

    function setBusy(on) {
      Array.prototype.forEach.call(app.querySelectorAll("button"), function (b) { b.disabled = !!on || !!notice.locked && b.id !== "download-pdf"; });
      if (!on && !notice.locked) {
        var pdf = doc.getElementById("download-pdf");
        if (pdf) pdf.disabled = false;
      }
    }

    function applyNotice(next) {
      notice = next;
      paint();
    }

    function saveDraft() {
      showError("");
      setBusy(true);
      var state = doc.getElementById("save-state");
      if (state) state.textContent = draftLabel("", "", true);
      return call("POST", { action: "save_draft", responses: currentResponses() }).then(function (j) {
        applyNotice(j.notice);
      }).catch(function (err) {
        setBusy(false);
        showError(err.message);
      });
    }

    function sign(ids) {
      showError("");
      var responses = currentResponses();
      var missing = missingRequired(notice.prompts, responses);
      if (missing.length) {
        showError("Answer the required questions before signing: " + missing.join(", ") + ".");
        return Promise.resolve();
      }
      var signatures = [];
      for (var i = 0; i < ids.length; i++) {
        var pad = pads[ids[i]];
        if (!pad || pad.empty()) {
          showError("Sign in the box first.");
          return Promise.resolve();
        }
        signatures.push({ signer_id: ids[i], signature_png: pad.png() });
      }
      setBusy(true);
      return call("POST", { action: "sign", responses: responses, signatures: signatures }).then(function (j) {
        applyNotice(j.notice);
      }).catch(function (err) {
        setBusy(false);
        showError(err.message);
      });
    }

    function downloadPdf() {
      var pdf = (typeof window !== "undefined" && window.hrNoticePdf) || root.hrNoticePdf;
      var lib = typeof PDFLib !== "undefined" ? PDFLib : null;
      if (!pdf || !lib) { showError("The PDF maker did not load. Reload this page."); return; }
      showError("");
      pdf.buildNoticePdf(Object.assign({}, notice, { responses: currentResponses() }), lib).then(function (bytes) {
        var blob = new Blob([bytes], { type: "application/pdf" });
        var url = URL.createObjectURL(blob);
        var a = doc.createElement("a");
        a.href = url;
        a.download = "notice.pdf";
        doc.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
      }).catch(function (err) {
        showError(err.message || "Could not build the PDF.");
      });
    }

    function wire() {
      var draft = doc.getElementById("save-draft");
      if (draft) draft.onclick = function () { saveDraft(); };
      var all = doc.getElementById("sign-all");
      if (all) all.onclick = function () {
        var ids = (notice.signers || []).filter(function (s) { return !s.signed_at; }).map(function (s) { return s.id; });
        sign(ids);
      };
      Array.prototype.forEach.call(app.querySelectorAll("[data-sign]"), function (btn) {
        btn.onclick = function () { sign([btn.getAttribute("data-sign")]); };
      });
      Array.prototype.forEach.call(app.querySelectorAll("[data-clear]"), function (btn) {
        btn.onclick = function () {
          var pad = pads[btn.getAttribute("data-clear")];
          if (pad) pad.clear();
        };
      });
      Array.prototype.forEach.call(app.querySelectorAll("[data-prompt]"), function (el) {
        el.addEventListener("input", refreshCounts);
      });
      var pdfBtn = doc.getElementById("download-pdf");
      if (pdfBtn) pdfBtn.onclick = downloadPdf;
    }

    if (!token) {
      app.innerHTML = '<div class="msg err">This link is missing its code. Open it from the QR code or the link HR sent.</div>';
      return;
    }
    if (!fetchFn) {
      app.innerHTML = '<div class="msg err">This browser cannot reach the HR server.</div>';
      return;
    }
    app.innerHTML = '<p class="muted">Opening the notice…</p>';
    call("GET").then(function (j) {
      notice = j.notice;
      paint();
    }).catch(function (err) {
      app.innerHTML = '<div class="msg err">' + esc(err.message) + "</div>";
    });
  }

  return {
    COMPANY: COMPANY,
    documentHtml: documentHtml,
    draftLabel: draftLabel,
    issuerHtml: issuerHtml,
    manila: manila,
    missingRequired: missingRequired,
    padHtml: padHtml,
    pageHtml: pageHtml,
    readResponses: readResponses,
    responseSnapshot: responseSnapshot,
    responsesHtml: responsesHtml,
    safePng: safePng,
    start: start,
    statusLabel: statusLabel,
  };
});
