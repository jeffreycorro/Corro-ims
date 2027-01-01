/**
 * Renew an ending contract from the Dashboard (2027-01-02).
 *
 * One short form, filled from the 201 file by contractAuto (index.html). Its
 * button takes the contract number, puts the contract on the register and
 * starts the signing of hr-contract-sign.js, so the QR code shows by itself.
 *
 * The register entry carries `renewal: {start, end, prior, project}`. Once all
 * three have signed, settle() puts the new contract on the 201 file, which is
 * what takes the person off the Dashboard's list. Until then the 201 still
 * says the old contract is ending, because it is.
 *
 * Project-based contracts only: that is the one form written as a renewal. The
 * others open the contract composer as before.
 *
 * Loaded by claude-shim.js after hr-contract-sign.js, before hr-home.js.
 */
/* global S, TODAY, flipName, peso */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof window !== "undefined" && window && window.document) {
    window.hrRenew = api;
    var go = function () { try { api.attach(window); } catch (e) { /* the composer still makes contracts */ } };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
    else go();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var FORM = "t_projrenew_ccd";
  var FRESH_MS = 20000;
  var state = { signings: {}, at: 0, busy: null, settling: {} };

  function str(v) { return v == null ? "" : String(v); }
  function esc(s) {
    return str(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; });
  }
  function vals(o) { return Object.keys(o || {}).map(function (k) { return o[k]; }).filter(Boolean); }
  function copy(o) { return JSON.parse(JSON.stringify(o)); }

  /* ---- what the register says ---- */

  function renewals(store) {
    return vals(store.docreg).filter(function (d) {
      return d.seriesKey === "CON" && d.renewal && d.status !== "Void" && d.status !== "Superseded" && d.approverStatus !== "Rejected";
    });
  }
  /* A renewal signed on paper is recorded on the 201 by hand, under its number. */
  function onFile(store, d) {
    var e = (store.employees || {})[d.empId];
    return !!d.renewal.filed || !!(e && (e.contracts || []).some(function (c) { return c && c.no && c.no === d.no; }));
  }
  function openFor(store, empId) {
    return renewals(store).filter(function (d) { return d.empId === empId && !onFile(store, d); })
      .sort(function (a, b) { return str(b.date).localeCompare(str(a.date)); })[0] || null;
  }
  function forNotary(store) {
    return renewals(store).filter(function (d) { return d.renewal.filed && !d.notarizedOn; });
  }
  function canRenew(e, c, projectBased) {
    return !!(e && c && (c.k === "expired" || c.k === "expiring") && projectBased(e.status));
  }
  function progress(d) {
    var s = state.signings[d.id];
    if (!s) return { sev: "acc", label: "Renewal made" };
    if (s.status === "Expired") return { sev: "warn", label: "QR expired" };
    if (s.status === "Signed") return { sev: "ok", label: "Everyone signed" };
    return s.turn ? { sev: "acc", label: "Next to sign: " + s.turn.name } : { sev: "acc", label: "Renewal made" };
  }

  /* ---- the signed renewal goes on the 201 file ---- */

  function filed(e, d, today) {
    var out = copy(e), r = d.renewal;
    out.contracts = (out.contracts || []).slice();
    /* the old contract may be only on the record itself: keep it in the list */
    if (!out.contracts.length && (out.contractNo || out.contractEnd)) {
      out.contracts.push({ no: str(out.contractNo), start: str(out.contractStart), end: str(out.contractEnd), link: "" });
    }
    if (!out.contracts.some(function (c) { return c && c.no === d.no; })) {
      out.contracts.push({ no: d.no, start: r.start, end: r.end, link: "", title: d.title });
    }
    if (r.project && r.project !== out.project) { out.project = r.project; out.projectLocation = ""; }
    out.docs = out.docs || {};
    if (!out.docs.contract || out.docs.contract.s !== "on") out.docs.contract = Object.assign({}, out.docs.contract, { s: "on", filed: today });
    return out;
  }
  /* The president signed with his own sign-in, so the contract does not wait
     for him again in the Approver. */
  function closed(d, signing, today) {
    var who = (signing.signers || []).filter(function (s) { return s.key === "company"; })[0] || {};
    return Object.assign({}, copy(d), {
      renewal: Object.assign({}, d.renewal, { filed: today }),
      status: "Acknowledged", approverStatus: "Approved", approvedBy: str(who.name), approvedAt: str(who.signedAt), approvedVia: "signed on the iPad, " + signing.id,
    });
  }
  function settle(host) {
    var done = [];
    return renewals(S).reduce(function (wait, d) {
      var s = state.signings[d.id], e = S.employees[d.empId];
      if (!s || s.status !== "Signed" || !e || d.renewal.filed || state.settling[d.id]) return wait;
      state.settling[d.id] = true;
      return wait.then(function () { return host.contractSync(filed(e, d, TODAY)); })
        .then(function () { return host.put("docreg", d.id, closed(S.docreg[d.id] || d, s, TODAY)); })
        .then(function () { done.push(d.no); })
        .catch(function () { delete state.settling[d.id]; });
    }, Promise.resolve()).then(function () {
      if (done.length) host.toast(done.length === 1 ? "Contract " + done[0] + " is signed and on the 201 file. It is ready for the notary." : done.length + " signed contracts are on the 201 files, ready for the notary.", "ok");
      return done.length;
    });
  }

  function idle() { return typeof document !== "undefined" && !document.querySelector("#modal-root .modal") && (S.ui.view === "dash" || S.ui.view === "contracts"); }

  function refresh(host, force) {
    if (state.busy) return state.busy;
    if (!force && Date.now() - state.at < FRESH_MS) return Promise.resolve();
    var ids = renewals(S).filter(function (d) { return !d.renewal.filed; }).map(function (d) { return d.id; });
    state.at = Date.now();
    if (!ids.length) return Promise.resolve();
    var before = JSON.stringify(state.signings);
    state.busy = host.hrContractSign.call(host, { action: "status", regIds: ids.slice(0, 200) }).then(function (out) {
      state.signings = {};
      (out.signings || []).forEach(function (s) { if (!state.signings[s.regId]) state.signings[s.regId] = s; });
      return settle(host);
    }).then(function (n) {
      if ((n || before !== JSON.stringify(state.signings)) && idle()) host.render();
    }).catch(function () { /* the list still shows, without who signs next */ }).then(function () { state.busy = null; });
    return state.busy;
  }

  /* ---- the form ---- */

  function start(host, e) {
    var tpl = S.templates[FORM], auto = host.contractAuto(e, tpl, tpl.body), v = {}, last = host.lastContract(e) || {};
    auto.rows.forEach(function (r) { v[r.t] = r.raw; });
    return {
      tpl: tpl, notes: auto.notes, last: last,
      v: {
        start: v.CONTRACT_START || "", end: v.CONTRACT_END || "", project: v.PROJECT || "", location: v.PROJECT_LOCATION || "",
        position: v.POSITION || "", address: v.HOME_ADDRESS || "", prior: v.PRIOR_CONTRACT_NO || "", witness: str(S.settings.hrHead),
      },
    };
  }
  function rateOn(host, e, day) { return host.rateAsOf(e, day || TODAY) || host.currentRate(e) || {}; }

  /* The contract's wording. The rate is never typed here: it is the rate
     register's own on the day the contract starts. */
  function wording(host, e, tpl, v, no) {
    var r = rateOn(host, e, v.start), allow = r.allowance > 0 ? r.allowance : e.allowance || 0;
    return host.mergeDoc(tpl.body, host.mergeCtx(e, {
      DOC_NO: no, PRIOR_CONTRACT_NO: v.prior, CONTRACT_START: host.longDate(v.start), CONTRACT_END: host.longDate(v.end),
      PROJECT: v.project, PROJECT_LOCATION: v.location, POSITION: v.position, HOME_ADDRESS: v.address, ADDRESS: v.address,
      DAILY_RATE: r.rate ? peso(r.rate) : "", RATE_WORDS: r.rate ? host.pesoWords(r.rate) : "",
      ALLOWANCE: allow ? peso(allow) : "N/A", ALLOWANCE_WORDS: allow ? host.pesoWords(allow) : "N/A",
    }));
  }

  var ASK = [["start", "the start date"], ["end", "the end date"], ["project", "the project"], ["location", "the project's location"], ["position", "the position"],
    ["address", "the home address"], ["prior", "the previous contract number"], ["witness", "the witness"]];
  function problems(v, rate, text) {
    var need = ASK.filter(function (a) { return !str(v[a[0]]).trim(); }).map(function (a) { return a[1]; });
    if (!rate.rate) need.push("a rate on the rate register");
    if (need.length) return "Still needed: " + need.join(", ") + ".";
    if (rate.rateType === "Monthly") return "This form states a daily wage, but the rate on file is monthly. Use the full editor and choose another form.";
    if (v.end <= v.start) return "The end date has to be after the start date.";
    var left = str(text).match(/\{\{([A-Z_]+)\}\}/g);
    if (left) return "Still blank on the contract: " + left.filter(function (x, i) { return left.indexOf(x) === i; }).map(function (x) { return x.replace(/[{}]/g, "").toLowerCase().replace(/_/g, " "); }).join(", ") + ".";
    return "";
  }

  function field(id, label, html, hint) { return '<div class="f"><label for="' + id + '">' + esc(label) + "</label>" + html + (hint ? '<span class="hint">' + esc(hint) + "</span>" : "") + "</div>"; }
  function input(k, v, type, more) { return '<input id="rn-' + k + '" data-rn-f="' + k + '" type="' + (type || "text") + '" value="' + esc(v) + '"' + (more || "") + ">"; }

  function open(host, empId) {
    var e = S.employees[empId];
    if (!e) return;
    var already = openFor(S, empId);
    if (already) { host.reopenDoc(already.id); return; }
    if (!S.templates[FORM]) { composer(host, empId); return; }
    var f = start(host, e), v = f.v, name = flipName(e.name), rate = rateOn(host, e, v.start);
    var names = host.projectNames();
    if (v.project && names.indexOf(v.project) < 0) names.unshift(v.project);
    var pick = '<select id="rn-project" data-rn-f="project"><option value="">Choose the project</option>' + names.map(function (n) { return "<option" + (n === v.project ? " selected" : "") + ">" + esc(n) + "</option>"; }).join("") + "</select>";
    host.openModal({
      title: "Renew contract: " + name, wide: true,
      body: '<div class="stack"><div class="note">Filled from the 201 file. Check it, then press the button: the contract gets its number and the QR code for signing shows right away.'
        + (f.last.end ? " The last contract" + (f.last.no ? ", <b>" + esc(f.last.no) + "</b>," : "") + " ends on <b>" + esc(host.longDate(f.last.end)) + "</b>." : "") + "</div>"
        + f.notes.map(function (n) { return '<div class="note" style="border-left-color:var(--warn)">' + esc(n) + "</div>"; }).join("")
        + '<div class="grid2">'
        + field("rn-start", "New contract starts", input("start", v.start, "date"))
        + field("rn-end", "New contract ends", input("end", v.end, "date"), "same length as the last one unless you change it")
        + field("rn-project", "Project", pick, "a new project also goes on the 201 file once the contract is signed")
        + field("rn-location", "Project location", input("location", v.location))
        + field("rn-position", "Position", input("position", v.position))
        + '<div class="f"><label>Daily rate and allowance</label><input id="rn-rate" disabled><span class="hint">from the rate register; a raise goes through a salary increase first</span></div>'
        + field("rn-address", "Home address", input("address", v.address))
        + field("rn-prior", "Previous contract no.", input("prior", v.prior))
        + '<div class="f"><label>Witness</label>' + host.namePick("rn-witness", v.witness, { out: true }) + "</div>"
        + '</div><div class="note" id="rn-msg" style="border-left-color:var(--crit)" hidden></div>'
        + '<details id="rn-see"><summary style="cursor:pointer;font-weight:600">Read the contract first</summary><div id="rn-paper" style="margin-top:10px"></div></details></div>',
      foot: '<button class="btn" id="rn-201">201 file</button><button class="btn" id="rn-full">Full editor</button><button class="btn pri" id="rn-go">Make contract and QR code</button>',
    });
    var $ = function (id) { return host.document.getElementById(id); };
    var read = function () {
      host.document.querySelectorAll("[data-rn-f]").forEach(function (el) { v[el.dataset.rnF] = str(el.value).trim(); });
      v.witness = str($("rn-witness").value).trim();
      rate = rateOn(host, e, v.start);
      return wording(host, e, f.tpl, v, host.peekNo("CON"));
    };
    var say = function (t) { $("rn-msg").textContent = t; $("rn-msg").hidden = !t; };
    var draw = function () {
      var text = read(), allow = rate.allowance > 0 ? rate.allowance : e.allowance || 0;
      $("rn-rate").value = rate.rate ? peso(rate.rate) + (rate.rateType === "Monthly" ? " a month" : " a day") + (allow ? " + " + peso(allow) + " allowance" : ", no allowance") : "No rate on file";
      say(problems(v, rate, text));
      if ($("rn-see").open) $("rn-paper").innerHTML = host.pfWrap(host.paperBody(text, { seriesKey: "CON", no: host.peekNo("CON"), title: f.tpl.formTitle || f.tpl.name, tplId: FORM, kind: "contract" }));
    };
    host.document.querySelectorAll("[data-rn-f]").forEach(function (el) {
      el.addEventListener("change", function () {
        if (el.dataset.rnF === "project") { var p = host.projectByName(el.value); $("rn-location").value = (p && p.location) || ""; }
        draw();
      });
    });
    $("rn-see").addEventListener("toggle", draw);
    $("rn-201").onclick = function () { host.closeModal(); host.go("employees", empId); };
    $("rn-full").onclick = function () { host.closeModal(); composer(host, empId); };
    $("rn-go").onclick = function () {
      var bad = problems(v, rate, read());
      if (bad) { say(bad); return; }
      $("rn-go").disabled = true;
      $("rn-go").textContent = "Making the contract…";
      make(host, e, f.tpl, v).catch(function (err) {
        if (!$("rn-go")) { host.toast(str(err && err.message), "err"); return; }
        $("rn-go").disabled = false;
        $("rn-go").textContent = "Make contract and QR code";
        say(str(err && err.message) || "The contract was not saved. Try again.");
      });
    };
    draw();
  }

  function composer(host, empId) { S.ui.cmode = "gen"; S.ui.genEmp = empId; S.ui.genTpl = ""; host.go("contracts"); }

  /* Number, register, then the signing. If the signing cannot start, the
     contract is still on the register and its window offers Start signing. */
  function make(host, e, tpl, v) {
    var rec;
    return Promise.resolve(host.allocate("CON", {
      title: tpl.formTitle || tpl.name, empId: e.id, tags: [e.dept, e.status].filter(Boolean), status: "Draft", date: TODAY,
    })).then(function (entry) {
      if (!entry) throw new Error("No contract number was given. Try again.");
      rec = Object.assign({}, entry, {
        status: "Issued", kind: "contract", tplId: tpl.id || FORM, formKey: "", body: wording(host, e, tpl, v, entry.no),
        renewal: { start: v.start, end: v.end, prior: v.prior, project: v.project },
      });
      return host.put("docreg", rec.id, rec);
    }).then(function () { return blanks(host, e, v); }).then(function () {
      return host.hrContractSign.start(host, S.docreg[rec.id] || rec, v.witness).then(function () { state.at = 0; }, function (err) { host.toast(rec.no + " is made, but its QR code is not: " + str(err && err.message), "err"); });
    }).then(function () {
      host.render();
      host.reopenDoc(rec.id);
      return rec;
    });
  }
  /* What was blank before is kept, so it is not typed again next time. */
  function blanks(host, e, v) {
    var now = S.employees[e.id], fill = {}, p = host.projectByName(v.project), jobs = [];
    if (now && !str(now.address).trim()) fill.address = v.address;
    if (now && !str(now.position).trim()) fill.position = v.position;
    if (Object.keys(fill).length) jobs.push(host.put("employees", now.id, Object.assign(copy(now), fill)));
    if (p && !p.location) jobs.push(host.put("projects", p.id, Object.assign(copy(p), { location: v.location })));
    return Promise.all(jobs);
  }

  function notarized(host, id) {
    var d = S.docreg[id];
    if (!d) return Promise.resolve();
    return Promise.resolve(host.put("docreg", id, Object.assign(copy(d), { notarizedOn: TODAY }))).then(function () {
      host.toast(d.no + " is marked notarized.", "ok");
      host.closeModal();
      host.render();
    });
  }

  function attach(host) {
    if (host.__hrRenewAttached || typeof host.contractAuto !== "function") return;
    host.__hrRenewAttached = true;
    /* capture: the Renew button on Contracts has its own handler on the button */
    host.document.addEventListener("click", function (ev) {
      var t = ev.target.closest && ev.target.closest("[data-gen-contract],[data-renew],[data-renew-doc]");
      if (!t) return;
      var id = t.dataset.renew || t.dataset.genContract;
      if (t.dataset.genContract) {
        var e = S.employees[id];
        if (!canRenew(e, e && host.contractState(e), host.statusIsProjectBased)) return;
      }
      ev.preventDefault();
      ev.stopPropagation();
      if (t.dataset.renewDoc) host.reopenDoc(t.dataset.renewDoc);
      else open(host, id);
    }, true);
  }

  return {
    attach: attach, canRenew: canRenew, closed: closed, filed: filed, forNotary: forNotary, make: make, notarized: notarized, open: open, openFor: openFor,
    problems: problems, progress: progress, refresh: refresh, renewals: renewals, settle: settle, state: state, wording: wording,
  };
});
