/**
 * Written reminders, clearance forms, resignation letters and their acceptance,
 * signed on HR's screen or the office iPad (2027-01-02).
 *
 * Jeffrey, 2 Jan 2027: "All signatures and paperwork of hr should be made in
 * portal to lessen. Paperworks and uploading".
 *
 * Each signature is kept on the record as ink = {who: {name, img, at}}; who is
 * an employee id (reminder), a row number (clearance) or "employee"
 * (acceptance). After the last one the signed form is made once, stored in the
 * 201 folder and ticked on the checklist, as an uploaded scan would be.
 * These papers have no line for Jeffrey, so they do not go to the Approver.
 *
 * index.html draws the forms and asks this file for the ink. Loaded by
 * claude-shim.js after hr-emp-sign.js.
 */
/* global S, put, openModal, closeModal, longDate, CLEARANCE_ROWS, remRecipients, remEditor, reminderPaper, remShownNo, printClearance, printALR, pfSign, regFor, atWork, TODAY */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof window !== "undefined" && window) { window.hrPapers = api; document.addEventListener("click", api.onClick); }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var ROW = { CLR: "clearance", ALR: "resignacc" }, NAME = { CLR: "Employee Clearance Form", ALR: "Acceptance of Resignation" };
  function str(v) { return v == null ? "" : String(v); }
  function esc(s) { return str(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function es() { return window.hrEmpSign; }
  function now() { return es().manila() + "+08:00"; }
  function saved(ok) { if (ok === false || (ok && ok.ok === false)) throw new Error("It did not save. Check the internet, then press it again."); }

  /* Makes the finished form and stores it. Returns {url, title}. */
  async function store(e, no, label, body) {
    var blob = await window.savePDF(no, body, "blob");
    if (!blob || !blob.size) throw new Error("The signed form could not be made. Press it again.");
    return window.uploadSigned(e, no, label, new File([blob], no + ".pdf", { type: "application/pdf" })).catch(function (err) { throw new Error(window.driveMessage(err) || "The signed form could not be stored. Press it again."); });
  }

  /* ---- written reminders ---- */

  /* What was signed. A signature does not carry over to other wording. */
  function wording(r) { return JSON.stringify([r.subject, r.body, r.date, r.dueBy].map(str)); }
  function ink(r) {
    var out = {}, w = wording(r || {});
    Object.keys((r && r.ink) || {}).forEach(function (k) { if (r.ink[k].of === w) out[k] = r.ink[k]; });
    return out;
  }
  /* Everyone it is addressed to, and whoever signed it before moving away. */
  function people(r) {
    var list = remRecipients(r).slice();
    Object.keys(ink(r)).forEach(function (id) { if (S.employees[id] && !list.some(function (e) { return e.id === id; })) list.push(S.employees[id]); });
    return list;
  }
  function allSigned(r) { var k = ink(r), who = people(r); return !!who.length && who.every(function (e) { return k[e.id]; }); }
  /* A name ticked by a signature that no longer counts is not ticked. */
  function clean(r) {
    var k = ink(r);
    Object.keys(r.acks || {}).forEach(function (id) { if (r.acks[id].screen && !k[id]) { r.acks = Object.assign({}, r.acks); delete r.acks[id]; } });
  }
  async function fileReminder(id) {
    var r = S.reminders[id], who = people(r), one = who.length === 1 ? who[0] : null, no = remShownNo(r);
    var up = await store(one || {}, no, "Written Reminder", reminderPaper(r, no, false));
    saved(await put("reminders", id, Object.assign({}, S.reminders[id], { signedLink: up.url, signedTitle: up.title || "", signedOn: TODAY, status: r.status === "Issued" ? "Acknowledged" : r.status })));
    var reg = regFor("reminder", id);
    if (reg) await put("docreg", reg.id, Object.assign({}, reg, { link: reg.link || up.url, signedLink: up.url }));
  }
  function signReminder(id, empId) {
    var r = S.reminders[id], e = S.employees[empId];
    if (!r || !e) return;
    var name = es().nameOf(e), no = remShownNo(r);
    es().ask({ title: no + ": " + name + " signs", name: name, go: "Sign", paper: reminderPaper(r, no, false),
      lead: "Let <b>" + esc(name) + "</b> read the reminder, then sign in the box. Only this person signs here.",
      say: "I am " + esc(name) + ". I read this reminder and I understood it.<br><i>Ako si " + esc(name) + ". Nabasa nako kini ug nasabtan.</i>",
      then: function () { remEditor(id); },
      save: async function (png) {
        var cur = S.reminders[id], more = {}, tick = {};
        more[empId] = { name: name, img: png, at: now(), of: wording(cur) };
        tick[empId] = { on: TODAY, by: name, screen: true };
        var next = Object.assign({}, cur, { ink: Object.assign({}, cur.ink, more), acks: Object.assign({}, cur.acks, tick) });
        saved(await put("reminders", id, next));
        if (!allSigned(S.reminders[id])) return name + " signed.";
        try { await fileReminder(id); } catch (err) { return name + " signed. The sheet is not filed yet: press File the signed sheet."; }
        return name + " signed. " + no + " is complete and filed.";
      } });
  }

  /* ---- clearance, and acceptance of a resignation ---- */

  function entry(series, no) {
    return Object.values(S.docreg || {}).filter(function (d) { return d && d.seriesKey === series && d.no === no && (d.module === "clearance" || d.module === "alr") && d.status !== "Void"; })[0] || null;
  }
  function slots(d) {
    if (d.seriesKey === "ALR") return [{ k: "employee", who: es() && S.employees[d.empId] ? es().nameOf(S.employees[d.empId]) : "Employee" }];
    return CLEARANCE_ROWS.map(function (r, i) { return { k: String(i), who: r[0], what: r[1] }; });
  }
  function left(d) { return slots(d).filter(function (s) { return !(d.ink && d.ink[s.k]); }); }
  function show(d) {
    var e = S.employees[d.empId];
    if (d.seriesKey === "CLR") printClearance(e, d.no, { issued: true }); else printALR(e, d.no, { issued: true }, d.alr);
  }
  function paper(d) {
    var e = S.employees[d.empId];
    return d.seriesKey === "CLR" ? printClearance(e, d.no, { asBody: true }) : printALR(e, d.no, { asBody: true }, d.alr);
  }
  function reopen(d) {
    if (!/^(CLR|ALR)$/.test(d.seriesKey) || !/^(clearance|alr)$/.test(d.module) || d.status === "Void" || !S.employees[d.empId]) return false;
    show(d);
    return true;
  }
  /* Who still signs, above the form. */
  function panel(d) {
    var open = left(d);
    if (d.signedLink) return '<div class="note" style="margin-bottom:12px"><span class="pill ok">Signed and filed</span> <a class="btn sm" href="' + esc(d.signedLink) + '" target="_blank" rel="noopener noreferrer">Open the signed form</a></div>';
    var h = '<div class="note" style="margin-bottom:12px">';
    if (!open.length) h += (d.seriesKey === "CLR" ? "Every department signed. " : "") + '<button type="button" class="btn sm pri" data-hp="file" data-id="' + esc(d.id) + '">' + (d.seriesKey === "CLR" ? "Certify and file" : "File the signed form") + "</button>";
    else h += (d.seriesKey === "CLR" ? "<b>" + open.length + " still to sign.</b> Each one checks their items and signs on this screen or the office iPad." : "The employee signs on this screen or the office iPad.")
      + '<div class="row" style="margin-top:8px;flex-wrap:wrap;gap:6px">' + open.map(function (s) { return '<button type="button" class="btn sm pri" data-hp="sign" data-id="' + esc(d.id) + '" data-k="' + s.k + '">' + esc(d.seriesKey === "CLR" ? s.who : "Employee signs here") + "</button>"; }).join("") + "</div>";
    return h + "</div>";
  }
  /* A clearance is certified by HR when it is filed, so the stored form
     carries the HR line; an acceptance files after the employee signs. */
  async function file(id) {
    var d = S.docreg[id], e = S.employees[d.empId];
    if (left(d).length) throw new Error("Not everyone has signed yet.");
    var up = await store(e, d.no, NAME[d.seriesKey], paper(d));
    saved(await put("docreg", id, Object.assign({}, S.docreg[id], { link: up.url, signedLink: up.url, signedTitle: up.title || "", signedOn: TODAY })));
    await es().onChecklist(e.id, ROW[d.seriesKey], up);
  }
  function sign(id, k) {
    var d = S.docreg[id], s = slots(d).filter(function (x) { return x.k === k; })[0], clr = d.seriesKey === "CLR";
    if (!s || (d.ink && d.ink[k])) return;
    var person = es().nameOf(S.employees[d.empId]);
    es().ask({ title: d.no + ": " + s.who + " signs", name: clr ? "" : person, go: "Sign", paper: paper(d),
      names: clr ? atWork().map(function (e) { return es().nameOf(e); }) : [],
      lead: clr ? "<b>" + esc(s.who) + "</b> checks: " + esc(s.what) + "." : "Let <b>" + esc(person) + "</b> read the letter, then sign in the box. Only the employee signs here.",
      say: clr ? esc(person) + " is cleared of these items with " + esc(s.who) + "." : "I am " + esc(person) + ". I read this letter.<br><i>Ako si " + esc(person) + ". Nabasa nako kini.</i>",
      then: function () { show(S.docreg[id]); },
      save: async function (png, name) {
        var cur = S.docreg[id], more = {};
        more[k] = { name: name, img: png, at: now() };
        saved(await put("docreg", id, Object.assign({}, cur, { ink: Object.assign({}, cur.ink, more) })));
        if (clr) return s.who + " signed " + d.no + ".";
        try { await file(id); } catch (err) { return name + " signed. The letter is not filed yet: press File the signed form."; }
        return d.no + " is signed and filed.";
      } });
  }

  /* ---- the employee's own resignation letter ---- */

  function days(from, to) { return Math.round((Date.parse(to) - Date.parse(from)) / 86400000); }
  function letterProblem(l) {
    if (!/^\d{4}-\d\d-\d\d$/.test(str(l.letterDate)) || !/^\d{4}-\d\d-\d\d$/.test(str(l.lastDay))) return "Fill in both dates.";
    if (l.lastDay < l.letterDate) return "The last working day is before the date of the letter.";
    return "";
  }
  function letter(e, l, png) {
    var name = es().nameOf(e);
    return '<div class="pf-doc" style="padding-top:24px"><p>' + esc(longDate(l.letterDate)) + "</p><p><b>The Management</b><br>Corro Construction Development and Trade Corporation</p><p><b>Subject: RESIGNATION</b></p><p>Dear Sir or Madam:</p>"
      + "<p>I resign from my position as <b>" + esc(e.position || "employee") + "</b>. My last working day is <b>" + esc(longDate(l.lastDay)) + "</b>.</p>"
      + (l.reason ? '<p style="white-space:pre-wrap">' + esc(l.reason) + "</p>" : "")
      + "<p>I will turn over my work and return all company property before I leave.</p><p>Thank you.</p><p>Respectfully,</p></div>"
      + pfSign([{ who: "", name: name, role: "Employee name and signature", src: png || "", noSig: true, date: png ? longDate(es().manila().slice(0, 10)) : "" }]);
  }
  function resign(empId) {
    var e = S.employees[empId], name = es().nameOf(e), $ = function (x) { return document.getElementById(x); };
    var v = (e.docs && e.docs.resign) || {}, was = v.s === "on" || v.link;
    openModal({ title: "Resignation letter: " + name,
      body: '<div class="stack"><div class="note">The employee gives the dates and the reason in their own words, then signs on this screen or the office iPad.' + (was ? " <b>A resignation letter is already on file.</b> This adds another one." : "") + "</div>"
        + '<div class="grid2"><div class="f"><label for="rl-date">Date of the letter</label><input id="rl-date" type="date" value="' + esc(TODAY) + '"></div><div class="f"><label for="rl-last">Last working day</label><input id="rl-last" type="date"><span class="hint" id="rl-hint">The law asks for 30 days\' notice.</span></div></div>'
        + '<div class="f"><label for="rl-why">Reason (may be left blank)</label><textarea id="rl-why" maxlength="1500"></textarea></div></div>',
      foot: '<button type="button" class="btn" id="rl-no">Close</button><button type="button" class="btn pri" id="rl-go">Read and sign</button>' });
    $("rl-last").onchange = function () { var n = days($("rl-date").value, this.value); $("rl-hint").textContent = n >= 30 ? n + " days' notice." : n >= 0 ? "Only " + n + " days' notice. The law asks for 30, unless management agrees to less." : "This is before the date of the letter."; };
    $("rl-no").onclick = closeModal;
    $("rl-go").onclick = function () {
      var l = { letterDate: $("rl-date").value, lastDay: $("rl-last").value, reason: $("rl-why").value.trim() }, bad = letterProblem(l);
      if (bad) { window.toast(bad, "err"); return; }
      es().ask({ title: "Resignation letter: " + name + " signs", name: name, go: "Sign", paper: letter(e, l),
        lead: "Let <b>" + esc(name) + "</b> read the letter, then sign in the box. Only the employee signs here.",
        say: "I am " + esc(name) + ". This is my own decision and the letter is correct.<br><i>Ako si " + esc(name) + ". Ako kining kaugalingong desisyon ug sakto ang sulat.</i>",
        save: async function (png) {
          var up = await store(e, "RESIGNATION-" + l.letterDate, "Resignation Letter", letter(e, l, png));
          await es().onChecklist(empId, "resign", up);
          saved(await put("employees", empId, Object.assign({}, S.employees[empId], { resignation: { letterDate: l.letterDate, lastDay: l.lastDay, reason: l.reason, signedAt: now(), link: up.url } })));
          return "The resignation letter is signed and filed. Next: Accept resignation.";
        } });
    };
  }

  function onClick(ev) {
    var t = ev.target && ev.target.closest && ev.target.closest("[data-hp]");
    if (!t || t.disabled) return;
    var a = t.dataset.hp, id = t.dataset.id;
    if (a === "resign") resign(id);
    else if (a === "sign") sign(id, t.dataset.k);
    else if (a === "file" || a === "file-rm") {
      t.disabled = true;
      (a === "file" ? file(id) : fileReminder(id)).then(function () {
        window.toast("Signed and filed.", "ok"); window.render();
        if (a === "file") show(S.docreg[id]); else remEditor(id);
      }, function (err) { t.disabled = false; window.toast(err.message, "err"); });
    }
  }

  return { allSigned: allSigned, clean: clean, entry: entry, ink: ink, left: left, letterProblem: letterProblem, onClick: onClick, panel: panel, people: people, reopen: reopen, signReminder: signReminder, slots: slots };
});
