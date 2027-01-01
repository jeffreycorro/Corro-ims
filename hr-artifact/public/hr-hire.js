/**
 * Paperless hiring, HR's side (2026-12-30).
 *
 * Makes the links that hire.html opens — application form, exam, interview,
 * onboarding — shows each as a QR for the office iPad, and files what comes
 * back: an application, exam or interview goes onto the applicant by itself;
 * a finished onboarding waits for HR to check it before it goes to the 201.
 * Creating the employee stays with hireApplicant in index.html.
 *
 * HR interviews in the interview view on the second site (/interview, the same
 * page as hire.html): full screen, with the application, the exam scores and
 * what the applicant typed beside the questions. The applicant reads and
 * answers the same questions there first (by: "applicant"). A department head
 * without an HR sign-in gets a link.
 *
 * Also the question editor for an exam, so the paper tests can be put on
 * screen, and the file upload for the onboarding library.
 *
 * Needs public.hr_hire_links
 * (supabase/migrations/20261230000003_hr_hire_links.sql).
 * Loaded by claude-shim.js. index.html calls applicantPanel, employeePanel,
 * examButton and resourceButton where those screens are drawn.
 */
/* global S, put, render, openModal, closeModal, uid, TODAY, askConfirm, DOCS, docAddLink */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof window !== "undefined" && window && window.document) {
    window.hrHire = api;
    var go = function () { try { api.attach(window); } catch (e) { /* the portal keeps working without it */ } };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
    else go();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var VIEW = "hiring";
  var API = "/.netlify/functions/hire";
  var KIND = { apply: "Application form", exam: "Exam", interview: "Interview", onboard: "Onboarding" };
  var st = { links: [], loaded: false, error: "", pending: null, filing: false };

  function str(v) { return v == null ? "" : String(v); }
  /* the 201 name box of index.html; a plain box only where the page around it is missing (tests) */
  function namePick(id, value, opt) {
    if (typeof window !== "undefined" && typeof window.namePick === "function") return window.namePick(id, value, opt);
    return '<input' + (id ? ' id="' + esc(id) + '"' : "") + ((opt && opt.attrs) || "") + ' value="' + esc(value || "") + '"' + (opt && opt.lock ? " readonly" : "") + ">";
  }
  function esc(s) {
    return str(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; });
  }
  function el(id) { return document.getElementById(id); }
  function toast(m, k) { if (typeof window.toast === "function") window.toast(m, k); }
  function when(iso) {
    var d = new Date(iso);
    return isNaN(d.getTime()) ? "" : d.toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }
  function recordUrl(id) { return API + "?record=" + encodeURIComponent(id); }

  function post(url, body) {
    return fetch(url, { method: "POST", credentials: "include", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (!res.ok) throw new Error(str(j.error) || "The HR server said no (" + res.status + ").");
        return j;
      });
    });
  }
  function call(body) { return post(API, body); }

  /* ---- what comes back, put on the applicant ---- */

  function fullName(f) { return str(f.lastName) + ", " + str(f.firstName) + (f.middleName ? " " + f.middleName : ""); }

  function moveTo(a, stage, from) { if (!a.stage || from.indexOf(a.stage) >= 0) a.stage = stage; }

  /* Only blanks are filled: what HR typed on the applicant stays. */
  function fileApplication(a, got) {
    var f = got.result.form;
    var n = Object.assign({}, a);
    var fill = { name: fullName(f), mobile: f.mobile, email: f.email, position: f.position, expected: f.expected, education: f.education };
    Object.keys(fill).forEach(function (k) { if (!str(n[k]).trim() && fill[k]) n[k] = fill[k]; });
    var cv = (got.result.uploads || {}).resume;
    if (!n.resumeLink && cv && cv.length) n.resumeLink = "/.netlify/functions/files?path=" + encodeURIComponent(cv[cv.length - 1].path);
    n.application = { linkId: got.id, on: got.result.on, address: f.address };
    return n;
  }
  function fileExam(a, got) {
    var r = got.result;
    var n = Object.assign({}, a);
    var rec = { examId: got.info.examId, title: got.info.examTitle, form: got.info.form || "", score: r.score, max: r.max, passing: r.passing, on: r.on, minutes: r.minutes, timedOut: !!r.timedOut,
      byCat: r.byCat, answers: r.answers, offsite: r.via !== "in person", by: r.markedBy || got.createdBy || "", linkId: got.id };
    n.exams = (n.exams || []).filter(function (x) { return x.linkId !== got.id; }).concat([rec]);
    moveTo(n, "Written Exam", ["Applied", "Screening"]);
    return n;
  }
  function fileInterview(a, got) {
    var r = got.result;
    var n = Object.assign({}, a);
    var rec = { type: r.type || got.info.type, interviewer: r.interviewer, date: r.on, roleId: got.info.roleId, guideId: got.info.guideId, answers: r.answers, overall: r.overall, verdict: r.verdict, notes: r.notes, signed: true, linkId: got.id };
    n.interviews = (n.interviews || []).filter(function (x) { return x.linkId !== got.id; }).concat([rec]);
    moveTo(n, "Interview", ["Applied", "Screening", "Written Exam"]);
    return n;
  }
  /* The applicant's own typed answers. Not an interview: nobody rated them. */
  function fileWritten(a, got) {
    var rec = { guideId: got.info.guideId, title: got.info.guideTitle || "Interview questions", on: got.result.on, answers: got.result.answers, linkId: got.id };
    return Object.assign({}, a, { written: (a.written || []).filter(function (x) { return x.linkId !== got.id; }).concat([rec]) });
  }
  /* Somebody already on file with the same number or the same name. */
  function digits(v) { return str(v).replace(/\D/g, "").slice(-10); }
  function letters(v) { return str(v).toLowerCase().replace(/[^a-z]+/g, " ").trim().split(" ").sort().join(" "); }
  function sameAs(n, list) {
    return list.filter(function (x) { return x.id !== n.id && ((digits(n.mobile).length === 10 && digits(n.mobile) === digits(x.mobile)) || (letters(n.name) && letters(n.name) === letters(x.name))); })[0] || null;
  }
  function blankApplicant(id, today) {
    return { id: id, name: "", roleId: "", position: "", dept: "Technical", source: "Facebook / Online", appliedOn: today, stage: "Applied", mobile: "", email: "", resumeLink: "", expected: "", notes: "",
      exams: [], interviews: [], aiSummary: "", aiVerdict: "", aiOn: "", education: "", years: "", history: [], background: [], rffiNote: "", hrVerdict: "", hrRating: "3", hrNotes: "", hrBy: "", hrOn: "", hiredEmpId: "" };
  }

  /* What a checked onboarding changes on the 201. Blank boxes are filled;
     a box that says something else is listed and only changed if HR ticks it. */
  var MOVE = ["birthdate", "sex", "civil", "mobile", "email", "address", "emergName", "emergRel", "emergNo", "sssNo", "philhealthNo", "pagibigNo", "tinNo"];
  var NAMES = { birthdate: "Birth date", sex: "Sex", civil: "Civil status", mobile: "Mobile", email: "Email", address: "Address", emergName: "Emergency contact", emergRel: "Relationship", emergNo: "Emergency number", sssNo: "SSS No.", philhealthNo: "PhilHealth No.", pagibigNo: "Pag-IBIG No.", tinNo: "TIN" };
  function onboardDiff(e, form) {
    return MOVE.filter(function (k) { return form[k] && str(e[k]).trim() !== form[k]; }).map(function (k) { return { k: k, n: NAMES[k], was: str(e[k]).trim(), now: form[k] }; });
  }
  function onboardLinks(got, take) {
    var out = [], r = got.result, rec = recordUrl(got.id);
    Object.keys(r.uploads || {}).forEach(function (k) {
      if (take && !take[k]) return;
      r.uploads[k].forEach(function (f) { out.push({ row: k, url: "/.netlify/functions/files?path=" + encodeURIComponent(f.path), title: f.name }); });
    });
    (r.docs || []).forEach(function (d) { if (d.row) out.push({ row: d.row, url: rec + "#" + d.id, title: "Signed: " + d.title }); });
    if ((r.ppe || []).length) out.push({ row: "ppe", url: rec + "#ppe", title: "Signed: PPE and items received" });
    out.push({ row: "datasheet", url: rec, title: "Signed onboarding record" });
    return out;
  }

  /* ---- loading and filing ---- */

  function modalOpen() { return !!document.querySelector("#modal-root .modal"); }
  function linksFor(refId) { return st.links.filter(function (l) { return refId && l.refId === refId; }); }

  function refresh() {
    if (st.pending) return st.pending;
    st.pending = call({ action: "list" }).then(function (out) {
      st.links = out.links || [];
      st.error = "";
    }, function (err) { st.error = err.message; }).then(function () {
      st.loaded = true;
      st.pending = null;
      return autoFile().then(function (n) { ensureNav(); return n; });
    });
    return st.pending;
  }

  /* An open applicant window holds its own copy and saves over ours, so
     nothing is filed until every window is closed. */
  function autoFile() {
    if (st.filing || typeof S === "undefined" || !S.ready || modalOpen()) return Promise.resolve(0);
    var todo = st.links.filter(function (l) { return l.status === "Done" && !l.filedAt && l.kind !== "onboard"; });
    if (!todo.length) return Promise.resolve(0);
    st.filing = true;
    var n = 0;
    return todo.reduce(function (p, l) {
      return p.then(function () { return modalOpen() ? false : fileOne(l); }).then(function (did) { if (did) n += 1; }, function (err) { st.error = err.message; });
    }, Promise.resolve()).then(function () {
      st.filing = false;
      if (n) { toast(n + (n === 1 ? " finished hiring form" : " finished hiring forms") + " filed on the applicant.", "ok"); }
      ensureNav();
      if (S.ui.view === VIEW || n) redraw();
      return n;
    });
  }
  function fileOne(l) {
    return call({ action: "get", id: l.id }).then(function (got) {
      if (got.filedAt) { l.filedAt = got.filedAt; return false; }
      if (got.kind === "exam" && got.result.score == null) { l.toMark = true; return false; }
      var a = got.refId ? S.applicants[got.refId] : null;
      if (!a) {
        if (got.kind !== "apply" || got.refId) { l.orphan = true; return false; }
        /* the same id every time, so a second try cannot make a second applicant */
        a = S.applicants["a_" + got.id] || blankApplicant("a_" + got.id, got.result.on);
      }
      var n = got.kind === "apply" ? fileApplication(a, got) : got.kind === "exam" ? fileExam(a, got) : got.info.by === "applicant" ? fileWritten(a, got) : fileInterview(a, got);
      if (!S.applicants[n.id]) {
        var twin = sameAs(n, Object.values(S.applicants));
        if (twin) n.notes = "May already be on file: " + twin.name + ", applied " + (twin.appliedOn || "earlier") + " (" + (twin.stage || "Applied") + ").";
      }
      return Promise.resolve(put("applicants", n.id, n)).then(function (ok) {
        if (ok === false || (ok && ok.ok === false)) throw new Error("The applicant did not save. It will be tried again.");
        return call({ action: "filed", id: got.id, refId: n.id });
      }).then(function () { l.filedAt = new Date().toISOString(); l.refId = n.id; l.name = l.name || n.name; return true; });
    });
  }

  /* ---- drawing ---- */

  function typed(l) { return l.kind === "interview" && l.by === "applicant"; }
  function kindOf(l) { return typed(l) ? "Interview questions" : KIND[l.kind]; }
  function pill(l) {
    if (l.status === "Done" && l.kind === "onboard" && !l.filedAt) return '<span class="pill warn">Signed, check it</span>';
    if (l.toMark) return '<span class="pill warn">Mark the typed answers</span>';
    if (l.orphan) return '<span class="pill crit">Applicant was deleted</span>';
    if (l.status === "Done") return '<span class="pill ok">' + (l.filedAt ? "Finished and filed" : "Finished") + "</span>";
    if (l.status === "Started") return '<span class="pill acc">Taking it now</span>';
    if (l.status === "Open") return '<span class="pill mut">' + (l.openedAt ? "Opened " + esc(when(l.openedAt)) : "Not opened yet") + "</span>";
    return '<span class="pill mut">' + esc(l.status) + "</span>";
  }
  function actions(l) {
    var b = function (a, t, pri) { return '<button type="button" class="btn sm' + (pri ? " pri" : "") + '" data-hh="' + a + '" data-id="' + esc(l.id) + '">' + t + "</button>"; };
    if (l.url && l.kind === "interview" && !typed(l)) return b("enter", "Open interview view", 1) + " " + b("show", "Link for an interviewer") + " " + b("stop", "Stop");
    if (l.url) return b("show", "QR and link") + " " + b("stop", "Stop");
    if (l.status !== "Done") return "";
    return (l.kind === "onboard" && !l.filedAt ? b("check", "Check and file to 201", 1) + " " : "") + (l.toMark ? b("mark", "Mark answers", 1) + " " : "")
      + '<a class="btn sm" href="' + esc(recordUrl(l.id)) + '" target="_blank" rel="noopener">Open the paper</a>';
  }
  function table(links, withName) {
    if (!links.length) return "";
    return '<div class="tw"><table><thead><tr>' + (withName ? "<th>Name</th>" : "") + "<th>Form</th><th>Status</th><th>Sent</th><th></th></tr></thead><tbody>" + links.map(function (l) {
      return "<tr>" + (withName ? '<td class="nm">' + esc(l.name || "New applicant") + "</td>" : "") + "<td>" + esc(kindOf(l)) + (l.title && l.title !== KIND[l.kind] ? '<div class="lbl" style="text-transform:none;letter-spacing:0">' + esc(l.title) + "</div>" : "") + "</td><td>" + pill(l)
        + '</td><td class="mono">' + esc(when(l.createdAt)) + '</td><td style="white-space:nowrap">' + actions(l) + "</td></tr>";
    }).join("") + "</tbody></table></div>";
  }
  function errorNote() { return st.error ? '<div class="note" style="border-left-color:var(--danger)">' + esc(st.error) + "</div>" : ""; }

  function waiting() { return st.links.filter(function (l) { return l.status === "Done" && !l.filedAt && (l.kind === "onboard" || l.toMark || l.orphan); }); }

  function viewHtml() {
    var w = waiting(), live = st.links.filter(function (l) { return l.url; }), old = st.links.filter(function (l) { return !l.url && w.indexOf(l) < 0; }).slice(0, 60);
    var sec = function (t, h) { return '<div class="sect-h"><h2>' + t + '</h2><span class="rule"></span></div>' + h; };
    var card = function (h, none) { return '<div class="card">' + (h || '<div class="empty">' + none + "</div>") + "</div>"; };
    return errorNote() + '<div class="row" style="margin-bottom:14px"><button type="button" class="btn pri" data-hh="new-apply">New applicant: application form</button><button type="button" class="btn" data-hh="reload">Refresh</button></div>'
      + '<div class="note">Send a form as a link, or show its QR and scan it with the office iPad. Exams and interviews start from the applicant under Recruitment. Onboarding starts from the employee’s 201, Onboarding tab.</div>'
      + sec("Needs you", card(table(w, true), st.loaded ? "Nothing to check." : "Loading…")) + sec("Sent, not finished", card(table(live, true), "No open links.")) + sec("Finished and closed", card(table(old, true), "None yet."));
  }

  /* The script for a position: the one set on the role, or the one whose title
     fits. First line that fits the position wins. */
  var FITS = [
    [/motor ?pool/i, /motorpool staff/i], [/driver|operator|mechanic|truck/i, /driver|operator/i], [/mepf/i, /mepf/i], [/quantity|\bqs\b/i, /quantity surveyor/i], [/warehouse/i, /warehouseman/i],
    [/time ?keeper/i, /timekeeper/i], [/logistic/i, /logistics/i], [/purchas|procure/i, /purchasing/i], [/material/i, /material controller/i], [/human resource|\bhr\b/i, /human resource/i],
    [/office engineer/i, /office engineer/i], [/project manager/i, /project manager/i], [/(site|project|civil).*engineer|engineer.*(site|project)/i, /site.*engineer/i],
    [/labor|mason|painter|carpenter|steel|welder|helper|foreman/i, /site worker/i], [/admin|document|encoder/i, /admin staff/i],
  ];
  function guideFor(a, role, guides) {
    if (role && role.guideId && guides.some(function (g) { return g.id === role.guideId; })) return role.guideId;
    var job = str(a.position) || str(role && role.title);
    var fit = FITS.filter(function (f) { return f[0].test(job); })[0];
    var g = fit && guides.filter(function (x) { return fit[1].test(str(x.title)); })[0];
    return g ? g.id : "";
  }

  function opts(list, on) {
    return list.sort(function (p, q) { return str(p.title).localeCompare(str(q.title)); }).map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === on ? " selected" : "") + ">" + esc(x.title) + "</option>"; }).join("");
  }
  function guidePick(a) {
    var guides = Object.values(S.exams).filter(function (x) { return x.kind === "guide" && (x.items || []).length; });
    return '<select id="hh-guide" aria-label="Interview questions for which job"><option value="">Interview questions for…</option>' + opts(guides, guideFor(a, S.roles[a.roleId] || {}, guides)) + "</select>";
  }
  /* On each row of Recruitment, Initial interviews. */
  function interviewCell(a) {
    var l = linksFor(a.id).filter(function (x) { return typed(x) && (x.url || x.status === "Done"); })[0];
    return (l && l.status === "Done" ? '<a class="btn sm" href="' + esc(recordUrl(l.id)) + '" target="_blank" rel="noopener">Typed answers</a> ' : l ? '<span class="pill mut">Questions sent</span> ' : "")
      + '<button type="button" class="btn sm pri" data-hh="talk" data-ref="' + esc(a.id) + '">Interview</button> ';
  }
  function talkModal(a) {
    openModal({
      title: "Interview — " + a.name,
      body: '<div class="stack"><div class="f"><label for="hh-guide">Questions</label>' + guidePick(a) + "</div>"
        + '<div class="hint"><b>Send the questions</b> gives a link and a QR. The applicant reads the questions and types the answers on the second HR site, on a phone or the office iPad.</div><div class="hint"><b>Interview now</b> opens your own page there, with what they typed beside each question.</div>' + table(linksFor(a.id).filter(function (l) { return l.kind === "interview"; }), false) + "</div>",
      foot: '<button type="button" class="btn" id="hh-cancel">Close</button><button type="button" class="btn" data-hh="room" data-ref="' + esc(a.id) + '">Interview now</button><button type="button" class="btn pri" data-hh="ask" data-ref="' + esc(a.id) + '">Send the questions</button>',
    });
    el("hh-cancel").onclick = function () { closeModal(); redraw(); };
  }

  function applicantPanel(a) {
    var saved = typeof S !== "undefined" && S.applicants[a.id];
    var h = '<div class="sect-h" style="margin:10px 0 0"><h2 style="font-size:12.5px">Paperless forms</h2><span class="rule"></span></div>';
    if (!saved) return h + '<div class="note">Save this applicant first. Then you can send the application form, the exam and the interview to a phone or the office iPad.</div>';
    var exams = Object.values(S.exams).filter(function (x) { return x.kind === "exam" && !x.programme && x.audience !== "staff" && ((x.items || []).length || (x.written || []).length); });
    var role = S.roles[a.roleId] || {};
    var id = 'data-ref="' + esc(a.id) + '"';
    var form = typeof window !== "undefined" && typeof window.assignedForm === "function" ? window.assignedForm(a) : null;
    return h + errorNote() + '<div class="row" style="flex-wrap:wrap;gap:8px">'
      + '<button type="button" class="btn sm" data-hh="apply" ' + id + ">Application form</button>"
      + '<select id="hh-exam" aria-label="Which exam">' + opts(exams, (role.examIds || [])[0] || (form && form.id)) + '</select><button type="button" class="btn sm pri" data-hh="exam" ' + id + ">Give the exam</button></div>"
      + '<div class="row" style="flex-wrap:wrap;gap:8px">' + guidePick(a) + '<button type="button" class="btn sm pri" data-hh="ask" ' + id + ">Send the questions to the applicant</button>" + '<button type="button" class="btn sm pri" data-hh="room" ' + id + ">Interview now</button>"
      + '<button type="button" class="btn sm" data-hh="interview" ' + id + ">Send to an interviewer</button></div>"
      + '<div class="hint">Finished forms are filed here by themselves once this window is closed. The applicant types the answers on the second HR site, and they show beside each question when you press Interview now.</div>' + table(linksFor(a.id), false);
  }

  function employeePanel(e) {
    return '<div class="sect-h" style="margin:6px 0 0"><h2 style="font-size:12.5px">Paperless onboarding</h2><span class="rule"></span></div>' + errorNote()
      + '<div class="row"><button type="button" class="btn pri" data-hh="onboard" data-ref="' + esc(e.id) + '">Start onboarding on phone or iPad</button><span class="hint">Details, requirements, company documents and PPE, signed once.</span></div>' + table(linksFor(e.id), false);
  }

  function examButton(x) { return x.programme ? "" : '<button type="button" class="btn sm" data-hh="questions" data-id="' + esc(x.id) + '">Questions (' + ((x.items || []).length + (x.written || []).length) + ")</button> "; }
  function resourceButton(r) {
    return '<button type="button" class="btn sm" data-hh="resfile" data-id="' + esc(r.id) + '">' + (r.file ? "Replace file" : "Upload file") + "</button> ";
  }

  function redraw() {
    if (typeof render === "function" && !modalOpen()) render();
  }
  function ensureNav() {
    var nav = el("nav");
    if (!nav || typeof S === "undefined") return;
    var btn = nav.querySelector('[data-nav="' + VIEW + '"]');
    if (!btn) {
      btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("data-nav", VIEW);
      var after = nav.querySelector('[data-nav="recruit"]');
      if (after) after.parentNode.insertBefore(btn, after.nextSibling);
      else nav.appendChild(btn);
      btn.onclick = function () { window.go(VIEW); };
    }
    var n = waiting().length;
    btn.className = "nav-i" + (S.ui.view === VIEW ? " on" : "");
    btn.innerHTML = '<svg><use href="#i-check"/></svg><span>Paperless Hiring</span>' + (n ? '<span class="cnt">' + n + "</span>" : "");
  }

  /* ---- windows ---- */

  function showLink(l, back) {
    var here = l.url.replace("#t=", "#p=1&t=");
    var what = { apply: "fill in your application form", exam: "take your exam", interview: typed(l) ? "read the interview questions and type your answers" : "do the interview of " + (l.name || "the applicant"), onboard: "finish your onboarding" }[l.kind];
    var msg = "CORCONDEV HR: please open this link to " + what + ": " + l.url;
    var rec = l.kind === "onboard" ? S.employees[l.refId] : S.applicants[l.refId];
    var to = l.kind === "interview" && !typed(l) ? {} : rec || {};
    var qr = "";
    try { qr = window.hrQr.svg(here, { px: 220, title: "QR code for the office iPad" }); } catch (e) { qr = ""; }
    openModal({
      title: kindOf(l) + (l.name ? " — " + l.name : ""),
      body: '<div style="display:flex;gap:18px;flex-wrap:wrap;align-items:center">' + (qr ? '<div style="background:#fff;padding:6px;border:1px solid var(--line2,#ccc);border-radius:6px;line-height:0">' + qr + "</div>" : "")
        + '<div style="flex:1;min-width:220px"><b>At the office</b><div class="hint" style="margin:4px 0 8px">Scan this with the iPad camera, or open it on this device.</div><a class="btn" href="' + esc(here) + '" target="_blank" rel="noopener">Open here</a></div></div>'
        + '<div class="sect-h" style="margin:16px 0 6px"><h2 style="font-size:12.5px">Or send it</h2><span class="rule"></span></div><input id="hh-url" aria-label="Link" readonly value="' + esc(l.url) + '" style="width:100%;font-family:var(--f-mono);font-size:12px">'
        + '<div class="row" style="margin-top:8px;flex-wrap:wrap"><button type="button" class="btn" id="hh-copy">Copy the message</button>'
        + (to.mobile ? '<a class="btn" href="sms:' + esc(str(to.mobile).replace(/[^\d+]/g, "")) + "?&body=" + esc(encodeURIComponent(msg)) + '">Text ' + esc(to.mobile) + "</a>" : "")
        + (to.email ? '<a class="btn" href="mailto:' + esc(to.email) + "?subject=" + encodeURIComponent("CORCONDEV " + kindOf(l)) + "&body=" + esc(encodeURIComponent(msg)) + '">Email</a>' : "") + "</div>"
        + '<div class="hint" style="margin-top:8px">Anyone who has this link can open it, so send it only to ' + (l.kind === "interview" && !typed(l) ? "the interviewer" : "this person") + "." + (l.kind === "exam" ? " Once started, the time cannot be stopped." : "") + "</div>",
      foot: '<button type="button" class="btn pri" id="hh-done">Close</button>',
    });
    el("hh-done").onclick = function () { closeModal(); if (back) back(); else redraw(); };
    el("hh-copy").onclick = function () {
      navigator.clipboard.writeText(msg).then(function () { toast("Copied. Paste it in Messenger or a text.", "ok"); }, function () { el("hh-url").select(); });
    };
  }

  function make(body, back) {
    return call(Object.assign({ action: "create" }, body)).then(function (out) {
      st.links.unshift(out.link);
      showLink(out.link, back);
    }, function (err) { toast(err.message, "err"); });
  }

  function onboardModal(e) {
    var res = Object.values(S.resources).filter(function (r) { return r.dept === "All" || r.dept === e.dept; }).sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
    var ready = res.filter(function (r) { return r.file; });
    var missing = res.filter(function (r) { return r.required && !r.file; });
    var keys = ["photo", "govid", "psa", "brgy", "nbi", "med", "drug", "sss", "phic", "hdmf", "tin", "resume", "tor", "certs", "license", "coeemp", "sketch"];
    var skip = { tor: 1, certs: 1, license: 1, coeemp: 1, nbi: 1 };
    var name = {};
    DOCS.forEach(function (d) { name[d.k] = d.n; });
    var tick = function (cls, v, label, on) { return '<label style="display:flex;gap:8px;align-items:center;padding:3px 0"><input type="checkbox" class="' + cls + '" value="' + esc(v) + '"' + (on ? " checked" : "") + ">" + esc(label) + "</label>"; };
    openModal({
      title: "Start onboarding — " + e.name, wide: true,
      body: '<div class="stack"><div><b>Documents to read and accept</b>' + (ready.length ? ready.map(function (r) { return tick("hh-res", r.id, r.title, r.required); }).join("") : '<div class="note">No onboarding document has a file yet.</div>')
        + (missing.length ? '<div class="note">Not included, because no file is uploaded: ' + missing.map(function (r) { return esc(r.title); }).join(", ") + '. Upload them under Onboarding, Resource library.</div>' : "")
        + '</div><div><b>Requirements to photograph</b><div style="columns:2 220px">' + keys.map(function (k) { var d = (e.docs || {})[k] || {}; return tick("hh-up", k, name[k] || k, !d.link && d.s !== "na" && !skip[k]); }).join("") + "</div></div>"
        + '<div class="f"><label for="hh-ppe">PPE, uniform and ID given today, one per line</label><textarea id="hh-ppe" placeholder="1 hard hat&#10;1 safety vest"></textarea></div><div class="f"><label for="hh-show">Link of the onboarding presentation, if there is one</label><input id="hh-show" placeholder="https://corcondev-hr.netlify.app/present#t=…"></div></div>',
      foot: '<button type="button" class="btn" id="hh-cancel">Cancel</button><button type="button" class="btn pri" id="hh-go">Make the link</button>',
    });
    el("hh-cancel").onclick = closeModal;
    el("hh-go").onclick = function () {
      var vals = function (c) { return Array.prototype.map.call(document.querySelectorAll("." + c + ":checked"), function (x) { return x.value; }); };
      this.disabled = true;
      var b = this;
      make({ kind: "onboard", refId: e.id, resources: vals("hh-res"), uploads: vals("hh-up"), ppe: el("hh-ppe").value.split("\n"), presentation: el("hh-show").value }).then(function () { b.disabled = false; });
    };
  }

  function checkModal(l) {
    call({ action: "get", id: l.id }).then(function (got) {
      var e = S.employees[got.refId];
      if (!e) { toast("That 201 record is no longer on file.", "err"); return; }
      var diff = onboardDiff(e, got.result.form), ups = got.result.uploads || {}, name = {};
      DOCS.forEach(function (d) { name[d.k] = d.n; });
      openModal({
        title: "Check the onboarding — " + e.name, wide: true,
        body: '<div class="stack"><div class="note">Open each picture and make sure it is clear and is theirs. Only what is ticked goes to the 201.</div>'
          + (diff.length ? '<div class="tw"><table><thead><tr><th></th><th>Detail</th><th>On the 201 now</th><th>What they gave</th></tr></thead><tbody>' + diff.map(function (d) {
            return '<tr><td><input type="checkbox" class="hh-f" aria-label="' + esc(d.n) + '" value="' + d.k + '"' + (d.was ? "" : " checked") + "></td><td>" + esc(d.n) + "</td><td>" + (d.was ? esc(d.was) : '<span class="lbl">blank</span>') + "</td><td><b>" + esc(d.now) + "</b></td></tr>";
          }).join("") + "</tbody></table></div>" : '<div class="lbl">Their details match the 201.</div>')
          + (Object.keys(ups).some(function (k) { return ups[k].length; }) ? '<div class="tw"><table><thead><tr><th></th><th>Requirement</th><th>Files</th></tr></thead><tbody>' + Object.keys(ups).filter(function (k) { return ups[k].length; }).map(function (k) {
            return '<tr><td><input type="checkbox" class="hh-u" aria-label="' + esc(name[k] || k) + '" value="' + esc(k) + '" checked></td><td>' + esc(name[k] || k) + "</td><td>" + ups[k].map(function (f, i) { return '<a href="/.netlify/functions/files?path=' + esc(encodeURIComponent(f.path)) + '" target="_blank" rel="noopener">Open ' + (i + 1) + "</a>"; }).join(" · ") + "</td></tr>";
          }).join("") + "</tbody></table></div>" : '<div class="lbl">No requirement photos were sent.</div>') + "</div>",
        foot: '<a class="btn" href="' + esc(recordUrl(l.id)) + '" target="_blank" rel="noopener">Open the signed paper</a><button type="button" class="btn" id="hh-cancel">Not yet</button><button type="button" class="btn pri" id="hh-go">File to the 201</button>',
      });
      el("hh-cancel").onclick = closeModal;
      el("hh-go").onclick = function () {
        var fields = {}, take = {}, b = this;
        document.querySelectorAll(".hh-f:checked").forEach(function (x) { fields[x.value] = got.result.form[x.value]; });
        document.querySelectorAll(".hh-u:checked").forEach(function (x) { take[x.value] = true; });
        b.disabled = true;
        /* the 201 as it is now, not as it was when this window opened */
        var n = Object.assign({}, S.employees[e.id], fields);
        n.docs = Object.assign({}, n.docs);
        onboardLinks(got, take).forEach(function (x) {
          var v = Object.assign({}, n.docs[x.row]);
          docAddLink(v, x.url, x.title, got.result.on);
          v.s = "on";
          v.filed = v.filed || got.result.on;
          n.docs[x.row] = v;
        });
        var ob = Object.assign({ id: e.id, empId: e.id }, S.onboarding[e.id]);
        ob.items = Object.assign({}, ob.items);
        (got.result.docs || []).forEach(function (d) { ob.items[d.id] = { done: true, date: got.result.on, linkId: got.id }; });
        Promise.resolve(put("employees", n.id, n)).then(function (ok) {
          if (ok === false || (ok && ok.ok === false)) throw new Error("The 201 did not save. Try again.");
          return put("onboarding", e.id, ob);
        }).then(function () { return call({ action: "filed", id: l.id }); }).then(function () {
          l.filedAt = new Date().toISOString();
          closeModal();
          toast("Filed to the 201 of " + e.name + ".", "ok");
          ensureNav();
          redraw();
        }).catch(function (err) { b.disabled = false; toast(err.message, "err"); });
      };
    }).catch(function (err) { toast(err.message, "err"); });
  }

  function markModal(l) {
    call({ action: "get", id: l.id }).then(function (got) {
      var w = got.result.written;
      openModal({
        title: "Mark the typed answers — " + l.name, wide: true,
        body: '<div class="stack">' + w.map(function (x, i) {
          return '<div class="card"><div class="card-b"><b>' + esc(x.q) + '</b><div style="white-space:pre-wrap;margin:8px 0">' + (x.a ? esc(x.a) : '<span class="lbl">No answer</span>') + "</div>" + (x.model ? '<div class="note" style="margin:0 0 8px"><b>Model answer:</b> ' + esc(x.model) + "</div>" : "")
            + '<label>Mark out of ' + x.pts + ' <input type="number" class="hh-m" min="0" max="' + x.pts + '" step="0.5" value="' + (x.mark == null ? "" : x.mark) + '" style="width:80px" data-i="' + i + '"></label></div></div>';
        }).join("") + "</div>",
        foot: '<button type="button" class="btn" id="hh-cancel">Cancel</button><button type="button" class="btn pri" id="hh-go">Save the marks</button>',
      });
      el("hh-cancel").onclick = closeModal;
      el("hh-go").onclick = function () {
        var marks = Array.prototype.map.call(document.querySelectorAll(".hh-m"), function (x) { return x.value; });
        call({ action: "mark", id: l.id, marks: marks }).then(function () { l.toMark = false; closeModal(); return refresh(); }).then(redraw).catch(function (err) { toast(err.message, "err"); });
      };
    }).catch(function (err) { toast(err.message, "err"); });
  }

  /* A file straight to private storage; its path comes back. */
  function store(file, parentId) {
    return post("/.netlify/functions/files", { op: "upload_url", title: file.name, contentMimeType: file.type, size: file.size, parentId: parentId }).then(function (s) {
      return fetch(s.uploadUrl, { method: "PUT", credentials: "omit", headers: { "content-type": file.type || "application/octet-stream", "x-upsert": "true" }, body: file }).then(function (res) {
        if (!res.ok) throw new Error("The file did not upload (" + res.status + "). Try again.");
        return s.path;
      });
    });
  }
  function pick(accept, then) {
    var i = document.createElement("input");
    i.type = "file";
    i.accept = accept;
    i.onchange = function () { if (i.files && i.files[0]) then(i.files[0]); };
    i.click();
  }
  function resourceFile(id) {
    pick("application/pdf,image/*", function (file) {
      if (file.size > 25 * 1024 * 1024) { toast("That file is over 25 MB. Save a smaller PDF first.", "err"); return; }
      toast("Uploading " + file.name + "…");
      store(file, "hire-library").then(function (path) { return call({ action: "library", path: path }); }).then(function (out) {
        var path = out.file.path;
        var r = Object.assign({}, S.resources[id], { file: Object.assign({ name: file.name, on: TODAY }, out.file), updated: TODAY });
        /* the Open link on the library and on every checklist */
        var old = S.resources[id].file;
        if (!r.link || r.draft || (old && r.link.indexOf(encodeURIComponent(old.path)) >= 0)) r.link = "/.netlify/functions/files?path=" + encodeURIComponent(path);
        /* the finished file takes the place of the Word draft */
        if (r.draft) { delete r.draft; if (/^DRAFT\b/.test(r.notes || "")) r.notes = ""; }
        return put("resources", id, r);
      }).then(function () { toast("Uploaded. New hires can now read it on screen.", "ok"); redraw(); }).catch(function (err) { toast(err.message, "err"); });
    });
  }

  /* ---- exam questions ---- */

  function examProblem(x) {
    for (var i = 0; i < x.items.length; i += 1) {
      var it = x.items[i];
      if (!it.q.trim()) return "Question " + (i + 1) + " is blank.";
      if (it.opts.length < 2) return "Question " + (i + 1) + " needs at least two choices.";
      if (!(it.a >= 0 && it.a < it.opts.length)) return "Mark the correct answer of question " + (i + 1) + ".";
    }
    for (var j = 0; j < x.written.length; j += 1) if (!x.written[j].q.trim()) return "Typed question " + (j + 1) + " is blank.";
    if (!x.items.length && !x.written.length) return "Add at least one question.";
    return x.passing > x.maxScore ? "The passing mark is higher than the total of " + x.maxScore + "." : "";
  }

  function questionsModal(id) {
    var x = JSON.parse(JSON.stringify(S.exams[id]));
    x.items = x.items || [];
    x.written = x.written || [];
    var letters = "ABCDEF";
    function grab() {
      document.querySelectorAll("[data-qi]").forEach(function (box) {
        var it = x.items[+box.dataset.qi], keep = [], a = -1;
        var on = box.querySelector("input[type=radio]:checked");
        it.q = box.querySelector(".q").value;
        box.querySelectorAll(".o").forEach(function (o, i) { if (o.value.trim()) { if (on && +on.value === i) a = keep.length; keep.push(o.value.trim()); } });
        it.opts = keep; it.a = a; it.c = box.querySelector(".c").value.trim() || "General";
      });
      document.querySelectorAll("[data-wi]").forEach(function (box) {
        var w = x.written[+box.dataset.wi];
        w.q = box.querySelector(".q").value; w.model = box.querySelector(".m").value; w.pts = Math.max(1, Number(box.querySelector(".p").value) || 2);
      });
      if (el("hh-time")) { x.timeMin = Math.max(1, Number(el("hh-time").value) || 45); x.passing = Math.max(0, Number(el("hh-pass").value) || 0); }
      x.maxScore = x.items.length + x.written.reduce(function (s, w) { return s + (Number(w.pts) || 2); }, 0);
    }
    function pic(kind, i, it) {
      return (it.img ? '<img alt="Picture for this question" src="/.netlify/functions/files?path=' + esc(encodeURIComponent(it.img)) + '" style="max-width:100%;max-height:180px;display:block;margin:6px 0">' : "")
        + '<button type="button" class="btn sm" data-pic="' + kind + "." + i + '">' + (it.img ? "Change picture" : "Add picture") + "</button> " + '<button type="button" class="btn sm danger" data-del="' + kind + "." + i + '">Delete question</button>';
    }
    function draw() {
      openModal({
        title: "Questions — " + x.title, wide: true,
        body: '<div class="stack"><div class="grid3"><div class="f"><label for="hh-time">Minutes</label><input id="hh-time" type="number" min="1" value="' + (x.timeMin || 45) + '"></div><div class="f"><label for="hh-pass">Passing mark</label><input id="hh-pass" type="number" min="0" value="' + (x.passing || 0) + '"></div><div class="f"><label>Total</label><div style="padding-top:8px"><b id="hh-total">' + (x.items.length + x.written.reduce(function (s, w) { return s + (Number(w.pts) || 2); }, 0)) + "</b> points</div></div></div>"
          + x.items.map(function (it, i) {
            return '<div class="card" data-qi="' + i + '"><div class="card-b"><div class="f"><label>Question ' + (i + 1) + '</label><textarea class="q">' + esc(it.q) + '</textarea></div><div class="hint">Tick the correct answer. Leave extra choices blank.</div>'
              + letters.split("").slice(0, Math.max(4, Math.min(6, it.opts.length + 1))).map(function (L, k) { return '<div class="row" style="margin:4px 0"><input type="radio" name="hh-a' + i + '" value="' + k + '" aria-label="' + L + ' is correct"' + (it.a === k ? " checked" : "") + "><b>" + L + '</b><input class="o" aria-label="Choice ' + L + '" value="' + esc(it.opts[k] || "") + '" style="flex:1"></div>'; }).join("")
              + '<div class="f"><label>Section</label><input class="c" value="' + esc(it.c || "General") + '"></div>' + pic("items", i, it) + "</div></div>";
          }).join("")
          + x.written.map(function (w, i) {
            return '<div class="card" data-wi="' + i + '"><div class="card-b"><div class="f"><label>Typed question ' + (i + 1) + ', marked by HR</label><textarea class="q">' + esc(w.q) + '</textarea></div><div class="f"><label>Model answer, seen by HR only</label><textarea class="m">' + esc(w.model || "") + '</textarea></div><div class="f"><label>Points</label><input class="p" type="number" min="1" max="100" value="' + (Number(w.pts) || 2) + '" style="width:90px"></div>' + pic("written", i, w) + "</div></div>";
          }).join("")
          + '<div class="row"><button type="button" class="btn" id="hh-addq">Add a multiple choice question</button><button type="button" class="btn" id="hh-addw">Add a typed question</button></div></div>',
        foot: '<button type="button" class="btn" id="hh-cancel">Cancel</button><button type="button" class="btn pri" id="hh-go">Save the questions</button>',
      });
      el("hh-cancel").onclick = closeModal;
      document.querySelectorAll("[data-wi] .p").forEach(function (b) {
        b.oninput = function () {
          var t = x.items.length;
          document.querySelectorAll("[data-wi] .p").forEach(function (y) { t += Math.max(1, Number(y.value) || 2); });
          el("hh-total").textContent = t;
        };
      });
      el("hh-addq").onclick = function () { grab(); x.items.push({ q: "", opts: [], a: -1, c: "General" }); draw(); last("[data-qi]"); };
      el("hh-addw").onclick = function () { grab(); x.written.push({ q: "", model: "", pts: 2 }); draw(); last("[data-wi]"); };
      document.querySelectorAll("[data-del]").forEach(function (b) { b.onclick = function () { grab(); var p = b.dataset.del.split("."); x[p[0]].splice(+p[1], 1); draw(); }; });
      document.querySelectorAll("[data-pic]").forEach(function (b) {
        b.onclick = function () {
          pick("image/png,image/jpeg", function (file) {
            grab();
            b.disabled = true;
            store(file, "hire-exam").then(function (path) { var p = b.dataset.pic.split("."); x[p[0]][+p[1]].img = path; draw(); }, function (err) { b.disabled = false; toast(err.message, "err"); });
          });
        };
      });
      el("hh-go").onclick = function () {
        grab();
        var bad = examProblem(x);
        if (bad) { toast(bad, "err"); return; }
        /* questions somebody already answered keep their order; only this copy changes */
        Promise.resolve(put("exams", x.id, x)).then(function () { closeModal(); toast("Saved. This exam can now be taken on screen.", "ok"); render(); }, function (err) { toast(err.message, "err"); });
      };
    }
    function last(sel) { var all = document.querySelectorAll(sel); var b = all[all.length - 1]; if (b) { b.scrollIntoView({ block: "center" }); b.querySelector(".q").focus(); } }
    draw();
  }

  /* ---- clicks ---- */

  function interviewModal(ref, guideId) {
    openModal({
      title: "Send to an interviewer",
      body: '<div class="stack"><div class="f"><label for="hh-who">Who will interview</label>' + namePick("hh-who", "") + '</div><div class="f"><label for="hh-type">Interview</label><select id="hh-type">' + ["Initial Interview", "Role Interview", "HR Screening", "Technical", "Departmental", "Final"].map(function (t) { return "<option>" + t + "</option>"; }).join("") + "</select></div>"
        + '<div class="hint">For a department head who has no HR sign-in. They see the applicant’s name, position and these questions only.</div></div>',
      foot: '<button type="button" class="btn" id="hh-cancel">Cancel</button><button type="button" class="btn pri" id="hh-go">Make the link</button>',
    });
    el("hh-cancel").onclick = function () { window.appEditor(ref); };
    el("hh-go").onclick = function () { make({ kind: "interview", refId: ref, guideId: guideId, interviewer: el("hh-who").value, type: el("hh-type").value }, function () { window.appEditor(ref); }); };
  }

  /* The interview view on the second site, through a door good for two minutes.
     The window opens on the click itself, or the browser blocks it. */
  function enterRoom(ready, t) {
    var w = window.open("", "_blank");
    t.disabled = true;
    return ready().then(function (id) { return call({ action: "room-door", id: id }); }).then(function (out) {
      t.disabled = false;
      if (!w) { window.location.href = out.url; return; }
      w.opener = null;
      w.location.replace(out.url);
    }).catch(function (err) { if (w) w.close(); t.disabled = false; toast(err.message, "err"); });
  }
  function interviewNow(ref, guideId, t, back) {
    enterRoom(function () {
      return call({ action: "create", kind: "interview", refId: ref, guideId: guideId }).then(function (out) { st.links.unshift(out.link); return out.link.id; });
    }, t).then(back);
  }

  function onClick(t) {
    var a = t.dataset.hh, ref = t.dataset.ref, l = st.links.filter(function (x) { return x.id === t.dataset.id; })[0];
    /* back to the window the press came from */
    var back = ref ? (el("a-name") ? function () { window.appEditor(ref); } : function () { talkModal(S.applicants[ref]); }) : null;
    if (a === "new-apply") make({ kind: "apply" });
    else if (a === "reload") refresh().then(redraw);
    else if (a === "apply") make({ kind: "apply", refId: ref }, back);
    else if (a === "exam") make({ kind: "exam", refId: ref, examId: el("hh-exam").value }, back);
    else if ((a === "interview" || a === "room" || a === "ask") && !el("hh-guide").value) toast("Pick which job's questions to ask first.", "err");
    else if (a === "room") interviewNow(ref, el("hh-guide").value, t, back);
    else if (a === "ask") make({ kind: "interview", by: "applicant", refId: ref, guideId: el("hh-guide").value }, back);
    else if (a === "talk") talkModal(S.applicants[ref]);
    else if (a === "enter") enterRoom(function () { return Promise.resolve(l.id); }, t);
    else if (a === "interview") interviewModal(ref, el("hh-guide").value);
    else if (a === "onboard") onboardModal(S.employees[ref]);
    else if (a === "questions") questionsModal(t.dataset.id);
    else if (a === "resfile") resourceFile(t.dataset.id);
    else if (a === "show") showLink(l);
    else if (a === "check") checkModal(l);
    else if (a === "mark") markModal(l);
    else if (a === "stop") {
      askConfirm(l.status === "Started" ? "They are taking this exam now. Stop it?" : "Stop this link? It will no longer open.").then(function (yes) {
        if (yes) return call({ action: "stop", id: l.id }).then(refresh).then(redraw);
      }).catch(function (err) { toast(err.message, "err"); });
    }
  }

  function attach(host) {
    if (host.__hrHireAttached) return;
    host.__hrHireAttached = true;
    var nav = host.renderNav;
    if (typeof nav === "function") host.renderNav = function () { var out = nav.apply(this, arguments); ensureNav(); return out; };
    var draw = host.render;
    if (typeof draw === "function") host.render = function () {
      if (typeof S !== "undefined" && S.ready && S.ui.view === VIEW) {
        host.renderNav();
        if (typeof host.setCrumb === "function") host.setCrumb("Paperless Hiring", "Application, exam, interview and onboarding");
        el("view").innerHTML = viewHtml();
        return;
      }
      return draw.apply(this, arguments);
    };
    document.addEventListener("click", function (ev) {
      var t = ev.target.closest && ev.target.closest("[data-hh]");
      if (t) { ev.preventDefault(); onClick(t); }
    });
    var tries = 0;
    var boot = setInterval(function () {
      tries += 1;
      if (typeof S !== "undefined" && S.ready) { clearInterval(boot); refresh().then(function () { if (S.ui.view === VIEW) redraw(); }); } else if (tries > 240) clearInterval(boot);
    }, 500);
    setInterval(function () { if (document.visibilityState === "visible" && typeof S !== "undefined" && S.ready) refresh(); }, 60000);
  }

  var api = {
    VIEW: VIEW, applicantPanel: applicantPanel, attach: attach, blankApplicant: blankApplicant, employeePanel: employeePanel, examButton: examButton, examProblem: examProblem, guideFor: guideFor,
    fileApplication: fileApplication, fileExam: fileExam, fileInterview: fileInterview, fileWritten: fileWritten, interviewCell: interviewCell, onboardDiff: onboardDiff, onboardLinks: onboardLinks, resourceButton: resourceButton, sameAs: sameAs, state: st,
  };
  return api;
});
