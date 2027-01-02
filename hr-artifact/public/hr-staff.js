/**
 * Staff training, HR's side (2026-12-30).
 *
 * HR chooses here what staff get on the second HR site (/staff): the handbook
 * and trainings of the onboarding library, and exams of the exam bank. HR also
 * prints the sign-in cards and sees who has finished. A choice is saved on the
 * library document or the exam itself, as its `staff` part.
 *
 * What was read or signed is filed on the 201 by itself when no window is open,
 * and ticks the item on the onboarding tracker. Exam papers stay with the staff
 * record and show on the 201's Onboarding tab.
 *
 * Needs public.hr_staff_access and public.hr_staff_records
 * (supabase/migrations/20261230000030_hr_staff_site.sql).
 * Loaded by claude-shim.js, after hr-hire.js. index.html calls employeePanel.
 */
/* global S, put, openModal, closeModal, askConfirm, docAddLink */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof window !== "undefined" && window && window.document) {
    window.hrStaff = api;
    var go = function () { try { api.attach(window); } catch (e) { /* the portal keeps working without it */ } };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
    else go();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var VIEW = "staffsite";
  var API = "/.netlify/functions/staff";
  var SITE = "https://corcondev-applicants.netlify.app/staff";
  var st = { board: null, error: "", tab: "who", pending: null, filing: false, all: false, faq: null };

  function str(v) { return v == null ? "" : String(v); }
  function esc(s) { return str(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function el(id) { return document.getElementById(id); }
  function toast(m, k) { if (typeof window.toast === "function") window.toast(m, k); }
  function day(iso) {
    var d = new Date(str(iso).slice(0, 10) + "T00:00:00Z");
    return isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-PH", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
  }
  function job(v) { return str(v).replace(/\s+/g, " ").trim().toUpperCase(); }
  function call(body) {
    return fetch(API, { method: "POST", credentials: "include", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (!res.ok) throw new Error(str(j.error) || "The HR server said no (" + res.status + ").");
        return j;
      });
    });
  }
  function paper(id) { return API + "?record=" + encodeURIComponent(id); }
  function modalOpen() { return !!document.querySelector("#modal-root .modal"); }
  function redraw() { if (typeof window.render === "function" && !modalOpen()) window.render(); }

  /* ---- loading, and filing what was signed ---- */

  function refresh() {
    if (st.pending) return st.pending;
    st.pending = call({ action: "board" }).then(function (b) { st.board = b; st.error = ""; }, function (err) { st.error = err.message; }).then(function () {
      st.pending = null;
      ensureNav();
      return autoFile();
    });
    return st.pending;
  }
  function toFile(b) { return ((b && b.records) || []).filter(function (r) { return r.kind === "read" && r.status === "Done" && !r.filedAt; }); }

  /* The 201 with the signed paper on its checklist row. */
  function fileOn(e, r, addLink) {
    var n = Object.assign({}, e, { docs: Object.assign({}, e.docs) });
    var v = Object.assign({}, n.docs[r.row]);
    addLink(v, paper(r.id), "Signed: " + r.title, r.on);
    v.s = "on";
    v.filed = v.filed || r.on;
    n.docs[r.row] = v;
    return n;
  }
  function saved(ok) { if (ok === false || (ok && ok.ok === false)) throw new Error("The 201 did not save. It will be tried again."); }
  function autoFile() {
    if (st.filing || typeof S === "undefined" || !S.ready || modalOpen()) return Promise.resolve();
    var list = toFile(st.board).filter(function (r) { return S.employees[r.empId]; });
    if (!list.length) return Promise.resolve();
    st.filing = true;
    return list.reduce(function (p, r) {
      return p.then(function () {
        if (modalOpen()) return null;
        return Promise.resolve(r.row ? put("employees", r.empId, fileOn(S.employees[r.empId], r, docAddLink)) : true).then(function (ok) {
          saved(ok);
          var ob = Object.assign({ id: r.empId, empId: r.empId }, S.onboarding[r.empId]);
          ob.items = Object.assign({}, ob.items);
          ob.items[r.refId] = { done: true, date: r.on, staffRecord: r.id };
          return put("onboarding", r.empId, ob);
        }).then(function (ok) { saved(ok); return call({ action: "filed", id: r.id }); }).then(function () { r.filedAt = new Date().toISOString(); });
      });
    }, Promise.resolve()).then(function () { st.filing = false; redraw(); }, function (err) { st.filing = false; st.error = err.message; });
  }

  /* ---- counting ---- */

  function progress(p) {
    var keys = Object.keys(p.cells), n = { need: keys.length, done: 0, late: 0 };
    keys.forEach(function (k) { if (p.cells[k].state === "Done") n.done += 1; if (p.cells[k].state === "Late") n.late += 1; });
    return n;
  }
  function itemCount(b, key) {
    var n = { need: 0, done: 0 };
    b.people.forEach(function (p) { if (p.cells[key]) { n.need += 1; if (p.cells[key].state === "Done") n.done += 1; } });
    return n;
  }
  function toMark(b) { return ((b && b.records) || []).filter(function (r) { return r.kind === "exam" && r.status === "Done" && !r.retake && r.score == null; }); }
  function shown(b, all) { return b.people.filter(function (p) { return all || p.office || Object.keys(p.cells).length || p.access !== "No code"; }); }

  /* ---- drawing ---- */

  function btn(a, t, o) { o = o || {}; return '<button type="button" class="btn' + (o.big ? "" : " sm") + (o.pri ? " pri" : "") + '" data-stf="' + a + '"' + (o.id ? ' data-id="' + esc(o.id) + '"' : "") + ">" + t + "</button> "; }
  function pill(k, t) { return '<span class="pill ' + k + '">' + esc(t) + "</span>"; }
  function statePill(c) {
    if (c.state === "Done") return c.score === undefined ? pill("ok", "Done" + (c.on ? " " + day(c.on) : "")) : c.score == null ? pill("warn", "Mark the typed answers") : pill(c.score >= c.passing ? "ok" : "warn", c.score + " of " + c.max + (c.score >= c.passing ? ", passed" : ", below " + c.passing));
    return pill(c.state === "Late" ? "crit" : c.state === "Started" ? "acc" : "mut", c.state === "Late" ? "Late" : c.state === "Started" ? "Started" : "Not yet");
  }
  function table(head, rows, none) {
    return '<div class="card">' + (rows.length ? '<div class="tw"><table><thead><tr>' + head.map(function (h) { return "<th>" + h + "</th>"; }).join("") + "</tr></thead><tbody>" + rows.join("") + "</tbody></table></div>" : '<div class="empty">' + none + "</div>") + "</div>";
  }
  function sect(t, more) { return '<div class="sect-h"><h2>' + t + '</h2><span class="rule"></span>' + (more || "") + "</div>"; }

  function whoHtml(b) {
    var people = shown(b, st.all), mark = toMark(b), lost = noRoleExam(b), name = {};
    b.people.forEach(function (p) { name[p.id] = p.name; });
    return (mark.length ? sect("Needs you") + table(["Name", "Exam", ""], mark.map(function (r) { return '<tr><td class="nm">' + esc(name[r.empId]) + "</td><td>" + esc(r.title) + "</td><td>" + btn("mark", "Mark the typed answers", { pri: 1, id: r.id }) + "</td></tr>"; }), "") : "")
      + (lost.length ? '<div class="note"><b>No exam for their role yet:</b> ' + lost.map(function (p) { return esc(p.name) + " (" + esc(p.position || "no position on the 201") + ")"; }).join(", ") + ".</div>" : "")
      + sect("Who has finished", btn("all", st.all ? "Show office staff only" : "Show site workers too"))
      + table(["Name", "Position", "Sign-in", "Finished", ""], people.map(function (p) {
        var n = progress(p);
        return '<tr><td class="nm">' + esc(p.name) + (p.empNo ? ' <span class="lbl" style="text-transform:none;letter-spacing:0">ID ' + esc(p.empNo) + "</span>" : "") + "</td><td>" + esc(p.position) + "</td><td>" + pill(p.access === "Ready" ? "ok" : p.access === "No code" ? "mut" : "acc", p.access) + "</td><td>" + (n.need ? n.done + " of " + n.need + (n.late ? " " + pill("crit", n.late + " late") : "") : '<span class="lbl">Nothing given</span>') + "</td><td>" + btn("person", "Open", { id: p.id }) + "</td></tr>";
      }), "Nobody yet.");
  }

  function source(key) { var p = key.split(":"); return (p[0] === "exam" ? S.exams : S.resources)[p.slice(1).join(":")]; }
  function whoText(s) { return s.who === "all" ? "Everyone" : s.who === "positions" ? (s.positions || []).join(", ") : "Office staff"; }
  function whatHtml(b) {
    var bad = {};
    b.problems.forEach(function (p) { bad[p.key] = p.problem; });
    var list = Object.values(S.resources).sort(function (a, c) { return (a.order || 0) - (c.order || 0); }).map(function (r) { return { key: "read:" + r.id, d: r, type: r.type || "Module", ready: !r.draft && !!(r.file || r.link), draft: !!r.draft }; })
      .concat(Object.values(S.exams).filter(function (x) { return x.kind === "exam"; }).sort(function (a, c) { return str(a.title).localeCompare(str(c.title)); }).map(function (x) { return { key: "exam:" + x.id, d: x, type: "Exam", ready: !!((x.items || []).length || (x.written || []).length), wait: x.audience === "staff" && x.ready === false }; }));
    var on = list.filter(function (i) { return i.d.staff && i.d.staff.on; }), off = list.filter(function (i) { return on.indexOf(i) < 0; });
    var tools = function (i) {
      return i.type === "Exam" ? (window.hrHire ? window.hrHire.examButton(i.d) : "") : btn("edit", "Edit", { id: i.d.id }) + (window.hrHire ? window.hrHire.resourceButton(i.d) : "");
    };
    return sect("Given to staff") + table(["What", "Who", "Finish by", "Finished", ""], on.map(function (i) {
      var s = i.d.staff, n = itemCount(b, i.key);
      return '<tr><td class="nm">' + esc(i.d.title) + '<div class="lbl" style="text-transform:none;letter-spacing:0">' + esc(i.type + (s.sign ? ", signed" : "") + (s.quiz ? ", with a quiz" : "") + (s.round ? " · " + s.round : "")) + "</div>" + (bad[i.key] ? '<div style="margin-top:4px">' + pill("crit", "Not shown to staff: " + bad[i.key]) + "</div>" : "")
        + "</td><td>" + esc(whoText(s)) + "</td><td>" + (s.due ? esc(day(s.due)) : "—") + "</td><td>" + (s.ref ? "Only to look up" : n.done + " of " + n.need) + '</td><td style="white-space:nowrap">' + btn("give", "Change", { id: i.key }) + btn("item", "Who", { id: i.key }) + tools(i) + "</td></tr>";
    }), "Nothing yet. Choose something below and press Give to staff.")
      + sect("Library and exams, not given yet", btn("new-module", "New module") + btn("new-exam", "New exam"))
      + table(["What", "Type", ""], off.map(function (i) {
        return '<tr><td class="nm">' + esc(i.d.title) + "</td><td>" + esc(i.type) + '</td><td style="white-space:nowrap">' + (i.wait ? pill("warn", "Questions not checked yet") + " " : i.draft ? pill("warn", "Draft") + " " : i.ready ? btn("give", "Give to staff", { pri: 1, id: i.key }) : pill("mut", i.type === "Exam" ? "No questions yet" : "No file or link yet") + " ") + tools(i) + "</td></tr>";
      }), "Everything is given.");
  }

  function cardsHtml(b) {
    var people = shown(b, st.all);
    return '<div class="note">Each person gets a card with their own QR code. They scan it once and choose a PIN. A card works for 30 days and one time only, so hand it to the person. A new card also replaces a forgotten PIN. Staff site: <a href="' + SITE + '" target="_blank" rel="noopener">' + SITE.replace("https://", "") + "</a></div>"
      + sect("Sign-in cards", btn("all", st.all ? "Show office staff only" : "Show site workers too") + btn("none", "Tick those without a code") + btn("print", "Print cards for those ticked", { pri: 1 }))
      + table(["", "Name", "Position", "Sign-in", "Can open the QR codes", "Can recommend a raise", "Hiring committee"], people.map(function (p) {
        return '<tr><td><input type="checkbox" class="stf-p" value="' + esc(p.id) + '" aria-label="' + esc(p.name) + '" data-none="' + (p.access === "No code" ? 1 : "") + '"></td><td class="nm">' + esc(p.name) + (p.empNo ? ' <span class="lbl" style="text-transform:none;letter-spacing:0">ID ' + esc(p.empNo) + "</span>" : "") + "</td><td>" + esc(p.position) + "</td><td>" + pill(p.access === "Ready" ? "ok" : p.access === "No code" ? "mut" : "acc", p.access) + "</td><td>"
          + (p.hr ? "Yes, HR staff" : '<label style="display:inline-flex;gap:8px;align-items:center"><input type="checkbox" class="stf-qr" value="' + esc(p.id) + '"' + (p.qr ? " checked" : "") + ">Allow</label>") + "</td><td>"
          + (p.hr ? "Yes, HR staff" : '<label style="display:inline-flex;gap:8px;align-items:center"><input type="checkbox" class="stf-head" value="' + esc(p.id) + '"' + (p.head ? " checked" : "") + ">Head or engineer</label>") + "</td><td>"
          + (p.hr ? "Yes, HR staff" : '<label style="display:inline-flex;gap:8px;align-items:center"><input type="checkbox" class="stf-com" value="' + esc(p.id) + '"' + ((b.committee || []).indexOf(p.id) >= 0 ? " checked" : "") + ">Member</label>") + "</td></tr>";
      }), "Nobody yet.");
  }

  /* ---- questions and answers ---- */

  function loadFaq(r) { st.faq = r; redraw(); }
  function faqHtml() {
    var f = st.faq;
    if (!f) return '<div class="card"><div class="empty">Loading…</div></div>';
    var open = f.items.filter(function (x) { return x.from === "open"; });
    var name = {};
    f.groups.forEach(function (g) { name[g.id] = g.t; });
    var tag = function (x) { return x.off ? pill("mut", "Hidden") : x.from === "built" ? "" : pill("acc", "Written by HR"); };
    return '<div class="note">Staff read these any time on the staff site, and can search them. What you save shows at once. Write only what is approved, and never a bank account, PIN or another person\'s details. If staff do not find an answer, they can send the question to you. It comes under Staff Requests.</div>'
      + (open.length ? sect("Staff will ask these. Please answer", "") + table(["Question", "What is not settled yet", ""], open.map(function (x) { return '<tr><td class="nm">' + esc(x.q) + "</td><td>" + esc(x.why) + "</td><td>" + btn("faq-edit", "Answer", { pri: 1, id: x.id }) + "</td></tr>"; }), "") : "")
      + sect("Questions and answers", btn("faq-edit", "Add a question", { pri: 1 }))
      + f.groups.map(function (g) {
        var list = f.items.filter(function (x) { return x.g === g.id && x.from !== "open"; });
        return list.length ? table([esc(name[g.id]), "Answer", ""], list.map(function (x) {
          return '<tr><td class="nm" style="min-width:180px">' + esc(x.q) + "<div>" + tag(x) + '</div></td><td style="white-space:pre-line">' + esc(x.a) + (x.by && x.from !== "built" ? '<div class="lbl" style="text-transform:none;letter-spacing:0">' + esc(x.by + ", " + day(x.on)) + "</div>" : "") + '</td><td style="white-space:nowrap">' + btn("faq-edit", "Edit", { id: x.id }) + btn(x.off ? "faq-show" : "faq-hide", x.off ? "Show" : "Hide", { id: x.id }) + "</td></tr>";
        }), "") : "";
      }).join("");
  }
  function faqModal(id) {
    var x = st.faq.items.filter(function (i) { return i.id === id; })[0] || { q: "", a: "", g: "other" };
    openModal({
      title: !id ? "Add a question" : x.from === "open" ? "Answer this question" : "Edit the answer",
      body: '<div class="stack">' + (x.why ? '<div class="note"><b>Not settled yet:</b> ' + esc(x.why) + "</div>" : "")
        + '<div class="f"><label for="stf-fg">Topic</label><select id="stf-fg">' + st.faq.groups.map(function (g) { return '<option value="' + g.id + '"' + (g.id === x.g ? " selected" : "") + ">" + esc(g.t) + "</option>"; }).join("") + "</select></div>"
        + '<div class="f"><label for="stf-fq">Question, the way staff would ask it</label><input id="stf-fq" maxlength="200" value="' + esc(x.q) + '"></div>'
        + '<div class="f"><label for="stf-fa">Answer, in two or three short sentences</label><textarea id="stf-fa" maxlength="2000" rows="6">' + esc(x.a) + "</textarea></div></div>",
      foot: (x.from === "hr" ? '<button type="button" class="btn danger" id="stf-fx">Remove</button>' : x.from === "changed" ? '<button type="button" class="btn" id="stf-fx">' + "Take my answer away" + "</button>" : "") + '<button type="button" class="btn" id="stf-no">Cancel</button><button type="button" class="btn pri" id="stf-ok">Save and show to staff</button>',
    });
    var send = function (body, said) { return call(body).then(function (r) { closeModal(); toast(said, "ok"); loadFaq(r); }).catch(function (err) { toast(err.message, "err"); }); };
    el("stf-no").onclick = closeModal;
    if (el("stf-fx")) el("stf-fx").onclick = function () { send({ action: "faq-drop", id: id }, "Taken away."); };
    el("stf-ok").onclick = function () { send({ action: "faq-save", id: id || "", g: el("stf-fg").value, q: el("stf-fq").value, a: el("stf-fa").value }, "Saved. Staff can read it now."); };
  }

  function viewHtml() {
    var err = st.error ? '<div class="note" style="border-left-color:var(--danger)">' + esc(st.error) + "</div>" : "";
    if (!st.board) return err || '<div class="card"><div class="empty">Loading…</div></div>';
    return err + '<div class="row" style="margin-bottom:14px"><div class="seg">' + [["who", "Who has finished"], ["what", "What staff get"], ["cards", "Sign-in cards"], ["faq", "Questions and answers"]].map(function (t) {
      return '<button type="button" class="' + (st.tab === t[0] ? "on" : "") + '" data-stf="tab" data-id="' + t[0] + '">' + t[1] + "</button>";
    }).join("") + "</div>" + btn("look", "See the staff page", { big: 1 }) + btn("slides", "Presentations", { big: 1 }) + btn("reload", "Refresh", { big: 1 }) + "</div>" + (st.tab === "what" ? whatHtml : st.tab === "cards" ? cardsHtml : st.tab === "faq" ? faqHtml : whoHtml)(st.board);
  }

  /* ---- windows ---- */

  /* The 201's own spelling of the roles an exam was written for. */
  function positionsFor(roles, people) {
    var want = (roles || []).map(job), out = {};
    people.forEach(function (p) { if (want.indexOf(job(p.position)) >= 0) out[job(p.position)] = 1; });
    return Object.keys(out);
  }
  /* Office staff whose position has no exam of its own, once the first role exam is given. */
  function noRoleExam(b) {
    var keys = b.items.filter(function (i) { var d = i.kind === "exam" && source(i.key); return d && d.staff && d.staff.who === "positions"; }).map(function (i) { return i.key; });
    return keys.length ? b.people.filter(function (p) { return p.office && !keys.some(function (k) { return p.cells[k]; }); }) : [];
  }

  function giveModal(key) {
    var d = source(key), exam = key.indexOf("exam:") === 0;
    var fits = positionsFor(d.roles, st.board.people);
    var s = Object.assign({ on: true, who: (d.roles || []).length && d.staffRole !== "all" ? "positions" : "office", positions: fits, round: str(new Date(Date.now() + 8 * 3600000).getUTCFullYear()), due: "", sign: !exam && /handbook|policy|code of/i.test(d.title + " " + d.type), quiz: "" }, d.staff);
    var jobs = {};
    st.board.people.forEach(function (p) { if (job(p.position)) jobs[job(p.position)] = (jobs[job(p.position)] || 0) + 1; });
    (s.positions || []).forEach(function (j) { jobs[j] = jobs[j] || 0; });
    var office = st.board.people.filter(function (p) { return p.office; }).length;
    var opt = function (v, t, on) { return '<option value="' + esc(v) + '"' + (v === on ? " selected" : "") + ">" + esc(t) + "</option>"; };
    var quizzes = Object.values(S.exams).filter(function (x) { return x.kind === "exam" && (x.items || []).length && !(x.staff && x.staff.on); }).sort(function (a, b) { return str(a.title).localeCompare(str(b.title)); });
    openModal({
      title: (d.staff && d.staff.on ? "Given to staff — " : "Give to staff — ") + d.title,
      body: '<div class="stack"><div class="f"><label for="stf-who">Who</label><select id="stf-who">' + opt("office", "Office staff, " + office + " people (everyone not project-based)", s.who) + opt("positions", "Only these positions", s.who) + opt("all", "Everyone, " + st.board.people.length + " people, with site workers", s.who) + "</select></div>"
        + '<div id="stf-jobs"' + (s.who === "positions" ? "" : " hidden") + '>' + ((d.roles || []).length ? '<div class="hint" style="margin:0 0 6px">Written for: ' + esc(d.roles.join(", ")) + ". Titles in the 201 can be spelled another way, so check the ticks.</div>" : "") + '<div style="columns:2 220px">' + Object.keys(jobs).sort().map(function (j) { return '<label style="display:flex;gap:8px;align-items:center;padding:3px 0"><input type="checkbox" class="stf-job" value="' + esc(j) + '"' + (s.positions.indexOf(j) >= 0 ? " checked" : "") + ">" + esc(j) + " (" + jobs[j] + ")</label>"; }).join("") + "</div></div>"
        + '<div class="grid2"><div class="f"><label for="stf-due">Finish by</label><input id="stf-due" type="date" value="' + esc(s.due) + '"></div><div class="f"><label for="stf-round">Batch</label><input id="stf-round" value="' + esc(s.round) + '" placeholder="2027"></div></div><div class="hint">A new batch name asks everyone again, for example next year. Papers of the old batch stay on file.</div>'
        + (exam ? "" : '<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="stf-ref"' + (s.ref ? " checked" : "") + '>Only to look up, nothing to finish</label><div class="hint">It shows under Documents on the staff site, any time. It is not on anyone\'s To do list.</div><label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="stf-sign"' + (s.sign ? " checked" : "") + '>They must sign it</label><div class="hint">The signed paper goes to the 201. If you replace the file later, they are asked to sign the new one.</div>'
          + '<div class="f"><label for="stf-quiz">Short quiz before they finish</label><select id="stf-quiz">' + opt("", "No quiz", s.quiz) + quizzes.map(function (x) { return opt(x.id, x.title, s.quiz); }).join("") + "</select></div>"
          + '<div class="f"><label for="stf-note">What to tell them</label><textarea id="stf-note" placeholder="For example: read all pages. It takes about 20 minutes.">' + esc(d.staffNote || "") + "</textarea></div>") + "</div>",
      foot: (d.staff && d.staff.on ? '<button type="button" class="btn danger" id="stf-off">Take it off the staff site</button>' : "") + '<button type="button" class="btn" id="stf-no">Cancel</button><button type="button" class="btn pri" id="stf-ok">Save</button>',
    });
    el("stf-who").onchange = function () { el("stf-jobs").hidden = this.value !== "positions"; };
    /* A first finish date next year means next year's batch. */
    if (!d.staff) el("stf-due").onchange = function () { if (/^20\d\d-/.test(this.value)) el("stf-round").value = this.value.slice(0, 4); };
    el("stf-no").onclick = closeModal;
    var save = function (staff, note) {
      /* the document as it is now, not as it was when this window opened */
      var n = Object.assign({}, source(key), { staff: staff });
      if (note != null) n.staffNote = note;
      return Promise.resolve(put(exam ? "exams" : "resources", n.id, n)).then(function (ok) {
        saved(ok);
        closeModal();
        toast(staff.on ? "Saved. It is on the staff site now." : "It is off the staff site. Finished papers stay on file.", "ok");
        return refresh();
      }).then(redraw).catch(function (err) { toast(err.message, "err"); });
    };
    if (el("stf-off")) el("stf-off").onclick = function () { save(Object.assign({}, s, { on: false })); };
    el("stf-ok").onclick = function () {
      var who = el("stf-who").value, picked = Array.prototype.map.call(document.querySelectorAll(".stf-job:checked"), function (x) { return x.value; });
      if (who === "positions" && !picked.length) { toast("Tick at least one position.", "err"); return; }
      if (!exam && el("stf-ref").checked && (el("stf-sign").checked || el("stf-quiz").value)) { toast("A document only to look up has no signing and no quiz. Untick one of them.", "err"); return; }
      save({ on: true, who: who, positions: picked, round: el("stf-round").value.trim(), ref: !exam && el("stf-ref").checked, due: el("stf-due").value, sign: !exam && el("stf-sign").checked, quiz: exam ? "" : el("stf-quiz").value }, exam ? null : el("stf-note").value.trim());
    };
  }

  function personRows(p) {
    var b = st.board, title = {};
    b.items.forEach(function (i) { title[i.key] = i; });
    return Object.keys(p.cells).filter(function (k) { return title[k]; }).map(function (k) {
      var c = p.cells[k];
      return '<tr><td class="nm">' + esc(title[k].title) + "</td><td>" + statePill(c) + '</td><td style="white-space:nowrap">' + (c.state === "Done" ? '<a class="btn sm" href="' + esc(paper(c.id)) + '" target="_blank" rel="noopener">Open the paper</a> ' + (title[k].kind === "exam" ? btn("retake", "Give another try", { id: c.id }) : "") : "") + "</td></tr>";
    });
  }
  function oldRows(empId) {
    var b = st.board, now = {};
    b.people.forEach(function (p) { if (p.id === empId) Object.keys(p.cells).forEach(function (k) { now[p.cells[k].id] = 1; }); });
    return b.records.filter(function (r) { return r.empId === empId && r.status === "Done" && !now[r.id]; }).map(function (r) {
      return '<tr><td class="nm">' + esc(r.title) + "</td><td>" + esc([day(r.on), r.round, r.kind === "exam" && r.score != null ? r.score + " of " + r.max : ""].filter(Boolean).join(" · ")) + '</td><td><a class="btn sm" href="' + esc(paper(r.id)) + '" target="_blank" rel="noopener">Open the paper</a></td></tr>';
    });
  }
  function close(title, body) {
    openModal({ title: title, wide: true, body: '<div class="stack">' + body + "</div>", foot: '<button type="button" class="btn pri" id="stf-no">Close</button>' });
    el("stf-no").onclick = closeModal;
  }
  function personModal(id) {
    var p = st.board.people.filter(function (x) { return x.id === id; })[0], old = oldRows(id);
    close(p.name, table(["What", "Status", ""], personRows(p), "Nothing is given to this person yet.") + (old.length ? sect("Earlier papers") + table(["What", "When", ""], old, "") : ""));
  }
  function itemModal(key) {
    var i = st.board.items.filter(function (x) { return x.key === key; })[0];
    if (!i) { toast("Staff cannot see this one yet. Fix what the red label says first.", "err"); return; }
    var order = { Late: 0, "To do": 1, Started: 2, Done: 3 };
    close(i.title, table(["Name", "Position", "Status"], st.board.people.filter(function (p) { return p.cells[key]; }).sort(function (a, b) { return order[a.cells[key].state] - order[b.cells[key].state]; }).map(function (p) {
      return '<tr><td class="nm">' + esc(p.name) + (p.empNo ? ' <span class="lbl" style="text-transform:none;letter-spacing:0">ID ' + esc(p.empNo) + "</span>" : "") + "</td><td>" + esc(p.position) + "</td><td>" + statePill(p.cells[key]) + "</td></tr>";
    }), "Nobody has this position now."));
  }

  function markModal(id) {
    call({ action: "answers", id: id }).then(function (got) {
      openModal({
        title: "Mark the typed answers", wide: true,
        body: '<div class="stack">' + got.written.map(function (x) {
          return '<div class="card"><div class="card-b"><b>' + esc(x.q) + '</b><div style="white-space:pre-wrap;margin:8px 0">' + (x.a ? esc(x.a) : '<span class="lbl">No answer</span>') + "</div>" + (x.model ? '<div class="note" style="margin:0 0 8px"><b>Model answer:</b> ' + esc(x.model) + "</div>" : "")
            + "<label>Mark out of " + x.pts + ' <input type="number" class="stf-m" min="0" max="' + x.pts + '" step="0.5" value="' + (x.mark == null ? "" : x.mark) + '" style="width:80px"></label></div></div>';
        }).join("") + "</div>",
        foot: '<button type="button" class="btn" id="stf-no">Cancel</button><button type="button" class="btn pri" id="stf-ok">Save the marks</button>',
      });
      el("stf-no").onclick = closeModal;
      el("stf-ok").onclick = function () {
        call({ action: "mark", id: id, marks: Array.prototype.map.call(document.querySelectorAll(".stf-m"), function (x) { return x.value; }) }).then(function () { closeModal(); return refresh(); }).then(redraw).catch(function (err) { toast(err.message, "err"); });
      };
    }).catch(function (err) { toast(err.message, "err"); });
  }

  function cardSheet(codes, svg) {
    return '<div style="display:grid;grid-template-columns:1fr 1fr;gap:5mm">' + codes.map(function (c) {
      return '<div style="border:1px dashed #888;border-radius:3mm;padding:4mm;display:flex;gap:4mm;break-inside:avoid;page-break-inside:avoid;font:12px/1.35 Arial,sans-serif"><div style="width:34mm;flex:none">' + svg(c.url, { px: 128, title: "Sign-in code of " + c.name }) + '</div><div><b style="font-size:14px">' + esc(c.name) + "</b><br>" + esc(c.position) + "<br>Employee no. <b>" + esc(c.empNo || "none") + "</b><p style=\"margin:2mm 0 0\">Scan this with your phone and choose your PIN. It works one time, for 30 days. Do not share it.<br><i>I-scan kini ug pagpili og PIN. Ayaw ipahulam.</i></p><p style=\"margin:2mm 0 0\">Next time: " + SITE.replace("https://", "") + "</p></div></div>";
    }).join("") + "</div>";
  }
  function printCards() {
    var ids = Array.prototype.map.call(document.querySelectorAll(".stf-p:checked"), function (x) { return x.value; });
    if (!ids.length) { toast("Tick who needs a card first.", "err"); return; }
    askConfirm("Print " + ids.length + (ids.length === 1 ? " card" : " cards") + "? Cards printed earlier for these people stop working. PINs already chosen keep working.").then(function (yes) {
      if (!yes) return null;
      return call({ action: "codes", ids: ids }).then(function (out) {
        window.printDoc("", cardSheet(out.codes, window.hrQr.svg), "staff-cards");
        return refresh();
      });
    }).catch(function (err) { toast(err.message, "err"); });
  }

  /* On the 201, Onboarding tab. */
  function employeePanel(e) {
    var p = st.board && st.board.people.filter(function (x) { return x.id === e.id; })[0];
    var rows = p ? personRows(p).concat(oldRows(e.id)) : st.board ? oldRows(e.id) : [];
    return rows.length ? sect("Handbook, training and exams") + table(["What", "Status", ""], rows, "") : "";
  }

  /* Both are on the staff site; this steps over without signing in again. */
  function stepOver(api, action, name) {
    /* opened inside the press, or the browser blocks it as a pop-up */
    var w = window.open("", "_blank");
    fetch(api, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: action }) }).then(function (res) { return res.json(); }).then(function (j) {
      if (!j.url) throw new Error(j.error || name + " did not open. Try again.");
      if (!w) { window.location.href = j.url; return; }
      w.opener = null; w.location.replace(j.url);
    }).catch(function (err) { if (w) w.close(); toast(err.message, "err"); });
  }

  function onClick(t) {
    var a = t.dataset.stf, id = t.dataset.id;
    if (a === "tab") { st.tab = id; redraw(); if (id === "faq") call({ action: "faq-list" }).then(loadFaq, function (err) { toast(err.message, "err"); }); }
    else if (a === "faq-edit") faqModal(id);
    else if (a === "faq-hide" || a === "faq-show") call({ action: "faq-hide", id: id, on: a === "faq-hide" }).then(loadFaq, function (err) { toast(err.message, "err"); });
    else if (a === "slides") stepOver("/.netlify/functions/slides", "door", "Presentations");
    else if (a === "look") stepOver(API, "look-door", "The staff page");
    else if (a === "reload") refresh().then(redraw);
    else if (a === "all") { st.all = !st.all; redraw(); }
    else if (a === "give") giveModal(id);
    else if (a === "item") itemModal(id);
    else if (a === "person") personModal(id);
    else if (a === "mark") markModal(id);
    else if (a === "edit") window.resEditor(id);
    else if (a === "new-module") window.resEditor(null);
    else if (a === "new-exam") window.examEditor(null);
    else if (a === "none") document.querySelectorAll(".stf-p").forEach(function (x) { x.checked = !!x.dataset.none; });
    else if (a === "print") printCards();
    else if (a === "retake") {
      askConfirm("Give this person another try? The old paper stays on file.").then(function (yes) {
        if (yes) return call({ action: "retake", id: id }).then(function () { closeModal(); return refresh(); }).then(redraw);
      }).catch(function (err) { toast(err.message, "err"); });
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
      var after = nav.querySelector('[data-nav="onboarding"]');
      if (after) after.parentNode.insertBefore(b, after.nextSibling);
      else nav.appendChild(b);
      b.onclick = function () { window.go(VIEW); };
    }
    var n = toMark(st.board).length;
    b.className = "nav-i" + (S.ui.view === VIEW ? " on" : "");
    b.innerHTML = '<svg><use href="#i-check"/></svg><span>Staff Training</span>' + (n ? '<span class="cnt">' + n + "</span>" : "");
  }

  function attach(host) {
    if (host.__hrStaffAttached) return;
    host.__hrStaffAttached = true;
    var nav = host.renderNav;
    if (typeof nav === "function") host.renderNav = function () { var out = nav.apply(this, arguments); ensureNav(); return out; };
    var draw = host.render;
    if (typeof draw === "function") host.render = function () {
      if (typeof S !== "undefined" && S.ready && S.ui.view === VIEW) {
        host.renderNav();
        if (typeof host.setCrumb === "function") host.setCrumb("Staff Training", "Handbook, trainings and exams on the staff site");
        el("view").innerHTML = viewHtml();
        return;
      }
      return draw.apply(this, arguments);
    };
    document.addEventListener("click", function (ev) {
      var t = ev.target.closest && ev.target.closest("[data-stf]");
      if (t) { ev.preventDefault(); onClick(t); }
    });
    document.addEventListener("change", function (ev) {
      var t = ev.target;
      if (!t.classList || !(t.classList.contains("stf-qr") || t.classList.contains("stf-head") || t.classList.contains("stf-com"))) return;
      call({ action: t.classList.contains("stf-qr") ? "qr" : t.classList.contains("stf-com") ? "committee" : "head", id: t.value, on: t.checked }).then(refresh, function (err) { t.checked = !t.checked; toast(err.message, "err"); });
    });
    var tries = 0;
    var boot = setInterval(function () {
      tries += 1;
      if (typeof S !== "undefined" && S.ready) { clearInterval(boot); refresh().then(function () { if (S.ui.view === VIEW) redraw(); }); } else if (tries > 240) clearInterval(boot);
    }, 500);
    setInterval(function () { if (document.visibilityState === "visible" && typeof S !== "undefined" && S.ready) refresh(); }, 5 * 60000);
  }

  return { VIEW: VIEW, attach: attach, cardSheet: cardSheet, employeePanel: employeePanel, fileOn: fileOn, itemCount: itemCount, positionsFor: positionsFor, progress: progress, state: st, toFile: toFile, viewHtml: viewHtml };
});
