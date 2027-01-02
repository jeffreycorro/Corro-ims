/**
 * HR portal screen for notices and written warnings (e-sign).
 *
 * Loaded from index.html (and by claude-shim.js if that tag is absent).
 * HR creates a notice, opens a QR code for the office iPad (/notice#t=<token>),
 * reads the typed answers and signatures, and downloads the signed PDF.
 * The token is sealed on the server; this screen only receives it for a
 * signed-in HR user.
 */
(function (root, factory) {
  if (root && root.hrNoticeAdmin && root.hrNoticeAdmin.__booted) {
    if (typeof module === "object" && module.exports) module.exports = root.hrNoticeAdmin;
    return;
  }
  var api = factory();
  api.__booted = true;
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.hrNoticeAdmin = api;
  if (typeof window !== "undefined" && window && window.document) {
    window.hrNoticeAdmin = api;
    var go = function () {
      try { api.attach(window); } catch (e) { /* the portal keeps working without it */ }
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
    else go();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var VIEW = "notices";
  var STATUS = { open: "Open", partially_signed: "Partially Signed", completed: "Completed" };

  function str(v) {
    return v == null ? "" : String(v);
  }

  /* the 201 name box of index.html; a plain box only where the page around it is missing (tests) */
  function namePick(id, value, opt) {
    if (typeof window !== "undefined" && typeof window.namePick === "function") return window.namePick(id, value, opt);
    return '<input' + (id ? ' id="' + esc(id) + '"' : "") + ((opt && opt.attrs) || "") + ' value="' + esc(value || "") + '"' + (opt && opt.lock ? " readonly" : "") + ">";
  }
  function esc(s) {
    return str(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function statusLabel(status) {
    return STATUS[status] || "Open";
  }

  function blankDraft() {
    return {
      title: "",
      notice_date: "",
      to_line: "",
      from_line: "",
      subject: "",
      reference_line: "",
      issuer_name: "",
      issuer_title: "",
      sections: [{ type: "paragraph", text: "" }],
      prompts: [{ label: "", helper: "", required: true }],
      signers: [
        { name: "", role: "Employee" },
        { name: "", role: "Witness" },
      ],
    };
  }

  function splitList(text, comma) {
    var raw = str(text).trim();
    if (!raw) return [];
    var parts = raw.indexOf("|") >= 0 ? raw.split("|") : (comma ? raw.split(",") : raw.split("|"));
    return parts.map(function (c) { return c.trim(); }).filter(function (c) { return c.length; });
  }

  function linesOf(text) {
    return str(text).split("\n").map(function (line) { return line.trim(); }).filter(Boolean);
  }

  function val(el) {
    return el && el.value != null ? String(el.value) : "";
  }

  function fieldsFromDom(root) {
    var draft = blankDraft();
    draft.sections = [];
    draft.prompts = [];
    draft.signers = [];
    if (!root || !root.querySelectorAll) return draft;
    Array.prototype.forEach.call(root.querySelectorAll("[data-f]"), function (el) {
      var key = el.getAttribute("data-f");
      if (key && Object.prototype.hasOwnProperty.call(draft, key)) draft[key] = val(el);
    });
    Array.prototype.forEach.call(root.querySelectorAll("[data-sec]"), function (block) {
      var type = block.getAttribute("data-sec-type") || "paragraph";
      if (type === "bullets") {
        draft.sections.push({ type: "bullets", items: linesOf(val(block.querySelector("[data-sec-items]"))) });
        return;
      }
      if (type === "table") {
        var rowText = val(block.querySelector("[data-sec-rows]"));
        draft.sections.push({
          type: "table",
          title: val(block.querySelector("[data-sec-title]")).trim(),
          headers: splitList(val(block.querySelector("[data-sec-headers]")), true),
          rows: rowText.split("\n").map(function (line) { return splitList(line, false); }).filter(function (r) { return r.length; }),
          footer: splitList(val(block.querySelector("[data-sec-footer]")), true),
        });
        return;
      }
      draft.sections.push({ type: "paragraph", text: val(block.querySelector("[data-sec-text]")) });
    });
    Array.prototype.forEach.call(root.querySelectorAll("[data-prompt]"), function (block) {
      var box = block.querySelector("[data-prompt-required]");
      draft.prompts.push({
        label: val(block.querySelector("[data-prompt-label]")).trim(),
        helper: val(block.querySelector("[data-prompt-helper]")).trim(),
        required: !!(box && box.checked),
      });
    });
    Array.prototype.forEach.call(root.querySelectorAll("[data-signer]"), function (block) {
      draft.signers.push({
        name: val(block.querySelector("[data-signer-name]")).trim(),
        role: val(block.querySelector("[data-signer-role]")).trim(),
      });
    });
    return draft;
  }

  function payloadFromDraft(draft) {
    draft = draft || blankDraft();
    var sections = [];
    (draft.sections || []).forEach(function (sec) {
      if (!sec) return;
      if (sec.type === "bullets") {
        var items = (sec.items || []).map(function (x) { return str(x).trim(); }).filter(Boolean);
        if (items.length) sections.push({ type: "bullets", items: items });
        return;
      }
      if (sec.type === "table") {
        if ((sec.headers && sec.headers.length) || (sec.rows && sec.rows.length)) {
          sections.push({
            type: "table",
            title: str(sec.title).trim(),
            headers: sec.headers || [],
            rows: sec.rows || [],
            footer: sec.footer || [],
          });
        }
        return;
      }
      if (str(sec.text).trim()) sections.push({ type: "paragraph", text: str(sec.text) });
    });
    var prompts = (draft.prompts || []).filter(function (p) { return str(p.label).trim(); }).map(function (p) {
      return { label: str(p.label).trim(), helper: str(p.helper || "").trim(), required: !!p.required };
    });
    var signers = (draft.signers || []).filter(function (s) { return str(s.name).trim().length >= 2; }).map(function (s) {
      return { name: str(s.name).trim(), role: str(s.role || "").trim() };
    });
    if (str(draft.title).trim().length < 2) return { ok: false, error: "Give the notice a title." };
    if (!signers.length) return { ok: false, error: "Add at least one signer, with their name." };
    return {
      ok: true,
      body: {
        action: "create",
        title: str(draft.title).trim(),
        notice_date: str(draft.notice_date).trim(),
        to_line: str(draft.to_line).trim(),
        from_line: str(draft.from_line).trim(),
        subject: str(draft.subject).trim(),
        reference_line: str(draft.reference_line).trim(),
        issuer_name: str(draft.issuer_name).trim(),
        issuer_title: str(draft.issuer_title).trim(),
        sections: sections,
        prompts: prompts,
        signers: signers,
      },
    };
  }

  function field(name, label, value, placeholder) {
    return '<label class="lbl" style="display:block;margin-top:8px">' + esc(label) + "</label>"
      + '<input data-f="' + esc(name) + '" value="' + esc(value || "") + '" placeholder="' + esc(placeholder || "") + '" style="width:100%">';
  }

  function sectionEditor(sec, index) {
    var type = sec.type || "paragraph";
    var h = '<div data-sec="1" data-sec-type="' + esc(type) + '" class="note" style="margin-top:8px">'
      + "<b>" + (type === "table" ? "Table" : type === "bullets" ? "Bullet list" : "Paragraph") + "</b> "
      + '<button type="button" class="btn sm" data-ns-remove="sec:' + index + '">Remove</button>';
    if (type === "bullets") {
      h += '<textarea data-sec-items rows="4" style="width:100%;margin-top:6px" placeholder="One point per line">'
        + esc((sec.items || []).join("\n")) + "</textarea>";
    } else if (type === "table") {
      h += '<input data-sec-title value="' + esc(sec.title || "") + '" placeholder="Table title (optional)" style="width:100%;margin-top:6px">'
        + '<input data-sec-headers value="' + esc((sec.headers || []).join(", ")) + '" placeholder="Headers, separated by commas" style="width:100%;margin-top:6px">'
        + '<textarea data-sec-rows rows="4" style="width:100%;margin-top:6px" placeholder="One row per line, cells separated by |">'
        + esc((sec.rows || []).map(function (r) { return (r || []).join(" | "); }).join("\n")) + "</textarea>"
        + '<input data-sec-footer value="' + esc((sec.footer || []).join(", ")) + '" placeholder="Footer cells, separated by commas (optional)" style="width:100%;margin-top:6px">';
    } else {
      h += '<textarea data-sec-text rows="5" style="width:100%;margin-top:6px" placeholder="The notice, in plain sentences.">'
        + esc(sec.text || "") + "</textarea>";
    }
    return h + "</div>";
  }

  function formHtml(draft) {
    draft = draft || blankDraft();
    return '<div class="card" id="ns-form"><div class="card-h"><h3>New notice or written warning</h3></div><div class="card-b stack">'
      + '<div class="note">Use placeholder names while you try the screen. A real notice is saved only in Supabase, from this form, and is not written into the portal file.</div>'
      + field("title", "Title", draft.title, "Written warning")
      + field("notice_date", "Date", draft.notice_date, "18 December 2026")
      + field("to_line", "To", draft.to_line, "Alex Rivera, Employee")
      + field("from_line", "From", draft.from_line, "Human Resources")
      + field("subject", "Subject", draft.subject, "Attendance")
      + field("reference_line", "Reference", draft.reference_line, "HR-NOTICE-001")
      + '<h4 style="margin:14px 0 4px">Notice</h4>'
      + (draft.sections || []).map(sectionEditor).join("")
      + '<div class="row" style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">'
      + '<button type="button" class="btn sm" data-ns-add="paragraph">Add paragraph</button>'
      + '<button type="button" class="btn sm" data-ns-add="bullets">Add bullet list</button>'
      + '<button type="button" class="btn sm" data-ns-add="table">Add table</button></div>'
      + '<h4 style="margin:14px 0 4px">Questions they type on the iPad</h4>'
      + (draft.prompts || []).map(function (p, i) {
        return '<div data-prompt="1" class="note" style="margin-top:8px">'
          + '<input data-prompt-label value="' + esc(p.label || "") + '" placeholder="Question" style="width:100%">'
          + '<input data-prompt-helper value="' + esc(p.helper || "") + '" placeholder="Helper text (optional)" style="width:100%;margin-top:6px">'
          + '<label style="display:flex;gap:8px;align-items:center;margin-top:6px"><input type="checkbox" data-prompt-required' + (p.required ? " checked" : "") + "> Required</label>"
          + '<button type="button" class="btn sm" data-ns-remove="prompt:' + i + '">Remove question</button></div>';
      }).join("")
      + '<button type="button" class="btn sm" data-ns-add="prompt" style="margin-top:8px">Add question</button>'
      + '<h4 style="margin:14px 0 4px">People who sign</h4>'
      + (draft.signers || []).map(function (s, i) {
        return '<div data-signer="1" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">'
          + '<div style="flex:1;min-width:160px">' + namePick("", s.name, { attrs: " data-signer-name", out: true }) + "</div>"
          + '<input data-signer-role value="' + esc(s.role || "") + '" placeholder="Employee" style="flex:1;min-width:120px">'
          + '<button type="button" class="btn sm" data-ns-remove="signer:' + i + '">Remove</button></div>';
      }).join("")
      + '<button type="button" class="btn sm" data-ns-add="signer" style="margin-top:8px">Add signer</button>'
      + '<h4 style="margin:14px 0 4px">Issued &amp; Reviewed By</h4>'
      + '<label class="lbl" style="display:block;margin-top:8px">Name</label>' + namePick("", draft.issuer_name, { attrs: ' data-f="issuer_name"' })
      + field("issuer_title", "Title", draft.issuer_title, "HR Officer")
      + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px">'
      + '<button type="button" class="btn pri" data-ns-save>Create notice</button>'
      + '<button type="button" class="btn" data-ns-cancel>Cancel</button></div>'
      + "</div></div>";
  }

  function pill(status) {
    var bg = status === "completed" ? "#e8f6ee" : status === "partially_signed" ? "#fff6e5" : "#f4f6f8";
    return '<span data-status="' + esc(status || "open") + '" style="background:' + bg + ';border-radius:99px;padding:2px 8px;font-size:12px;font-weight:650">'
      + esc(statusLabel(status)) + "</span>";
  }

  function listHtml(notices, error) {
    var rows = notices || [];
    var body = rows.length ? rows.map(function (n) {
      var sum = n.signer_summary || { signed: 0, total: 0 };
      return "<tr><td><b>" + esc(n.title) + '</b><div class="lbl">' + esc(n.subject || "") + "</div></td>"
        + "<td>" + esc(n.notice_date || "") + "</td>"
        + "<td>" + pill(n.status) + "</td>"
        + "<td>" + (sum.signed || 0) + " of " + (sum.total || 0) + " signed</td>"
        + '<td style="white-space:nowrap"><button type="button" class="btn sm" data-ns-open="' + esc(n.id) + '">Open</button> '
        + '<button type="button" class="btn sm" data-ns-qr="' + esc(n.id) + '">QR code</button> '
        + '<button type="button" class="btn sm" data-ns-pdf="' + esc(n.id) + '">Signed PDF</button></td></tr>';
    }).join("") : '<tr><td colspan="5">No notices yet. Create one, then show the QR code on the office iPad.</td></tr>';
    return '<div class="card" id="ns-panel"><div class="card-h"><h3>Notices &amp; Warnings (E-Sign)</h3><div class="sp">'
      + '<button type="button" class="btn sm pri" data-ns-new>New notice</button>'
      + '<button type="button" class="btn sm" data-ns-refresh>Refresh</button></div></div><div class="card-b">'
      + '<div class="note">Staff scan the QR code on the office iPad, read the notice, type their answers, and sign with a finger or Apple Pencil. '
      + "One person can sign now and the next person later. When every signer has signed, the notice locks.</div>"
      + (error ? '<div class="note" style="color:#9c3131">' + esc(error) + "</div>" : "")
      + '<div style="overflow-x:auto;-webkit-overflow-scrolling:touch"><table><thead><tr>'
      + "<th>Notice</th><th>Date</th><th>Status</th><th>Signers</th><th></th></tr></thead><tbody>"
      + body + "</tbody></table></div></div></div>";
  }

  function detailHtml(notice) {
    var n = notice || {};
    var prompts = n.prompts || [];
    var responses = n.responses || {};
    var answers = prompts.length ? prompts.map(function (p) {
      return "<p><b>" + esc(p.label) + "</b><br>" + esc(responses[p.key] || "—") + "</p>";
    }).join("") : "<p>No typed questions on this notice.</p>";
    var signs = (n.signers || []).map(function (s) {
      var png = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(str(s.signature_png)) ? s.signature_png : "";
      var img = png ? '<img alt="" src="' + esc(png) + '" style="max-height:64px;display:block;margin-top:4px">' : "";
      var when = s.signed_at ? "Signed " + esc(s.signed_at_manila || s.signed_at) : "Not signed yet";
      return "<div style=\"margin-top:8px\"><b>" + esc(s.name) + "</b> " + esc(s.role || "") + "<div class=\"lbl\">" + when + "</div>" + img + "</div>";
    }).join("");
    return '<div class="card" id="ns-detail"><div class="card-h"><h3>' + esc(n.title || "Notice") + "</h3><div class=\"sp\">"
      + pill(n.status)
      + '<button type="button" class="btn sm" data-ns-back>Back</button></div></div><div class="card-b">'
      + "<p><b>Date</b> " + esc(n.notice_date || "") + "<br><b>To</b> " + esc(n.to_line || "")
      + "<br><b>From</b> " + esc(n.from_line || "") + "<br><b>Subject</b> " + esc(n.subject || "") + "</p>"
      + "<h4>Written response</h4>" + answers
      + "<h4>Signatures</h4>" + signs
      + "<h4>Issued &amp; Reviewed By</h4><p><b>" + esc(n.issuer_name || "") + "</b><br>" + esc(n.issuer_title || "") + "</p>"
      + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">'
      + '<button type="button" class="btn sm pri" data-ns-qr="' + esc(n.id) + '">QR code</button>'
      + '<button type="button" class="btn sm" data-ns-pdf="' + esc(n.id) + '">Download signed PDF</button>'
      + (n.url ? '<a class="btn sm" href="' + esc(n.url) + '" target="_blank" rel="noopener">Open on this iPad</a>' : "")
      + "</div></div></div>";
  }

  function qrPanelHtml(url, svg, slot) {
    return '<div id="ns-qr"><p>Open the camera on the office iPad and point it at this code. The notice opens ready to read and sign.</p>'
      + (svg ? '<div style="background:#fff;padding:8px;display:inline-block;border:1px solid var(--line,#ccc);border-radius:8px;line-height:0">' + svg + "</div>" : '<p class="lbl">The QR maker did not load. Copy the link instead.</p>')
      + (slot || "")
      + '<label class="lbl" style="display:block;margin-top:10px">Direct link</label>'
      + '<input id="ns-qr-url" readonly value="' + esc(url || "") + '" style="width:100%;font-family:ui-monospace,monospace;font-size:12px" onclick="this.select()">'
      + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">'
      + '<button type="button" class="btn sm" id="ns-qr-copy">Copy link</button>'
      + '<button type="button" class="btn sm" id="ns-qr-png">Download QR PNG</button></div></div>';
  }

  function qrPaintPlan(qr, text, px) {
    var q = qr.encode(text);
    var border = 4;
    var dim = q.size + border * 2;
    var scale = Math.max(2, Math.round((px || 640) / dim));
    var dark = 0;
    for (var y = 0; y < q.size; y++) {
      for (var x = 0; x < q.size; x++) if (q.modules[y][x]) dark++;
    }
    return { size: q.size, dim: dim, scale: scale, dark: dark, border: border, modules: q.modules };
  }

  function qrPngDataUrl(doc, qr, text, px) {
    var plan = qrPaintPlan(qr, text, px || 640);
    var canvas = doc.createElement("canvas");
    canvas.width = plan.dim * plan.scale;
    canvas.height = plan.dim * plan.scale;
    var ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#000000";
    for (var y = 0; y < plan.size; y++) {
      for (var x = 0; x < plan.size; x++) {
        if (plan.modules[y][x]) ctx.fillRect((x + plan.border) * plan.scale, (y + plan.border) * plan.scale, plan.scale, plan.scale);
      }
    }
    return canvas.toDataURL("image/png");
  }

  function state(host) {
    if (!host.__hrNoticeState) host.__hrNoticeState = { mode: "list", notices: [], draft: blankDraft(), detail: null, error: "", loading: false };
    return host.__hrNoticeState;
  }

  function bindStore(host) {
    if (!host.S) host.S = host.__hrS || { ui: {} };
    host.S.ui = host.S.ui || {};
    return host.S;
  }

  function toast(host, msg, kind) {
    if (typeof host.toast === "function") {
      try { host.toast(msg, kind); return; } catch (e) {}
    }
  }

  function call(host, body) {
    var f = host.fetch || (typeof fetch === "function" ? fetch : null);
    if (!f) return Promise.reject(new Error("This browser cannot reach the HR server."));
    return f("/.netlify/functions/notice-sign", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (!res.ok) {
          var msg = str(j.error);
          if (/hr_notice_signs|does not exist|schema cache/i.test(msg)) {
            msg = "Notices are not switched on yet: the hr_notice_signs table has to be added in Supabase first.";
          }
          var e = new Error(msg || "The HR server said no (" + res.status + ").");
          e.code = j.code;
          throw e;
        }
        return j;
      });
    });
  }

  function viewHtml(host) {
    var st = state(host);
    if (st.mode === "edit") return formHtml(st.draft);
    if (st.mode === "detail" && st.detail) return detailHtml(st.detail);
    return listHtml(st.notices, st.error);
  }

  function rerender(host) {
    var S = bindStore(host);
    if (!S.ui || S.ui.view !== VIEW) return;
    if (typeof host.renderNav === "function") host.renderNav();
    if (typeof host.setCrumb === "function") host.setCrumb("Notices & Warnings", "Discipline");
    var view = host.document && host.document.getElementById("view");
    if (!view) return;
    try { view.innerHTML = viewHtml(host); }
    catch (err) { view.innerHTML = '<div class="card"><div class="card-b">The notices screen did not draw: ' + esc(err && err.message) + "</div></div>"; }
  }

  function load(host) {
    var st = state(host);
    st.loading = true;
    return call(host, { action: "list" }).then(function (j) {
      st.notices = j.notices || [];
      st.error = "";
      st.loading = false;
      rerender(host);
    }).catch(function (err) {
      st.loading = false;
      st.error = str(err && err.message);
      rerender(host);
    });
  }

  function ensurePdf(host) {
    if (host.PDFLib) return Promise.resolve(host.PDFLib);
    if (typeof PDFLib !== "undefined") { host.PDFLib = PDFLib; return Promise.resolve(PDFLib); }
    return new Promise(function (resolve, reject) {
      var doc = host.document;
      var s = doc.createElement("script");
      s.src = "/pdf-lib.min.js";
      s.onload = function () {
        var lib = host.PDFLib || (typeof PDFLib !== "undefined" ? PDFLib : null);
        if (!lib) reject(new Error("The PDF maker did not start."));
        else { host.PDFLib = lib; resolve(lib); }
      };
      s.onerror = function () { reject(new Error("Could not load the PDF maker.")); };
      (doc.head || doc.documentElement).appendChild(s);
    });
  }

  function downloadPdf(host, notice) {
    var pdf = host.hrNoticePdf || (typeof window !== "undefined" ? window.hrNoticePdf : null);
    if (!pdf) { toast(host, "The PDF maker did not load. Reload the portal.", "err"); return Promise.resolve(); }
    return ensurePdf(host).then(function (lib) {
      return pdf.buildNoticePdf(notice, lib);
    }).then(function (bytes) {
      var blob = new Blob([bytes], { type: "application/pdf" });
      var url = URL.createObjectURL(blob);
      var a = host.document.createElement("a");
      a.href = url;
      a.download = "notice.pdf";
      host.document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    }).catch(function (err) {
      toast(host, err.message || "Could not build the PDF.", "err");
    });
  }

  function fetchNotice(host, id) {
    return call(host, { action: "get", id: id }).then(function (j) { return j.notice; });
  }

  function showQr(host, url, notice) {
    var doc = host.document;
    var svg = "";
    var qr = host.hrQr;
    if (qr && typeof qr.svg === "function" && url) {
      try { svg = qr.svg(url, { px: 220, title: "QR code: sign this notice on the office iPad" }); }
      catch (e) { svg = ""; }
    }
    var body = qrPanelHtml(url, svg, host.hrScreen && notice ? host.hrScreen.slot({ ref: "notice:" + notice.id, url: url, person: ((notice.signers || [])[0] || {}).name, what: notice.title }) : "");
    if (typeof host.openModal === "function") host.openModal({ title: "Office iPad QR", body: body });
    else {
      var view = doc.getElementById("view");
      if (view) view.insertAdjacentHTML("afterbegin", '<div class="card"><div class="card-b">' + body + "</div></div>");
    }
    var copy = doc.getElementById("ns-qr-copy");
    var png = doc.getElementById("ns-qr-png");
    if (copy) copy.onclick = function () {
      var done = function () { toast(host, "Link copied.", "ok"); };
      var nav = host.navigator;
      if (nav && nav.clipboard && nav.clipboard.writeText) nav.clipboard.writeText(url).then(done, done);
      else done();
    };
    if (png) png.onclick = function () {
      if (!qr || typeof qr.encode !== "function") { toast(host, "The QR maker did not load.", "err"); return; }
      var a = doc.createElement("a");
      a.href = qrPngDataUrl(doc, qr, url, 640);
      a.download = "notice-qr.png";
      a.click();
    };
  }

  function openQr(host, id) {
    var st = state(host);
    if (st.detail && st.detail.id === id && st.detail.url) { showQr(host, st.detail.url, st.detail); return; }
    fetchNotice(host, id).then(function (notice) {
      if (st.mode === "detail") { st.detail = notice; rerender(host); }
      if (!notice.url) { toast(host, "This notice has no shareable link.", "err"); return; }
      showQr(host, notice.url, notice);
    }).catch(function (err) { toast(host, err.message, "err"); });
  }

  function openPdf(host, id) {
    var st = state(host);
    var ready = st.detail && st.detail.id === id ? Promise.resolve(st.detail) : fetchNotice(host, id);
    ready.then(function (notice) { return downloadPdf(host, notice); }).catch(function (err) { toast(host, err.message, "err"); });
  }

  function syncDraft(host) {
    var form = host.document && host.document.getElementById("ns-form");
    if (form) state(host).draft = fieldsFromDom(form);
  }

  function onClick(host, t) {
    var st = state(host);
    if (t.hasAttribute("data-ns-new")) {
      st.mode = "edit";
      st.draft = blankDraft();
      rerender(host);
      return;
    }
    if (t.hasAttribute("data-ns-cancel") || t.hasAttribute("data-ns-back")) {
      st.mode = "list";
      rerender(host);
      return;
    }
    if (t.hasAttribute("data-ns-refresh")) { load(host); return; }
    if (t.hasAttribute("data-ns-add")) {
      syncDraft(host);
      var kind = t.getAttribute("data-ns-add");
      if (kind === "prompt") st.draft.prompts.push({ label: "", helper: "", required: true });
      else if (kind === "signer") st.draft.signers.push({ name: "", role: "" });
      else if (kind === "bullets") st.draft.sections.push({ type: "bullets", items: [] });
      else if (kind === "table") st.draft.sections.push({ type: "table", title: "", headers: [], rows: [], footer: [] });
      else st.draft.sections.push({ type: "paragraph", text: "" });
      rerender(host);
      return;
    }
    if (t.hasAttribute("data-ns-remove")) {
      syncDraft(host);
      var parts = str(t.getAttribute("data-ns-remove")).split(":");
      var idx = parseInt(parts[1], 10);
      var bag = parts[0] === "prompt" ? st.draft.prompts : parts[0] === "signer" ? st.draft.signers : st.draft.sections;
      if (bag && idx >= 0) bag.splice(idx, 1);
      rerender(host);
      return;
    }
    if (t.hasAttribute("data-ns-save")) {
      syncDraft(host);
      var made = payloadFromDraft(st.draft);
      if (!made.ok) { toast(host, made.error, "err"); return; }
      t.disabled = true;
      call(host, made.body).then(function (j) {
        st.mode = "list";
        st.draft = blankDraft();
        toast(host, "Notice created. Show this QR on the office iPad.", "ok");
        return load(host).then(function () { showQr(host, j.url, { id: j.id, title: made.body.title, signers: made.body.signers }); });
      }).catch(function (err) {
        t.disabled = false;
        toast(host, err.message, "err");
      });
      return;
    }
    if (t.hasAttribute("data-ns-open")) {
      var id = t.getAttribute("data-ns-open");
      fetchNotice(host, id).then(function (notice) {
        st.detail = notice;
        st.mode = "detail";
        rerender(host);
      }).catch(function (err) { toast(host, err.message, "err"); });
      return;
    }
    if (t.hasAttribute("data-ns-qr")) { openQr(host, t.getAttribute("data-ns-qr")); return; }
    if (t.hasAttribute("data-ns-pdf")) { openPdf(host, t.getAttribute("data-ns-pdf")); }
  }

  function ensureNav(host) {
    var doc = host.document;
    var nav = doc && doc.getElementById("nav");
    if (!nav) return;
    var S = bindStore(host);
    var btn = nav.querySelector('[data-nav="' + VIEW + '"]');
    if (!btn) {
      btn = doc.createElement("button");
      btn.type = "button";
      btn.setAttribute("data-nav", VIEW);
      var after = nav.querySelector('[data-nav="discipline"]') || nav.querySelector('[data-nav="writeups"]') || nav.querySelector('[data-nav="nte"]');
      if (after && after.parentNode) after.parentNode.insertBefore(btn, after.nextSibling);
      else nav.appendChild(btn);
    }
    var open = (state(host).notices || []).filter(function (n) { return n && n.status && n.status !== "completed"; }).length;
    btn.className = "nav-i" + (S.ui && S.ui.view === VIEW ? " on" : "");
    btn.innerHTML = '<svg><use href="#i-warn"/></svg><span>Notices &amp; Warnings</span>' + (open ? '<span class="cnt">' + open + "</span>" : "");
  }

  function attach(host) {
    host = host || (typeof window !== "undefined" ? window : null);
    if (!host || host.__hrNoticeAdminAttached) return api;
    if (typeof host.renderNav === "function" && !host.renderNav._hrNotice) {
      var origNav = host.renderNav;
      host.renderNav = function () {
        var out = origNav.apply(this, arguments);
        try { ensureNav(host); } catch (e) {}
        return out;
      };
      host.renderNav._hrNotice = true;
    }
    if (typeof host.go === "function" && !host.go._hrNotice) {
      var origGo = host.go;
      host.go = function (view) {
        if (view === VIEW) {
          var S = bindStore(host);
          S.ui.view = VIEW;
          if (typeof host.scrollTo === "function") host.scrollTo(0, 0);
          var st = state(host);
          if (st.mode === "edit") { rerender(host); return; }
          load(host);
          return;
        }
        return origGo.apply(this, arguments);
      };
      host.go._hrNotice = true;
    }
    if (typeof host.render === "function" && !host.render._hrNotice) {
      var origRender = host.render;
      host.render = function () {
        var S = bindStore(host);
        if (S.ui && S.ui.view === VIEW) {
          var typing = host.document && host.document.activeElement && host.document.activeElement.closest
            && host.document.activeElement.closest("#ns-form input, #ns-form textarea");
          if (typing && state(host).mode === "edit") {
            if (typeof host.renderNav === "function") host.renderNav();
            return;
          }
          rerender(host);
          return;
        }
        return origRender.apply(this, arguments);
      };
      host.render._hrNotice = true;
    }
    if (host.document && !host.__hrNoticeClicks) {
      host.__hrNoticeClicks = true;
      host.document.addEventListener("click", function (ev) {
        var t = ev.target && ev.target.closest
          ? ev.target.closest("[data-ns-new],[data-ns-cancel],[data-ns-back],[data-ns-refresh],[data-ns-add],[data-ns-remove],[data-ns-save],[data-ns-open],[data-ns-qr],[data-ns-pdf]")
          : null;
        if (!t) return;
        onClick(host, t);
      });
    }
    try { ensureNav(host); } catch (e) {}
    host.__hrNoticeAdminAttached = true;
    api.attached = true;
    return api;
  }

  var api = {
    VIEW: VIEW,
    __booted: false,
    attached: false,
    attach: attach,
    blankDraft: blankDraft,
    detailHtml: detailHtml,
    fieldsFromDom: fieldsFromDom,
    formHtml: formHtml,
    listHtml: listHtml,
    payloadFromDraft: payloadFromDraft,
    qrPaintPlan: qrPaintPlan,
    qrPanelHtml: qrPanelHtml,
    qrPngDataUrl: qrPngDataUrl,
    statusLabel: statusLabel,
  };
  return api;
});
