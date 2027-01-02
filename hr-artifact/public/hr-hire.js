/**
 * Paperless hiring, HR's side (2026-12-30).
 *
 * Makes the links that hire.html opens — bio-data, exam, interview,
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
 * One window leads HR through each applicant (talkModal, 2027-01-02): one link
 * for the bio-data, exam and questions, then the interview, HR's own
 * recommendation and the final interview. nextStep says which is next. Once
 * the forms are filed an AI reads the answers; its review is kept on the
 * applicant as aiReview, and as the written summary when HR wrote none.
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
  var KIND = { apply: "Bio-data", exam: "Exam", interview: "Interview", onboard: "Onboarding" };
  var st = { links: [], loaded: false, error: "", pending: null, filing: false, read: {}, ready: {} };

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

  var DECIDED = { hire: "Offer", hold: "On Hold", no: "Rejected" };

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
    var face = (got.result.uploads || {}).photo;
    if (face && face.length) n.photoLink = "/.netlify/functions/files?path=" + encodeURIComponent(face[face.length - 1].path);
    /* kept by the 201's own row, so they follow the person there when hired */
    var certs = ((got.result.uploads || {}).certs || []).map(function (f, i) { return { url: "/.netlify/functions/files?path=" + encodeURIComponent(f.path), title: "Certificate " + (i + 1), on: got.result.on }; });
    if (certs.length) {
      var had = (n.docs || {}).certs || {}, old = Array.isArray(had.links) ? had.links : [], more = certs.filter(function (x) { return !old.some(function (y) { return y && y.url === x.url; }); });
      n.docs = Object.assign({}, n.docs, { certs: Object.assign({ expiry: "" }, had, { s: "on", link: had.link || certs[0].url, filed: had.filed || got.result.on, links: old.concat(more) }) });
    }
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
    /* decided at the end of the final interview */
    if (DECIDED[r.go] && !CLOSED.test(str(a.stage))) { n.stage = DECIDED[r.go]; n.decision = { how: r.go, why: str(r.notes), by: r.interviewer, on: r.on }; }
    return n;
  }
  /* The applicant's own typed answers. Not an interview: nobody rated them. */
  function fileWritten(a, got) {
    var rec = { guideId: got.info.guideId, title: got.info.guideTitle || "Interview questions", on: got.result.on, answers: got.result.answers, linkId: got.id };
    return Object.assign({}, a, { written: (a.written || []).filter(function (x) { return x.linkId !== got.id; }).concat([rec]) });
  }
  /* The AI's reading, in words for the written summary the Recruitment list,
     the applicant and the printed comparison already use. A summary somebody
     typed stays. */
  function reviewText(r) {
    var part = function (t, l) { return l && l.length ? "\n\n" + t + "\n" + l.map(function (x) { return "- " + x; }).join("\n") : ""; };
    return "VERDICT\n" + (r.verdict || "None given") + "\n\nCOMMENT\n" + r.comment + part("STRENGTHS", r.strengths) + part("DOES NOT MATCH", r.mismatch) + part("TO CLARIFY", r.clarify);
  }
  function fileReview(a, r, today) {
    var n = Object.assign({}, a, { aiReview: r });
    if (!str(a.aiSummary).trim() || (a.aiReview && a.aiSummary === reviewText(a.aiReview))) { n.aiSummary = reviewText(r); n.aiVerdict = r.verdict; n.aiOn = today; }
    return n;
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
      return autoFile().then(function (n) { keepReviews(); ensureNav(); return n; });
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
      }).then(function () { l.filedAt = new Date().toISOString(); l.refId = n.id; l.name = l.name || n.name; readAnswers(n.id); return true; });
    });
  }

  /* The AI reads the answers once the forms of that link are all in, and the
     review waits here until no window is open, like the filing above. */
  function readAnswers(ref) {
    if (st.read[ref] || linksFor(ref).some(function (l) { return l.url && (l.kind === "apply" || l.kind === "exam" || typed(l)); })) return;
    st.read[ref] = true;
    call({ action: "review", refId: ref }).then(function (out) { if (!out.same) st.ready[ref] = out.review; }, function () { /* the final interview page asks again */ }).then(function () { delete st.read[ref]; keepReviews(); });
  }
  function keepReviews() {
    if (modalOpen() || typeof S === "undefined") return;
    Object.keys(st.ready).forEach(function (ref) {
      var r = st.ready[ref], a = S.applicants[ref];
      delete st.ready[ref];
      if (!a) return;
      var n = fileReview(a, r, typeof TODAY === "undefined" ? r.at.slice(0, 10) : TODAY);
      Promise.resolve(put("applicants", ref, n)).then(function (ok) { if (ok !== false && !(ok && ok.ok === false)) redraw(); }, function () {});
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

  /* Go signals where HR is the one to move; a signed one is counted below. */
  function goWaiting() { return goList().filter(function (r) { return r.k === "make" || r.k === "start"; }); }
  function goTable() {
    var rows = goList();
    return rows.length ? '<div class="tw"><table><thead><tr><th>Name</th><th>Position</th><th>Go signal</th><th>Next</th></tr></thead><tbody>' + rows.map(function (r) {
      return '<tr><td class="nm">' + esc(r.name) + "</td><td>" + esc(r.position || "—") + "</td><td>" + esc(r.go) + '</td><td><button type="button" class="btn sm' + (r.k === "sign" ? "" : " pri") + '" data-hh="board" data-ref="' + esc(r.id) + '">' + esc(r.t) + "</button></td></tr>";
    }).join("") + "</tbody></table></div>" : "";
  }
  function waiting() { return st.links.filter(function (l) { return l.status === "Done" && !l.filedAt && (l.kind === "onboard" || l.toMark || l.orphan); }); }

  function viewHtml() {
    var w = waiting(), live = st.links.filter(function (l) { return l.url; }), old = st.links.filter(function (l) { return !l.url && w.indexOf(l) < 0; }).slice(0, 60);
    var sec = function (t, h) { return '<div class="sect-h"><h2>' + t + '</h2><span class="rule"></span></div>' + h; };
    var card = function (h, none) { return '<div class="card">' + (h || '<div class="empty">' + none + "</div>") + "</div>"; };
    return errorNote() + '<div class="row" style="margin-bottom:14px"><button type="button" class="btn pri" data-hh="new-apply">New applicant: send the bio-data</button><button type="button" class="btn" data-hh="committee">Open the hiring page</button><button type="button" class="btn" data-hh="screens">Screens</button><button type="button" class="btn" data-hh="reload">Refresh</button></div>'
      + '<div class="note">Send a form as a link, or show its QR and scan it with the office iPad. Everything else for an applicant starts from the <b>Next</b> button on their row under Recruitment, Initial interviews. Onboarding starts from the employee’s 201, Onboarding tab.</div>'
      + sec("Go signal: start the onboarding", card(goTable(), "Nobody has a go signal waiting."))
      + sec("For final interview", card(finals(), "Nobody is waiting for a final interview.")) + sec("Needs you", card(table(w, true), st.loaded ? "Nothing to check." : "Loading…")) + sec("Sent, not finished", card(table(live, true), "No open links.")) + sec("Finished and closed", card(table(old, true), "None yet."));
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
  /* ---- one step at a time ---- */

  var CLOSED = /^(hired|rejected|archived)$/i;
  function examsFor() { return Object.values(S.exams).filter(function (x) { return x.kind === "exam" && !x.programme && x.audience !== "staff" && ((x.items || []).length || (x.written || []).length); }); }
  function examFor(a) {
    var role = S.roles[a.roleId] || {}, list = examsFor();
    var form = typeof window !== "undefined" && typeof window.assignedForm === "function" ? window.assignedForm(a) : null;
    return [(role.examIds || [])[0], form && form.id].filter(function (id) { return id && list.some(function (x) { return x.id === id; }); })[0] || "";
  }
  /* Where the applicant is: what came in, what is out, who spoke to them. */
  function progressOf(a, links) {
    var has = function (f) { return links.filter(f); };
    var part = function (is) { return { done: has(function (l) { return is(l) && l.status === "Done"; })[0] || null, open: has(function (l) { return is(l) && !!l.url; })[0] || null }; };
    var first = a.initialInterview || {};
    return {
      apply: part(function (l) { return l.kind === "apply"; }), exam: part(function (l) { return l.kind === "exam"; }), asked: part(typed), room: part(function (l) { return l.kind === "interview" && !typed(l); }),
      mark: has(function (l) { return l.toMark; })[0] || null,
      examined: (a.exams || []).some(function (x) { return x && x.score != null && x.score !== ""; }),
      talked: (a.interviews || []).length > 0 || (!!str(first.status).trim() && !/^(scheduled|no.?show|cancel|resched|pending)/i.test(str(first.status).trim())),
      first: (a.interviews || []).length ? "" : str(first.status).trim(),
      judged: !!a.hrVerdict, final: /^(for )?final interview$/i.test(str(a.stage)),
      finished: (a.interviews || []).some(function (x) { return x && /^final/i.test(str(x.type)); }),
    };
  }
  /* After the go signal, up to the signed papers in the 201. links holds the
     ones of the new 201 too. */
  var BOARD = [
    ["go", "Go signal", ""],
    ["make", "Make the 201", "Give the start date, rate and project. The system gives the employee number."],
    ["start", "Start the onboarding", "Make one link. The new hire gives their details and requirements, reads the company documents and signs once, on a phone or the office iPad."],
    ["sign", "Show the onboarding link", "The new hire has not finished yet. Show the QR again, or send the link."],
    ["check", "Check and file", "The new hire signed. Look at each picture, then file it to the 201."],
  ];
  function boardStep(a, links) {
    if (!a.hiredEmpId) return { k: "make" };
    var on = links.filter(function (l) { return l.kind === "onboard" && l.refId === a.hiredEmpId; });
    var find = function (f) { return on.filter(f)[0]; };
    var got = find(function (l) { return l.status === "Done" && !l.filedAt; }), out = find(function (l) { return !!l.url; });
    if (got) return { k: "check", id: got.id };
    if (out) return { k: "sign", id: out.id };
    return { k: find(function (l) { return !!l.filedAt; }) ? "done" : "start" };
  }
  /* Somebody said go and the onboarding is not finished. Sixty days after the
     201 was made it is left to People starting on the Dashboard. */
  function onBoard(a, links, now) {
    if (/^offer$/i.test(str(a.stage).trim())) return true;
    return /^hired$/i.test(str(a.stage).trim()) && !!a.hiredEmpId && (a.decision || {}).how === "hire" && (Date.parse(str(a.hiredOn)) || 0) > now - 60 * 86400000 && boardStep(a, links).k !== "done";
  }
  function goneApplicant(a) { return !!(a.removed || a.deleted || a.archived || a.removedOn || a.removedAt || a.archivedOn || a.archivedAt); }
  function goBy(a) { var d = a.decision || {}; return d.how === "hire" ? "Go by " + (d.by || "the hiring committee") + (d.on ? ", " + d.on : "") : "Stage set to Offer"; }
  function goList() {
    if (typeof S === "undefined" || !S.applicants) return [];
    return Object.values(S.applicants).filter(function (a) { return a && !goneApplicant(a) && onBoard(a, st.links, Date.now()); }).map(function (a) {
      var k = boardStep(a, st.links).k;
      return { id: a.id, name: str(a.name) || "(no name)", position: str(a.position), go: goBy(a), k: k, t: BOARD.filter(function (b) { return b[0] === k; })[0][1] };
    }).sort(function (x, y) { return x.name.localeCompare(y.name); });
  }

  /* The one thing HR does now. */
  function nextStep(a, links) {
    var p = progressOf(a, links), out = p.apply.open || p.exam.open || p.asked.open;
    if (/^offer$/i.test(str(a.stage).trim())) return { k: "go", t: "Start the onboarding", say: goBy(a) + ". Make the 201, then start the onboarding." };
    if (CLOSED.test(str(a.stage))) return { k: "none", t: "Open", say: "This applicant is " + str(a.stage).toLowerCase() + ". There is nothing to do." };
    if (p.mark) return { k: "mark", id: p.mark.id, t: "Mark the exam", say: "The applicant typed some exam answers. Give each one its points." };
    if (p.finished) return { k: "decide", t: "Decide", say: "The final interview is finished. Open the applicant to hire, or to change the stage." };
    if (p.judged && p.final) return { k: "final", t: "Final interview", say: "Everything is ready. Press this when the applicant is in front of the one who decides." };
    if (p.judged) return { k: "rec", t: "Recommend", say: "You already have a recommendation on file. Check it, then send the applicant to the final interview." };
    if (/^fail/i.test(p.first)) return { k: "decide", t: "Decide", say: "The initial interview is marked Failed. Open the applicant to change the stage, or change the status on the list if they get another try." };
    if (/^no.?show/i.test(p.first) && !p.room.open) return { k: "decide", t: "Reschedule or close", say: "The applicant did not come. Press Reschedule on their row, or open the applicant to change the stage." };
    if (p.talked) return { k: "rec", t: "Recommend", say: "The interview is done. Write your recommendation. What the interviewer said is filled in for you." };
    if (p.room.open) return { k: "enter", id: p.room.open.id, t: "Continue the interview", say: "You started an interview. Go back to it. What you typed is saved." };
    if (out) return { k: "wait", id: out.id, t: "Show the link", say: "The applicant is still answering: " + kindOf(out).toLowerCase() + ". Show the QR again, or interview now if they are here." };
    if (!p.apply.done && !p.exam.done && !p.asked.done) return { k: "send", t: "Send the link", say: "Send one link. The applicant does the bio-data with a photo, then the exam, then the interview questions." };
    return { k: "talk", t: "Interview now", say: "The answers are in. Interview the applicant. What they typed shows beside each question." };
  }

  /* On each row of Recruitment, Initial interviews. */
  function interviewCell(a) {
    var links = linksFor(a.id), n = nextStep(a, links);
    var l = links.filter(function (x) { return typed(x) && (x.url || x.status === "Done"); })[0];
    return (l && l.status === "Done" ? '<a class="btn sm" href="' + esc(recordUrl(l.id)) + '" target="_blank" rel="noopener">Typed answers</a> ' : l ? '<span class="pill mut">Questions sent</span> ' : "")
      + '<button type="button" class="btn sm pri" data-hh="talk" data-ref="' + esc(a.id) + '">' + (n.k === "none" ? "Interview" : "Next: " + esc(n.t)) + "</button> ";
  }
  function finals() {
    if (typeof S === "undefined" || !S.applicants) return "";
    var rows = Object.values(S.applicants).filter(function (a) { return /^(for )?final interview$/i.test(str(a.stage)); }).sort(function (x, y) { return str(x.name).localeCompare(str(y.name)); });
    return rows.length ? '<div class="tw"><table><thead><tr><th>Name</th><th>Position</th><th>HR says</th><th>AI says</th><th></th></tr></thead><tbody>' + rows.map(function (a) {
      return '<tr><td class="nm">' + esc(a.name) + "</td><td>" + esc(a.position || "—") + "</td><td>" + esc(a.hrVerdict || "No recommendation yet") + "</td><td>" + esc(a.aiVerdict || "Not read yet") + '</td><td style="white-space:nowrap"><button type="button" class="btn sm pri" data-hh="final" data-ref="' + esc(a.id) + '">Final interview</button> <button type="button" class="btn sm" data-hh="talk" data-ref="' + esc(a.id) + '">Steps</button></td></tr>';
    }).join("") + "</tbody></table></div>" : "";
  }

  /* From the go signal to the signed papers, one button at a time. */
  function boardModal(a) {
    var s = boardStep(a, st.links), e = S.employees[a.hiredEmpId], at = BOARD.map(function (b) { return b[0]; }).indexOf(s.k);
    if (at < 0) at = BOARD.length;
    if (a.hiredEmpId && !e) { toast("The 201 of this person is no longer on file.", "err"); return; }
    var d = a.decision || {};
    openModal({
      title: "Go signal: " + a.name + (a.position ? " — " + a.position : ""), wide: true,
      body: '<div class="stack"><div class="note"><b>' + esc(goBy(a)) + ".</b>" + (d.how === "hire" && d.why ? " " + esc(d.why) : "") + "</div><div>" + BOARD.map(function (b, i) {
        var done = i < at, here = i === at;
        return '<div style="display:flex;gap:12px;padding:12px 0;border-top:1px solid var(--line2,#ddd)"><span class="pill ' + (done ? "ok" : here ? "acc" : "mut") + '" style="align-self:flex-start;min-width:30px;text-align:center">' + (done ? "✓" : i + 1) + '</span><div style="flex:1;min-width:0"><b>' + b[1] + "</b>"
          + (b[0] === "make" && e ? '<div class="hint">' + esc([e.empNo, e.dateHired && "starts " + e.dateHired].filter(Boolean).join(" · ")) + "</div>" : "")
          + (here ? '<div class="hint">' + b[2] + '</div><div class="row" style="margin-top:8px"><button type="button" class="btn pri" id="hh-board">' + b[1] + "</button></div>" : "") + "</div></div>";
      }).join("") + "</div>" + (at === BOARD.length ? '<div class="note">Finished. The signed onboarding is in the 201.</div>' : "") + "</div>",
      foot: (e ? '<button type="button" class="btn" id="hh-emp">Open the 201</button>' : '<button type="button" class="btn" id="hh-app">Open the applicant</button>') + '<button type="button" class="btn" id="hh-cancel">Close</button>',
    });
    el("hh-cancel").onclick = function () { closeModal(); redraw(); };
    if (e) el("hh-emp").onclick = function () { closeModal(); window.go("employees", e.id, "onboard"); }; else el("hh-app").onclick = function () { window.appEditor(a.id); };
    if (el("hh-board")) el("hh-board").onclick = function () {
      var l = st.links.filter(function (x) { return x.id === s.id; })[0];
      if (s.k === "make") { st.hiring = a.id; window.hireApplicant(a.id); }
      else if (s.k === "start") onboardModal(e);
      else if (s.k === "sign") showLink(l, function () { boardModal(S.applicants[a.id]); });
      else if (s.k === "check") checkModal(l);
    };
  }

  function talkModal(a) {
    if (onBoard(a, st.links, Date.now())) { boardModal(a); return; }
    var links = linksFor(a.id), p = progressOf(a, links), n = nextStep(a, links), id = 'data-ref="' + esc(a.id) + '"';
    var btn = function (k, t, lid) { return '<button type="button" class="btn' + (n.k === k ? " pri" : "") + '" data-hh="' + { send: "packet", wait: "show", talk: "room", enter: "enter", rec: "rec", final: "final", mark: "mark", decide: "openapp" }[k] + '" ' + (lid ? 'data-id="' + esc(lid) + '"' : id) + ">" + t + "</button>"; };
    var step = function (i, done, here, title, body) {
      return '<div style="display:flex;gap:12px;padding:12px 0;border-top:1px solid var(--line2,#ddd)"><span class="pill ' + (done ? "ok" : here ? "acc" : "mut") + '" style="align-self:flex-start;min-width:30px;text-align:center">' + (done ? "✓" : i) + '</span><div style="flex:1;min-width:0"><b>' + title + "</b>" + body + "</div></div>";
    };
    var tick = function (k, label, part, on, more) {
      return '<div class="row" style="margin-top:6px;flex-wrap:wrap"><label style="display:flex;gap:8px;align-items:center;min-height:32px"><input type="checkbox" id="hh-p-' + k + '"' + (on ? " checked" : "") + ">" + label + "</label>" + (more || "") + (part ? ' <span class="lbl">' + part + "</span>" : "") + "</div>";
    };
    var is = function (x, also) { return x.done ? "Finished" : x.open ? "Sent, not finished" : also || ""; };
    var sent = p.apply.done && p.asked.done && (p.exam.done || p.examined);
    openModal({
      title: a.name + (a.position ? " — " + a.position : ""), wide: true,
      body: '<div class="stack"><div class="note"><b>Next: ' + esc(n.t) + ".</b> " + esc(n.say) + (n.k === "decide" ? '<div style="margin-top:8px">' + btn("decide", "Open the applicant") + "</div>" : "") + "</div><div>"
        + step(1, sent, n.k === "send" || n.k === "wait" || n.k === "mark", "Before the interview: one link", '<div class="hint">It opens the parts you tick, one after the other, on a phone or the office iPad.</div>'
          + tick("apply", "Bio-data and photo", is(p.apply), !p.apply.done) + tick("exam", "Exam", is(p.exam, p.examined ? "Score on file" : ""), !p.exam.done && !p.examined, '<select id="hh-exam" aria-label="Which exam" style="max-width:280px"><option value="">Which exam…</option>' + opts(examsFor(), examFor(a)) + "</select>")
          + tick("ask", "Interview questions", is(p.asked), !p.asked.done, guidePick(a))
          + '<div class="row" style="margin-top:10px;flex-wrap:wrap">' + btn("send", sent || p.apply.open || p.asked.open || p.exam.open ? "Make the link again" : "Send one link") + (n.k === "wait" ? btn("wait", "Show the link", n.id) : "") + (n.k === "mark" ? btn("mark", "Mark the exam", n.id) : "") + "</div>")
        + step(2, p.talked, n.k === "talk" || n.k === "enter", "Interview", '<div class="hint">Opens your own page with the person’s documents, scores and answers beside the questions. You can record there.</div><div class="row" style="margin-top:8px">' + (p.room.open ? btn("enter", "Continue the interview", p.room.open.id) : btn("talk", "Interview now")) + "</div>")
        + step(3, p.judged, n.k === "rec", "Your recommendation", (a.hrVerdict ? '<div class="hint">' + esc(a.hrVerdict) + "</div>" : "") + '<div class="row" style="margin-top:8px">' + btn("rec", a.hrVerdict ? "Check the recommendation" : "Write the recommendation") + "</div>")
        + step(4, p.finished, n.k === "final", "Final interview", '<div class="hint">' + (a.aiReview ? "The AI review is ready." : "The AI review is made when the answers come in, or when this page opens.") + '</div><div class="row" style="margin-top:8px">' + btn("final", "Final interview") + "</div>") + "</div>"
        + table(links, false) + "</div>",
      foot: '<button type="button" class="btn" id="hh-cancel">Close</button>',
    });
    el("hh-cancel").onclick = function () { closeModal(); redraw(); };
  }

  /* HR's own recommendation, started from the last interview. */
  function recModal(a) {
    var last = (a.interviews || []).slice(-1)[0] || {}, V = ["Recommend", "Recommend with reservations", "Do not recommend", "Keep on file"];
    var on = a.hrVerdict || last.verdict || "", rate = str(a.hrVerdict ? a.hrRating : last.overall) || "3";
    openModal({
      title: "Your recommendation — " + a.name,
      body: '<div class="stack">' + (a.hrVerdict || !last.verdict ? "" : '<div class="note">Filled in from the ' + esc(last.type || "interview") + " by " + esc(last.interviewer || "HR") + ". Change what you do not agree with.</div>")
        + '<div class="grid2"><div class="f"><label for="hh-v">Do you recommend this person?</label><select id="hh-v"><option value="">Choose…</option>' + V.map(function (x) { return "<option" + (x === on ? " selected" : "") + ">" + x + "</option>"; }).join("") + '</select></div><div class="f"><label for="hh-r">Your rating, 5 is strong</label><select id="hh-r">' + [5, 4, 3, 2, 1].map(function (x) { return "<option" + (str(x) === rate ? " selected" : "") + ">" + x + "</option>"; }).join("") + "</select></div></div>"
        + '<div class="f"><label for="hh-why">Why, in your own words</label><textarea id="hh-why" style="min-height:110px" placeholder="What is good, what you would watch, and anything to ask in the final interview.">' + esc(a.hrNotes || last.notes || "") + "</textarea></div>"
        + '<div class="f"><label for="hh-by">Your name</label>' + namePick("hh-by", a.hrBy || (S.settings && S.settings.hrHead) || "") + '</div><div class="hint">It shows beside the AI comment in the final interview. The AI is not told what you recommend.</div></div>',
      foot: '<button type="button" class="btn" id="hh-cancel">Back</button><button type="button" class="btn" id="hh-keep">Save only</button><button type="button" class="btn pri" id="hh-go">Save and send to final interview</button>',
    });
    var back = function () { talkModal(S.applicants[a.id]); };
    el("hh-cancel").onclick = back;
    var save = function (b, go) {
      var v = el("hh-v").value, why = el("hh-why").value.trim();
      if (!v) { toast("Choose if you recommend this person.", "err"); return; }
      if (!why) { toast("Write why, in one or two sentences.", "err"); return; }
      if (go && !/^Recommend/.test(v)) { toast("You chose “" + v + "”. Press Save only, or change your answer.", "err"); return; }
      var was = S.applicants[a.id];
      var n = Object.assign({}, was, { hrVerdict: v, hrRating: el("hh-r").value, hrNotes: why, hrBy: el("hh-by").value, hrOn: TODAY });
      if (go) n.stage = "Final Interview";
      b.disabled = true;
      Promise.resolve(put("applicants", n.id, n)).then(function (ok) {
        if (ok === false || (ok && ok.ok === false)) throw new Error("It did not save. Try again.");
        toast(go ? "Saved. " + n.name + " is now under Paperless Hiring, For final interview." : "Saved.", "ok");
        readAnswers(n.id);
        back();
      }).catch(function (err) { b.disabled = false; toast(err.message, "err"); });
    };
    el("hh-keep").onclick = function () { save(this, false); };
    el("hh-go").onclick = function () { save(this, true); };
  }

  function applicantPanel(a) {
    var saved = typeof S !== "undefined" && S.applicants[a.id];
    var h = '<div class="sect-h" style="margin:10px 0 0"><h2 style="font-size:12.5px">Paperless forms</h2><span class="rule"></span></div>';
    if (!saved) return h + '<div class="note">Save this applicant first. Then you can send the bio-data, the exam and the interview questions in one link.</div>';
    var n = nextStep(saved, linksFor(a.id)), id = 'data-ref="' + esc(a.id) + '"';
    return h + errorNote() + '<div class="row" style="align-items:center;gap:14px;flex-wrap:wrap">' + (/^\/\.netlify\/functions\/files\?/.test(str(a.photoLink)) ? '<img alt="Photo of the applicant" src="' + esc(a.photoLink) + '" style="width:84px;height:84px;object-fit:cover;border-radius:8px;border:1px solid var(--line2,#ccc)">' : "")
      + '<div style="flex:1;min-width:220px"><b>Next: ' + esc(n.t) + '.</b><div class="hint">' + esc(n.say) + '</div></div><button type="button" class="btn pri" data-hh="talk" ' + id + ">Open the hiring steps</button>" + '<button type="button" class="btn" data-hh="committee" ' + id + ">Open on the hiring page</button></div>"
      + '<div class="row" style="flex-wrap:wrap;gap:8px">' + guidePick(a) + '<button type="button" class="btn sm" data-hh="interview" ' + id + ">Send to an interviewer</button></div>"
      + '<div class="hint">Save your changes here before you open the steps. Finished forms are filed by themselves once this window is closed.</div>' + table(linksFor(a.id), false);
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
    var n = waiting().length + goWaiting().length;
    btn.className = "nav-i" + (S.ui.view === VIEW ? " on" : "");
    btn.innerHTML = '<svg><use href="#i-check"/></svg><span>Paperless Hiring</span>' + (n ? '<span class="cnt">' + n + "</span>" : "");
  }

  /* ---- windows ---- */

  function showLink(l, back, parts) {
    var here = l.url.replace("#t=", "#p=1&t=");
    var what = { apply: "fill in your bio-data and take your photo", exam: "take your exam", interview: typed(l) ? "read the interview questions and type your answers" : "do the interview of " + (l.name || "the applicant"), onboard: "finish your onboarding" }[l.kind];
    /* one link for several parts: the page leads from one to the next */
    if (parts && parts.length > 1) what = parts.map(function (x) { return { apply: "fill in your bio-data with a photo", exam: "take your exam", interview: "answer the interview questions" }[x.kind]; }).join(", then ");
    var msg = "CORCONDEV HR: please open this link to " + what + ": " + l.url;
    var rec = l.kind === "onboard" ? S.employees[l.refId] : S.applicants[l.refId];
    var to = l.kind === "interview" && !typed(l) ? {} : rec || {};
    var qr = "";
    try { qr = window.hrQr.svg(here, { px: 220, title: "QR code for the office iPad" }); } catch (e) { qr = ""; }
    openModal({
      title: (parts && parts.length > 1 ? "One link" : kindOf(l)) + (l.name ? " — " + l.name : ""),
      body: (parts && parts.length > 1 ? '<div class="note">This one link opens ' + parts.map(function (x) { return "<b>" + esc(kindOf(x)) + "</b>"; }).join(", then ") + ". After each part the page shows a Next button.</div>" : "") + '<div style="display:flex;gap:18px;flex-wrap:wrap;align-items:center">' + (qr ? '<div style="background:#fff;padding:6px;border:1px solid var(--line2,#ccc);border-radius:6px;line-height:0">' + qr + "</div>" : "")
        + '<div style="flex:1;min-width:220px"><b>At the office</b><div class="hint" style="margin:4px 0 8px">Scan this with the iPad camera, or open it on this device.</div><a class="btn" href="' + esc(here) + '" target="_blank" rel="noopener">Open here</a>' + (window.hrScreen && !(l.kind === "interview" && !typed(l)) ? window.hrScreen.slot({ link: l.id, person: l.name }) : "") + "</div></div>"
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
  /* The hiring committee's page on the second site, for whoever is signed in here. */
  function committee(ref, t) {
    var w = window.open("", "_blank");
    t.disabled = true;
    post("/.netlify/functions/committee", { action: "door" }).then(function (out) {
      t.disabled = false;
      var url = out.url + (ref ? "&a=" + encodeURIComponent(ref) : "");
      if (!w) { window.location.href = url; return; }
      w.opener = null;
      w.location.replace(url);
    }).catch(function (err) { if (w) w.close(); t.disabled = false; toast(err.message, "err"); });
  }
  function keep(l) { st.links = [l].concat(st.links.filter(function (x) { return x.id !== l.id; })); }
  function interviewNow(ref, guideId, t, back, type) {
    enterRoom(function () {
      return call({ action: "create", kind: "interview", refId: ref, guideId: guideId, type: type || "Initial Interview", room: true }).then(function (out) { keep(out.link); return out.link.id; });
    }, t).then(back);
  }
  /* HR's own final script once there is one; the six general questions until then. */
  function finalGuide(a) {
    var list = Object.values(S.exams).filter(function (x) { return x.kind === "guide" && /\bfinal\b/i.test(str(x.title)) && (x.items || []).length; });
    var own = (S.roles[a.roleId] || {}).finalGuideId;
    var job = str(a.position).toLowerCase();
    return (list.filter(function (x) { return x.id === own; })[0] || list.filter(function (x) { return job && str(x.title).toLowerCase().indexOf(job) >= 0; })[0] || list.filter(function (x) { return /management|general|all positions/i.test(str(x.title)); })[0] || { id: "final" }).id;
  }
  function sendPacket(ref, back, t) {
    var on = function (k) { return el("hh-p-" + k).checked; };
    if (!on("apply") && !on("exam") && !on("ask")) { toast("Tick at least one part.", "err"); return; }
    if (on("exam") && !el("hh-exam").value) { toast("Pick which exam, or untick Exam.", "err"); el("hh-exam").focus(); return; }
    if (on("ask") && !el("hh-guide").value) { toast("Pick which job's questions to ask, or untick them.", "err"); el("hh-guide").focus(); return; }
    t.disabled = true;
    call({ action: "packet", refId: ref, apply: on("apply"), examId: on("exam") ? el("hh-exam").value : "", guideId: on("ask") ? el("hh-guide").value : "" }).then(function (out) {
      out.links.slice().reverse().forEach(keep);
      showLink(out.links[0], back, out.links);
    }, function (err) { t.disabled = false; toast(err.message, "err"); });
  }

  function onClick(t) {
    var a = t.dataset.hh, ref = t.dataset.ref, l = st.links.filter(function (x) { return x.id === t.dataset.id; })[0];
    /* back to the window the press came from */
    var back = ref ? (el("a-name") ? function () { window.appEditor(ref); } : function () { talkModal(S.applicants[ref]); }) : null;
    if (a === "committee") committee(ref, t);
    else if (a === "new-apply") make({ kind: "apply" });
    else if (a === "reload") refresh().then(redraw);
    else if (a === "packet") sendPacket(ref, back, t);
    else if (a === "final") interviewNow(ref, finalGuide(S.applicants[ref]), t, modalOpen() ? back : redraw, "Final");
    else if (a === "rec") recModal(S.applicants[ref]);
    else if (a === "openapp") window.appEditor(ref);
    else if ((a === "interview" || a === "room") && !el("hh-guide").value) toast("Pick which job's questions to ask first.", "err");
    else if (a === "room") interviewNow(ref, el("hh-guide").value, t, back);
    else if (a === "board") boardModal(S.applicants[ref]);
    else if (a === "talk") talkModal(S.applicants[ref]);
    else if (a === "enter") enterRoom(function () { return Promise.resolve(l.id); }, t);
    else if (a === "interview") interviewModal(ref, el("hh-guide").value);
    else if (a === "onboard") onboardModal(S.employees[ref]);
    else if (a === "questions") questionsModal(t.dataset.id);
    else if (a === "resfile") resourceFile(t.dataset.id);
    else if (a === "screens") window.hrScreen.manage();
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
    /* the 201 was just made from the go signal: back to the next step */
    var open = host.go;
    if (typeof open === "function") host.go = function (view, id) {
      var out = open.apply(this, arguments), a = st.hiring && typeof S !== "undefined" && S.applicants[st.hiring];
      if (a && view === "employees" && id && a.hiredEmpId === id && !modalOpen()) { st.hiring = ""; boardModal(a); }
      return out;
    };
    var draw = host.render;
    if (typeof draw === "function") host.render = function () {
      if (typeof S !== "undefined" && S.ready && S.ui.view === VIEW) {
        host.renderNav();
        if (typeof host.setCrumb === "function") host.setCrumb("Paperless Hiring", "Bio-data, exam, interview and onboarding");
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
    VIEW: VIEW, applicantPanel: applicantPanel, attach: attach, boardStep: boardStep, goList: goList, onBoard: onBoard, blankApplicant: blankApplicant, employeePanel: employeePanel, examButton: examButton, examProblem: examProblem, guideFor: guideFor,
    store: store, fileApplication: fileApplication, fileExam: fileExam, fileInterview: fileInterview, fileReview: fileReview, nextStep: nextStep, progressOf: progressOf, reviewText: reviewText, fileWritten: fileWritten, interviewCell: interviewCell, onboardDiff: onboardDiff, onboardLinks: onboardLinks, resourceButton: resourceButton, sameAs: sameAs, state: st,
  };
  return api;
});
