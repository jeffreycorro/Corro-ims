/**
 * Contracts signed on the office iPad in order: employee, president, witness.
 *
 * Adds a "Sign on the iPad" panel to the window of a contract that is still
 * waiting for approval. HR checks the witness's name and starts the signing;
 * the panel then shows the QR of the person whose turn it is, and only
 * theirs. contract.html is the page the QR opens. Once the president's
 * signature is stamped the old way, this panel does not show.
 *
 * Needs public.hr_contract_signs (supabase/migrations/20261228000001_hr_contract_sign.sql).
 * Loaded by claude-shim.js after hr-doc-sign.js. Does not rewrite the artifact.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof window !== "undefined" && window) {
    window.hrContractSign = api;
    var go = function () {
      try { api.attach(window); } catch (e) { /* the page keeps working without it */ }
    };
    if (typeof document !== "undefined" && document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
    else go();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /* Same constants as netlify/lib/contract-sign.js. */
  var CLEAR = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

  function str(v) { return v == null ? "" : String(v); }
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

  function eligible(rec) {
    return !!(rec && rec.seriesKey === "CON" && rec.id && !rec.pdfIncludesSignature
      && rec.status !== "Void" && rec.status !== "Superseded" && rec.approverStatus !== "Rejected");
  }

  /* One row of printed signature lines: [name, role, picture]. Puts a clear
     mark on the company's and the employee's line, and on the first witness
     line, which also gets the witness's printed name. */
  function markColumns(cols, st) {
    return (cols || []).map(function (c) {
      var name = str(Array.isArray(c) ? c[0] : c && c.name);
      var role = str(Array.isArray(c) ? c[1] : c && c.role);
      var key = "";
      if (/\bnotary\b/i.test(role)) key = "";
      else if (/\bwitness\b/i.test(role)) key = "witness";
      else if (/\bemployee\b/i.test(role)) key = "employee";
      else if (/president|\bceo\b|^for (the company|corro)/i.test(role)) key = "company";
      if (!key || st.used[key]) return [name, role, CLEAR];
      st.used[key] = true;
      if (key === "witness") name = st.witness;
      else if (name) st.names[key] = name;
      return [name, role, CLEAR + "#" + key];
    });
  }

  /* The contract drawn from its own wording, before any signature. */
  function draw(host, rec, witness) {
    var st = { used: {}, names: {}, witness: witness };
    var orig = host.pfSignPlain;
    host.pfSignPlain = function (cols) { return orig.call(host, markColumns(cols, st)); };
    try {
      /* without the red "FOR APPROVAL" band: this sheet is what the notary gets */
      return { html: host.paperBody(rec.body, Object.assign({}, rec, { approverStatus: "" })), names: st.names };
    } finally {
      host.pfSignPlain = orig;
    }
  }

  function call(host, body) {
    return host.fetch("/.netlify/functions/contract-sign", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (res.ok) return j;
        var msg = str(j.error);
        if (/hr_contract_signs|does not exist|schema cache/i.test(msg)) msg = "iPad contract signing is not switched on yet: its table has to be added in Supabase first.";
        throw new Error(msg || "The HR server said no (" + res.status + ").");
      });
    });
  }

  function storeOf(host) {
    var a = host.hrApprover;
    return (a && typeof a.bindStore === "function" ? a.bindStore(host) : host.S) || {};
  }

  function panelHtml(host, rec, signing, witness, error) {
    var h = '<div class="note" id="cs-panel" style="margin-bottom:12px"><b>Sign on the iPad</b> — employee, then president, then witness.';
    if (signing) {
      h += '<div style="margin-top:6px">' + signing.signers.map(function (s) {
        return (s.signedAt ? "✓ " : "○ ") + esc(s.name) + " (" + esc(s.role) + ")";
      }).join("<br>") + "</div>"
        + '<div class="hint" style="margin-top:4px">Photo: ' + (signing.photo === "taken" ? "attached" : signing.photo === "declined" ? "declined" : "not taken yet") + "</div>";
      if (signing.turn && signing.turn.url) {
        var svg = "";
        try { svg = host.hrQr.svg(signing.turn.url, { px: 196, title: "QR code for " + signing.turn.name }); } catch (e) { svg = ""; }
        h += '<div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-top:10px">'
          + (svg ? '<div style="background:#fff;padding:4px;border-radius:6px;line-height:0">' + svg + "</div>" : "")
          + '<div style="flex:1;min-width:180px"><b>Next: ' + esc(signing.turn.name) + '</b><div class="hint" style="margin-top:4px">Scan with the iPad\'s camera, or open it here if this is the iPad.'
          + (signing.turn.key === "company" ? " This step needs the president's own portal sign-in on that device." : "") + "</div>"
          + '<a class="btn" style="margin-top:8px" href="' + esc(signing.turn.url) + '" target="_blank" rel="noopener">Open on this device</a></div></div>'
          /* the president signs with his own sign-in, which the tablet does not hold */
          + (host.hrScreen && signing.turn.key !== "company" ? host.hrScreen.slot({ ref: "contract:" + signing.id + ":" + signing.turn.key, url: signing.turn.url, person: signing.turn.name, what: "Contract " + str(rec.no),
            onSigned: function () { if (host.document.querySelector("#cs-panel")) load(host, rec); } }) : "");
      } else if (signing.status === "Expired") {
        h += '<div class="hint" style="margin-top:6px">This signing expired. Stop it and start again.</div>';
      }
      var all = signing.status === "Signed";
      if (all) h += '<div style="margin-top:8px"><b>Everyone has signed.</b> ' + (rec.notarizedOn ? "Notarized on " + esc(rec.notarizedOn) + "." : "Print it for the notary. The QR code on the paper opens this contract again, for HR only.") + "</div>";
      h += '<div class="row" style="margin-top:8px;flex-wrap:wrap;gap:6px"><a class="btn' + (all && !rec.notarizedOn ? " pri" : "") + '" href="/contract#f=' + esc(signing.id) + '" target="_blank" rel="noopener">' + (all ? "Print for the notary" : "Contract and attachment") + "</a>"
        + (all && !rec.notarizedOn && host.hrRenew ? '<button class="btn" id="cs-notary">It is notarized</button>' : "")
        + '<button class="btn" id="cs-refresh">Refresh</button>' + (signing.status !== "Signed" ? '<button class="btn" id="cs-stop">Stop this signing</button>' : "") + "</div>";
    } else {
      h += '<div class="f" style="margin-top:8px"><label for="cs-wit">Witness (full name)</label>' + namePick("cs-wit", witness, { out: true }) + '</div>'
        + '<div class="row" style="margin-top:8px"><button class="btn pri" id="cs-start">Start signing</button></div>';
    }
    if (error) h += '<div class="hint" style="margin-top:6px;color:#9c3131">' + esc(error) + "</div>";
    return h + "</div>";
  }

  function presidentSigned(signing) {
    return !!signing && (signing.signers || []).some(function (s) { return s.key === "company" && s.signedAt; });
  }

  function show(host, rec, signing, error) {
    var body = host.document.querySelector("#modal-root .modal .modal-b");
    if (!body) return;
    var witness = str((storeOf(host).settings || {}).hrHead);
    var box = host.document.createElement("div");
    box.innerHTML = panelHtml(host, rec, signing, witness, error);
    var panel = box.firstChild;
    /* signed there, so nothing waits in the Approver */
    var note = body.querySelector("[data-sf-note]");
    if (note && presidentSigned(signing)) note.innerHTML = "<b>Jeffrey signed it on the iPad.</b> Print it from the panel here.";
    var old = body.querySelector("#cs-panel");
    if (old) old.parentNode.replaceChild(panel, old);
    else body.insertBefore(panel, body.firstChild);
    var oops = function (err) { show(host, rec, signing, str(err && err.message)); };
    var on = function (id, fn) { var b = panel.querySelector(id); if (b) b.onclick = function () { b.disabled = true; fn(); }; };
    on("#cs-refresh", function () { load(host, rec); });
    on("#cs-notary", function () { host.hrRenew.notarized(host, rec.id).catch(oops); });
    on("#cs-stop", function () {
      if (typeof host.confirm === "function" && !host.confirm("Stop this signing? Signatures already given on it will no longer count.")) { show(host, rec, signing); return; }
      call(host, { action: "stop", regId: rec.id }).then(function () { load(host, rec); }).catch(oops);
    });
    on("#cs-start", function () { start(host, rec, panel.querySelector("#cs-wit").value).then(function (s) { show(host, rec, s); }).catch(oops); });
  }

  function start(host, rec, witness) {
    if (!str(rec.body)) return Promise.reject(new Error("This contract has no wording on the register. Issue it from the contract composer first."));
    if (!str(witness).trim()) return Promise.reject(new Error("Type the witness's full name."));
    var drawn = draw(host, rec, str(witness).trim());
    return call(host, {
      action: "create", regId: rec.id, html: drawn.html, css: host.hrDocSign ? host.hrDocSign.formCss(host) : "",
      empName: drawn.names.employee, companyName: drawn.names.company, witnessName: witness,
    }).then(function (out) { return out.signing; });
  }

  function load(host, rec) {
    return call(host, { action: "status", regIds: [rec.id] })
      .then(function (out) { show(host, rec, (out.signings || [])[0] || null); })
      .catch(function (err) { show(host, rec, null, str(err && err.message)); });
  }

  function attach(host) {
    if (!host || host.__hrContractSignAttached || typeof host.reopenDoc !== "function") return api;
    host.__hrContractSignAttached = true;
    var orig = host.reopenDoc;
    host.reopenDoc = function (id) {
      var out = orig.apply(this, arguments);
      var reg = (storeOf(host).docreg || {})[id];
      var rec = reg ? Object.assign({ id: id }, reg) : null;
      if (eligible(rec)) load(host, rec);
      return out;
    };
    return api;
  }

  var api = { CLEAR: CLEAR, attach: attach, call: call, draw: draw, eligible: eligible, markColumns: markColumns, panelHtml: panelHtml, start: start };
  return api;
});
