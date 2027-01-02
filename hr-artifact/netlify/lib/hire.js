"use strict";

/**
 * Paperless hiring links (2026-12-30).
 *
 * Jeffrey, 30 Dec 2026: "specially in the exam , interview , on boarding and
 * sign-in part. i want to be paperless".
 *
 * One link, four kinds:
 *   apply      the applicant fills in and signs the bio-data, with a photo of them
 *   exam       a timed test, marked here: the answer key never leaves the server
 *   interview  the interviewer rates each answer and signs: HR in the interview
 *              view (signed in), or a department head on a link. With
 *              by: "applicant" it is the other side: the applicant reads the
 *              same questions and types the answers before they meet
 *   onboard    a new hire gives their details, uploads requirements, reads the
 *              company documents, confirms the PPE received, and signs once
 *
 * The application form does not ask for age or birth date: RA 10911 (2016)
 * does not let an employer require it while a person is applying. The
 * onboarding form asks, after hiring.
 *
 * Same token rules as notice-sign.js: the token is in the #fragment, the row
 * keeps its SHA-256 and a sealed copy so HR can show the QR again.
 *
 * What applicants open is on their own site (applicant-site/), which holds no
 * company data and only passes these links on. Jeffrey, 30 Dec 2026: "maybe
 * have another site for the exams as the view of our interviewees ?"
 * 2 Jan 2027: "make the initial interview process go to the second hr page",
 * "So that they read and type there etc same as the final interview"; "the link
 * before interview i want applicant to answer the bio-data , take a picture
 * etc", "And exam", "So that when i open for final interview i can see all
 * assessments": one link goes from the bio-data to the exam to the questions. The
 * interview view opens there too, on a pass HR's portal gives for one link.
 */

const crypto = require("crypto");
const notice = require("./notice-sign");
const { formatManilaDate } = require("./manila");
const { sessionSecret, signSession, verifySession } = require("./session");

const KINDS = Object.freeze({
  apply: { title: "Bio-data", days: 14 },
  exam: { title: "Exam", days: 7 },
  interview: { title: "Interview", days: 14 },
  onboard: { title: "Onboarding", days: 30 },
});
/* The second HR site, where every one of these links opens. */
const APPLICANT_SITE = "https://corcondev-applicants.netlify.app";
const TYPES = ["Initial Interview", "Role Interview", "HR Screening", "Technical", "Departmental", "Final"];
/* For a final interview when HR has no script of its own for one: the questions
   of "Final Interview — Management" in index.html. */
const FINAL_GUIDE = Object.freeze({
  id: "final", kind: "guide", title: "Final interview",
  items: [
    { q: "Why this company rather than the other offers you are considering?", c: "Motivation" },
    { q: "Where do you want to be in three years, and what would you need from us to get there?", c: "Ambition" },
    { q: "What would your last supervisor say is your biggest weakness?", c: "Self-awareness" },
    { q: "How do you handle being told to redo work you believe was already correct?", c: "Temperament" },
    { q: "What would make you leave a company within the first year?", c: "Retention" },
    { q: "Any questions for us?", c: "Close" },
  ],
});
const APPLY_UPLOADS = [{ k: "photo", n: "Your photo" }, { k: "resume", n: "Resume, if you have one" }, { k: "certs", n: "Certificates, license or diploma" }];
const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;
const SLIDES_RE = /^https:\/\/corcondev-hr\.netlify\.app\/present#t=[A-Za-z0-9_-]{16,128}$/;
const ID_RE = /^h_[a-f0-9]{24}$/;
const PNG_RE = /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/;
const MIN_SIG = 600;
const MAX_SIG = 300000;
const MAX_FILE = 4 * 1024 * 1024;
const MAX_AUDIO = 4 * 1024 * 1024;
const MAX_PARTS = 90; /* two minutes each: three hours */
const MAX_PER_KEY = 6;
const MAX_FILES = 40;
const GRACE_MS = 60000;
const VERDICTS = ["Recommend", "Recommend with reservations", "Do not recommend", "Keep on file"];

/* The wording people agree to. A new wording gets a new version; the row
   keeps the text that was shown. */
const PRIVACY = Object.freeze({
  apply: {
    version: "2027-01-02",
    text: "Corro Construction Development and Trade Corporation collects the details, photo and files on this form to consider you for a job, to contact you, and to check the references you give. Only HR and the management who decide on hiring can see them. An AI tool may help them sum up what you wrote, without your name or photo; people decide, not the tool. They are kept only as long as hiring and the law need them. You may ask HR to see, correct or delete your data (Republic Act 10173, Data Privacy Act of 2012).",
  },
  exam: {
    version: "2027-01-02",
    text: "Corro Construction Development and Trade Corporation keeps your answers, your score and the time you took, to consider you for a job. Only HR and the management who decide on hiring can see them. An AI tool may help them sum up your results, without your name; people decide, not the tool. You may ask HR to see or correct your data (Republic Act 10173, Data Privacy Act of 2012).",
  },
  written: {
    version: "2027-01-02b",
    text: "Corro Construction Development and Trade Corporation keeps the answers you type here to prepare for your interview and consider you for a job. Only HR, your interviewer and the management who decide on hiring can see them. An AI tool may help them sum up your answers, without your name; people decide, not the tool. You may ask HR to see or correct your data (Republic Act 10173, Data Privacy Act of 2012).",
  },
  onboard: {
    version: "2026-12-30",
    text: "Corro Construction Development and Trade Corporation collects the details and files here to keep your 201 file, pay you, report your SSS, PhilHealth, Pag-IBIG and BIR contributions, and reach your family in an emergency. Only HR and management can see them, and they are given to government agencies only as the law requires. You may ask HR to see or correct your data (Republic Act 10173, Data Privacy Act of 2012).",
  },
});

const APPLY_FIELDS = ["lastName", "firstName", "middleName", "mobile", "email", "address", "position", "expected", "available", "sites", "education", "skills", "languages"];
const APPLY_LISTS = {
  work: { max: 6, f: ["company", "position", "from", "to", "reason"] },
  refs: { max: 3, f: ["name", "relation", "mobile"] },
};
const APPLY_NEED = [["lastName", "last name"], ["firstName", "first name"], ["mobile", "mobile number"], ["address", "address"], ["position", "position you are applying for"]];
const ONBOARD_FIELDS = ["birthdate", "sex", "civil", "mobile", "email", "address", "landmark", "emergName", "emergRel", "emergNo", "sssNo", "philhealthNo", "pagibigNo", "tinNo"];
const ONBOARD_NEED = [["birthdate", "birth date"], ["mobile", "mobile number"], ["address", "address"], ["emergName", "emergency contact"], ["emergNo", "emergency contact number"]];

/* What a new hire can photograph. The keys are the 201 checklist rows. */
const UPLOADS = Object.freeze({
  resume: "Resume or biodata", photo: "2x2 photo", govid: "Valid ID", psa: "Birth certificate", brgy: "Barangay or police clearance",
  nbi: "NBI clearance", med: "Medical certificate", drug: "Drug test", sss: "SSS number (E-1 or ID)", phic: "PhilHealth (MDR or ID)",
  hdmf: "Pag-IBIG number (MDF or ID)", tin: "TIN (1902, 2316 or ID)", tor: "TOR or diploma", certs: "Certificates",
  license: "Driver's license", coeemp: "COE from last employer", sketch: "Sketch of where you live",
});

function str(v) { return v == null ? "" : String(v); }
function line(v, max) { return str(v).replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max || 200); }
function block(v, max) { return str(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/\r\n/g, "\n").trim().slice(0, max || 4000); }
function sha256(t) { return crypto.createHash("sha256").update(t).digest("hex"); }
function tokenHash(token) {
  const t = str(token).trim();
  return TOKEN_RE.test(t) ? sha256("hr-hire:" + t) : "";
}
function fail(status, code, error) { return { status: status, error: { code: code, error: error } }; }
function safePath(p) {
  const v = str(p).trim();
  return v && v.length <= 512 && v.charAt(0) !== "/" && v.indexOf("..") < 0 && /^[A-Za-z0-9._/-]+$/.test(v) ? v : "";
}

/* ---- making a link ---- */

function shuffled(n) {
  const a = Array.from({ length: n }, function (_, i) { return i; });
  for (let i = n - 1; i > 0; i -= 1) { const j = crypto.randomInt(i + 1); const t = a[i]; a[i] = a[j]; a[j] = t; }
  return a;
}

function examPayload(x) {
  const items = (Array.isArray(x.items) ? x.items : []).filter(function (it) { return it && it.q && Array.isArray(it.opts) && it.opts.length > 1; });
  if (items.length !== (Array.isArray(x.items) ? x.items.length : 0)) return { error: "One of the questions on this exam has no choices. Fix it under Exams, Questions." };
  const written = (Array.isArray(x.written) ? x.written : []).filter(function (w) { return w && w.q; });
  if (!items.length && !written.length) return { error: "This exam has no questions in the portal yet. Add them under Recruitment, Exams, Questions." };
  const bad = items.some(function (it) { return !Number.isInteger(it.a) || it.a < 0 || it.a >= it.opts.length; });
  if (bad) return { error: "One of the questions on this exam has no correct answer marked. Fix it under Exams, Questions." };
  const points = written.reduce(function (s, w) { return s + writtenPoints(w); }, 0);
  const max = items.length + points;
  return {
    payload: {
      examId: str(x.id), examTitle: line(x.title), form: line(x.form, 10), minutes: Math.min(240, Math.max(1, Number(x.timeMin) || 45)),
      passing: x.passing != null && x.passing !== "" ? Number(x.passing) : Math.ceil(max * 0.6), max: max,
      items: items.map(function (it) { return { q: str(it.q), opts: it.opts.map(str), a: it.a, c: str(it.c) || "General", img: safePath(it.img) }; }),
      written: written.map(function (w) { return { q: str(w.q), model: str(w.model), pts: writtenPoints(w), img: safePath(w.img) }; }),
      notice: PRIVACY.exam,
      order: x.shuffle !== false ? shuffled(items.length) : items.map(function (_, i) { return i; }),
    },
  };
}
function writtenPoints(w) { return Math.min(100, Math.max(1, Number(w && w.pts) || 2)); }

/* The kind of statement a new hire signs under each company document, and
   the 201 checklist row that document completes. */
function rowForDoc(title) {
  const t = str(title);
  if (/benefit|contribution|deduction/i.test(t)) return "benefack";
  if (/safety orientation|safety protocol|ppe use/i.test(t)) return "safety";
  if (/handbook|code of (conduct|discipline)/i.test(t)) return "handbook";
  return "";
}

/* `src` is what the function read from the store: { applicant, employee, exam, guide, resources } */
function payloadFor(kind, input, src) {
  if (kind === "apply") {
    const a = src.applicant || {};
    const pos = line(input.position || a.position, 120);
    return { payload: { position: pos, prefill: { position: pos, mobile: line(a.mobile, 40), email: line(a.email, 160) }, notice: PRIVACY.apply } };
  }
  if (kind === "exam") {
    if (!src.applicant) return { error: "Save the applicant first, then send the exam." };
    if (!src.exam || src.exam.kind !== "exam") return { error: "Choose which exam to send." };
    return examPayload(src.exam);
  }
  if (kind === "interview") {
    if (!src.applicant) return { error: "Save the applicant first, then send the interview." };
    const items = ((src.guide && src.guide.items) || []).filter(function (it) { return it && it.q; });
    if (!items.length) return { error: "Choose an interview script that has questions." };
    const script = items.slice(0, 60).map(function (it) { return { q: str(it.q), c: str(it.c) || "General" }; });
    if (input.by === "applicant") return { payload: { by: "applicant", guideId: str(src.guide.id), guideTitle: line(src.guide.title), position: line(src.applicant.position, 120), items: script, notice: PRIVACY.written } };
    return {
      payload: {
        guideId: str(src.guide.id), guideTitle: line(src.guide.title), roleId: str(src.applicant.roleId), position: line(src.applicant.position, 120),
        type: TYPES.indexOf(str(input.type)) >= 0 ? str(input.type) : TYPES[0], interviewer: line(input.interviewer, 120),
        items: script, room: input.room === true,
      },
    };
  }
  if (!src.employee) return { error: "Create the 201 record first, then start the onboarding." };
  const docs = (src.resources || []).filter(Boolean);
  const blank = docs.find(function (r) { return !(r.file && safePath(r.file.path) && r.file.sha256); });
  if (blank) return { error: "\"" + line(blank.title) + "\" has no file yet. Upload it in the onboarding library first." };
  const uploads = (Array.isArray(input.uploads) ? input.uploads : []).map(str)
    .filter(function (k, i, all) { return Object.prototype.hasOwnProperty.call(UPLOADS, k) && all.indexOf(k) === i; });
  const show = str(input.presentation).trim();
  if (show && !SLIDES_RE.test(show)) return { error: "The presentation link should look like https://corcondev-hr.netlify.app/present#t=… Copy it again, or leave it blank." };
  const e = src.employee;
  const prefill = {};
  ONBOARD_FIELDS.forEach(function (f) { if (e[f]) prefill[f] = line(e[f], 300); });
  return {
    payload: {
      empNo: line(e.empNo, 20), position: line(e.position, 120), prefill: prefill, notice: PRIVACY.onboard, presentation: show,
      docs: docs.map(function (r) {
        return { id: str(r.id), title: line(r.title), version: line(r.version, 20), row: rowForDoc(r.title), path: safePath(r.file.path), sha256: str(r.file.sha256), mime: line(r.file.mime, 60) };
      }),
      ppe: (Array.isArray(input.ppe) ? input.ppe : []).map(function (p) { return line(p, 160); }).filter(Boolean).slice(0, 30),
      uploads: uploads.map(function (k) { return { k: k, n: UPLOADS[k] }; }),
    },
  };
}

function createRow(input, src, session, now, secret) {
  const kind = str(input.kind);
  if (!Object.prototype.hasOwnProperty.call(KINDS, kind)) return fail(400, "bad_request", "Unknown kind of link.");
  const key = notice.cipherSecret(secret);
  if (!key) return fail(500, "not_configured", "Hiring links are not configured on this server.");
  const made = payloadFor(kind, input, src);
  if (made.error) return fail(409, "not_ready", made.error);
  const at = now || new Date();
  const token = crypto.randomBytes(24).toString("base64url");
  const person = src.employee || src.applicant || {};
  const row = {
    id: "h_" + crypto.randomBytes(12).toString("hex"),
    token_hash: tokenHash(token),
    token_cipher: notice.sealToken(token, key),
    kind: kind,
    ref_id: str(person.id),
    person_name: line(person.name, 160),
    title: made.payload.examTitle || made.payload.guideTitle || KINDS[kind].title,
    payload: made.payload,
    progress: {},
    result: {},
    status: "Open",
    rev: 1,
    created_at: at.toISOString(),
    created_by: line(session && (session.email || session.sub), 160),
    expires_at: new Date(at.getTime() + KINDS[kind].days * 86400000).toISOString(),
  };
  return { status: 200, row: row };
}

/* The applicant types the answers, no rating and no interviewer. */
function isWritten(row) { return !!row && row.kind === "interview" && (row.payload || {}).by === "applicant"; }

function linkOf(row, origin, secret) {
  let token = "";
  try { token = notice.openToken(row.token_cipher, notice.cipherSecret(secret)); } catch (e) { return ""; }
  return (str(origin).replace(/\/+$/, "") || "https://corcondev-hr.netlify.app") + "/hire#t=" + token;
}

/* ---- the person's side ---- */

/* An error when the link cannot be used any more. */
function closed(row, now) {
  if (!row) return fail(404, "not_found", "This link is not valid. Ask HR to send it again.");
  if (row.status === "Stopped") return fail(410, "stopped", "HR stopped this link. Ask HR for a new one.");
  if (row.status === "Done") return fail(409, "done", "This is already finished. HR has it.");
  if (row.status === "Open" && Date.parse(row.expires_at) < now.getTime()) return fail(410, "expired", "This link has expired. Ask HR to send it again.");
  return null;
}

function late(row, now, grace) {
  const end = Date.parse(str(row.deadline_at));
  return Number.isFinite(end) && now.getTime() > end + (grace || 0);
}

/* What the page may see. Never the answer key, the model answers, or
   anything about a finished link beyond the fact that it is finished. */
function viewOf(row, now, steps) {
  if (row && row.status === "Done") return { status: 200, body: Object.assign({ kind: row.kind, status: "Done", doneAt: str(row.done_at) }, steps && steps.length ? { steps: steps } : {}) };
  const no = closed(row, now);
  if (no) return no;
  const p = row.payload || {};
  const g = row.progress || {};
  const body = { kind: row.kind, status: row.status, title: str(row.title), name: str(row.person_name), draft: g.draft || {}, files: publicFiles(g.uploads), steps: steps || [] };
  if (row.kind === "apply") Object.assign(body, { prefill: p.prefill || {}, notice: p.notice, uploads: APPLY_UPLOADS });
  if (row.kind === "onboard") Object.assign(body, { empNo: p.empNo, position: p.position, prefill: p.prefill || {}, notice: p.notice, presentation: str(p.presentation), ppe: p.ppe || [], uploads: p.uploads || [], docs: (p.docs || []).map(function (d) { return { id: d.id, title: d.title, version: d.version, path: d.path, mime: d.mime }; }) });
  if (isWritten(row)) Object.assign(body, { written: true, position: p.position, notice: p.notice, items: p.items.map(function (it) { return { q: it.q }; }) });
  else if (row.kind === "interview") Object.assign(body, { position: p.position, type: p.type, interviewer: p.interviewer, items: p.items, verdicts: VERDICTS, types: TYPES });
  if (row.kind === "exam") {
    Object.assign(body, { minutes: p.minutes, notice: p.notice || PRIVACY.exam, count: (p.items || []).length, writtenCount: (p.written || []).length });
    if (row.status === "Started") {
      body.secondsLeft = Math.max(0, Math.round((Date.parse(row.deadline_at) - now.getTime()) / 1000));
      body.items = (p.order || []).map(function (i) { const it = p.items[i]; return { i: i, q: it.q, opts: it.opts, c: it.c, img: it.img }; });
      body.written = (p.written || []).map(function (w, i) { return { i: i, q: w.q, pts: w.pts, img: w.img }; });
    }
  }
  return { status: 200, body: body };
}

/* What an applicant sees of their own hiring: which steps are done, which are
   waiting for them, and the way in. Never a score, a remark or a name. */
function stepsOf(rows, row, now, linkFor) {
  const open = function (r) { return r.status === "Started" || (r.status === "Open" && Date.parse(r.expires_at) > now.getTime()); };
  const of = function (kind) { return rows.filter(function (r) { return r.kind === kind && (r.id === row.id || r.status === "Done" || open(r)); }).sort(function (a, b) { return str(a.created_at) < str(b.created_at) ? -1 : 1; }); };
  const step = function (r) {
    const here = r.id === row.id;
    return { kind: r.kind, title: r.kind === "exam" ? line(r.title) : isWritten(r) ? "Interview questions" : KINDS[r.kind].title, status: r.status === "Done" ? "Done" : "Open", here: here, url: !here && open(r) ? linkFor(r) : "" };
  };
  const later = function (kind) { return [{ kind: kind, title: KINDS[kind].title, status: "Later", here: false, url: "" }]; };
  const apply = of("apply"), exams = of("exam"), asked = of("interview").filter(isWritten), talks = of("interview").filter(function (r) { return !isWritten(r); }), start = of("onboard");
  if (row.kind === "onboard" || (row.kind === "interview" && !isWritten(row))) return [];
  const talk = Object.assign(later("interview")[0], talks.some(function (r) { return r.status === "Done"; }) ? { status: "Done" } : {});
  return (apply.length ? [step(apply.filter(function (r) { return r.id === row.id; })[0] || apply[apply.length - 1])] : [])
    .concat(exams.length ? exams.map(step) : later("exam")).concat(asked.map(step)).concat([talk]).concat(start.slice(-1).map(step));
}

function cats(c) { return Object.keys(c || {}).map(function (k) { return line(k, 60) + " " + c[k].right + "/" + c[k].total; }); }
function talkOf(x, on) {
  return { type: line(x.type, 60) || "Interview", on: str(on), by: line(x.interviewer, 120), overall: line(x.overall, 4), verdict: line(x.verdict, 80), notes: block(x.notes, 4000),
    answers: (x.answers || []).filter(function (q) { return q && (q.a || q.r); }).map(function (q) { return { q: str(q.q), a: block(q.a, 4000), r: line(q.r, 4) }; }) };
}

/* The applicant's sheet and every assessment so far, for HR signed in. */
function sheetOf(applicant, rows) {
  const a = applicant || {};
  const done = rows.filter(function (r) { return r.status === "Done"; }).sort(function (x, y) { return str(x.done_at) < str(y.done_at) ? 1 : -1; });
  const app = done.filter(function (r) { return r.kind === "apply"; })[0];
  const f = (app && app.result.form) || {};
  const seen = { old: [] };
  const exams = done.filter(function (r) { return r.kind === "exam"; }).map(function (r) {
    seen[r.id] = true;
    /* Records saved by Recruitment before 2027-01-02 lost their link id. */
    const same = (a.exams || []).filter(function (x) { return x && !x.linkId && seen.old.indexOf(x) < 0 && str(x.examId) === str(r.payload.examId) && str(x.takenOn || x.on).slice(0, 10) === str(r.result.on).slice(0, 10); })[0];
    if (same) seen.old.push(same);
    return { title: str(r.title), score: r.result.score == null ? null : r.result.score, max: r.result.max, passing: r.result.passing, on: str(r.result.on), byCat: cats(r.result.byCat), id: r.id };
  }).concat((a.exams || []).filter(function (x) { return x && !seen[x.linkId] && seen.old.indexOf(x) < 0; }).map(function (x) {
    return { title: str(x.title || "Exam"), score: x.score == null || x.score === "" ? null : Number(x.score), max: Number(x.max || x.maxScore) || null, passing: x.passing == null || x.passing === "" ? null : Number(x.passing), on: str(x.on || x.takenOn || x.date), byCat: cats(x.byCat), id: "" };
  }));
  const sent = (app && app.result.uploads) || {};
  const last = function (k, kept) {
    const list = sent[k] || [];
    return list.length ? "/.netlify/functions/files?path=" + encodeURIComponent(list[list.length - 1].path) : /^(https:\/\/|\/\.netlify\/functions\/files\?)/.test(str(kept)) ? str(kept) : "";
  };
  /* every earlier interview, the ones not filed yet too */
  const talks = {};
  const interviews = (a.interviews || []).filter(Boolean).map(function (x) { if (x.linkId) talks[x.linkId] = true; return talkOf(x, x.date); })
    .concat(done.filter(function (r) { return r.kind === "interview" && !isWritten(r) && !talks[r.id]; }).map(function (r) { return talkOf(r.result, r.result.on); }));
  const first = a.initialInterview && typeof a.initialInterview === "object" ? a.initialInterview : {};
  return {
    photo: last("photo", a.photoLink), languages: line(f.languages, 160), certs: (sent.certs || []).length, interviews: interviews,
    initial: first.status && !/^scheduled$/i.test(first.status) || first.notes ? { status: line(first.status, 40), on: str(first.at).slice(0, 10), by: line(first.interviewer, 120), notes: block(first.notes, 2000) } : null,
    hr: a.hrVerdict || a.hrNotes ? { verdict: line(a.hrVerdict, 80), rating: a.hrVerdict ? line(a.hrRating, 4) : "", notes: block(a.hrNotes, 4000), by: line(a.hrBy, 120) } : null,
    committee: (a.committee || []).filter(Boolean).map(function (x) { return { by: line(x.by, 120), say: line(x.say, 20), note: block(x.note, 1000) }; }),
    background: (a.background || []).filter(function (b) { return b && b.company; }).map(function (b) { return { company: line(b.company, 200), result: block(b.result, 1000), leaving: block(b.leaving, 1000) }; }), finalNote: block(a.rffiNote, 1000),
    docs: docsOf(a, done),
    position: line(a.position || f.position, 120), mobile: line(a.mobile || f.mobile, 60), email: line(a.email || f.email, 160), address: line(f.address, 400),
    expected: line(a.expected || f.expected, 120), available: line(f.available, 120), sites: line(f.sites, 60), education: block(a.education || f.education, 800), skills: block(f.skills, 800), years: line(a.years, 40),
    work: f.work || [], refs: f.refs || [], exams: exams,
  };
}

const OLD_DOCS = { datasheet: "Data sheet", endorse: "Endorsement", initint: "Initial interview", iqtest: "IQ test", recoletter: "Recommendation letter", reqcheck: "Requirements checklist" };
/* Every paper and file of one applicant, for the list beside the interview.
   A paper is a finished link (`id`), a file is in our storage (`path`) or a
   link HR keeps, such as Google Drive (`url`). */
function docsOf(a, done) {
  const out = [], seen = {};
  const file = function (t, on, path, more) { if (path && !seen[path]) { seen[path] = true; out.push(Object.assign({ t: t, on: str(on).slice(0, 10), path: path }, more)); } };
  const link = function (t, on, url) {
    const m = /^\/\.netlify\/functions\/files\?path=([^&#]+)$/.exec(str(url));
    let path = "";
    if (m) { try { path = safePath(decodeURIComponent(m[1])); } catch (e) { path = ""; } }
    if (path) file(t, on, path);
    else if (/^https:\/\/[^\s"<>]+$/.test(str(url)) && !seen[url]) { seen[url] = true; out.push({ t: t, on: str(on).slice(0, 10), url: str(url) }); }
  };
  const place = function (r) { return r.kind === "apply" ? 1 : r.kind === "exam" ? 2 : isWritten(r) ? 3 : r.kind === "interview" ? 4 : 0; };
  const papers = done.filter(place).sort(function (x, y) { return place(x) - place(y) || (str(x.done_at) < str(y.done_at) ? -1 : 1); });
  papers.forEach(function (r) {
    const on = str(r.result.on);
    out.push({ t: r.kind === "apply" ? "Bio-data, signed" : r.kind === "exam" ? "Exam: " + line(r.title) : isWritten(r) ? "Typed answers: " + line(r.title) : line(r.result.type, 60) + " by " + line(r.result.interviewer, 120), on: on, id: r.id });
    (r.result.audio || []).forEach(function (x, i) { file("Recording, " + line(r.result.type, 60) + ", part " + (i + 1), on, x.path, { audio: true, of: r.id }); });
  });
  papers.filter(function (r) { return r.kind === "apply"; }).forEach(function (r) {
    APPLY_UPLOADS.forEach(function (u) {
      const sent = (r.result.uploads || {})[u.k] || [];
      const t = { photo: "Photo", resume: "Resume", certs: "Certificate" }[u.k];
      sent.forEach(function (f, i) { file(t + (sent.length > 1 ? " " + (i + 1) : ""), r.result.on, f.path); });
    });
  });
  link("CV or resume", a.appliedOn, a.resumeLink);
  const more = function (t, x) { if (typeof x === "string") link(t, "", x); else if (x) link(line(x.title, 120) || t, x.on || x.added, x.url); };
  (Array.isArray(a.linkedDocs) ? a.linkedDocs : []).forEach(function (x) { more("Document", x); });
  const kept = a.docs && typeof a.docs === "object" ? a.docs : {};
  Object.keys(kept).forEach(function (k) { const v = kept[k] || {}, t = OLD_DOCS[k] || UPLOADS[k] || "Document"; (Array.isArray(v.links) ? v.links : []).forEach(function (x) { more(t, x); }); if (v.link) link(t, v.filed, v.link); });
  return out.slice(0, 120);
}

/* What the applicant typed beforehand: beside the same question when this is
   the same script, and on its own when it was another one. */
function typedOf(row, rows) {
  const out = { beside: {}, on: "", others: [] };
  const mine = {};
  ((row.payload || {}).items || []).forEach(function (it, i) { mine[it.q] = i; });
  rows.filter(function (r) { return isWritten(r) && r.status === "Done"; }).sort(function (a, b) { return str(a.done_at) < str(b.done_at) ? -1 : 1; }).forEach(function (r) {
    const said = r.result.answers.filter(function (a) { return a.a; });
    if (r.payload.guideId !== row.payload.guideId) { out.others.push({ title: str(r.title), on: str(r.result.on), answers: said }); return; }
    out.on = str(r.result.on);
    said.forEach(function (a) { if (mine[a.q] != null) out.beside[mine[a.q]] = a.a; else out.others.push({ title: str(r.title), on: str(r.result.on), answers: [a] }); });
  });
  return out;
}

/* The way into the interview view on the second site, which has no HR
   sign-in: a door good for two minutes, because it is in an address, changed
   there for a pass. Both open one interview only. */
const PASS_MS = { door: 2 * 60000, pass: 8 * 3600000 };
function passKey(secret) { const base = secret || sessionSecret(); return base ? sha256("hr-hire-room:" + base) : ""; }
function newPass(kind, id, by, now, secret) { return signSession({ kind: "hire-room-" + kind, id: id, by: line(by, 160) || "HR", exp: now.getTime() + PASS_MS[kind] }, passKey(secret)); }
function readPass(token, kind, now, secret) {
  const p = verifySession(str(token), passKey(secret));
  return p && p.exp > now.getTime() && p.kind === "hire-room-" + kind && ID_RE.test(str(p.id)) ? { id: p.id, by: line(p.by, 160) } : null;
}

function publicFiles(uploads) {
  const out = {};
  Object.keys(uploads || {}).forEach(function (k) { out[k] = uploads[k].map(function (f) { return { name: f.name }; }); });
  return out;
}

function startPatch(row, now, body) {
  const no = closed(row, now);
  if (no) return no;
  if (row.kind !== "exam") return fail(400, "bad_request", "Only an exam is started.");
  if (row.status === "Started") return { status: 200, patch: null };
  if (!body || body.privacy !== true) return fail(400, "no_consent", "Read and accept the data privacy notice first.");
  return { status: 200, patch: { status: "Started", progress: Object.assign({}, row.progress, { privacy: row.payload.notice || PRIVACY.exam }), started_at: now.toISOString(), deadline_at: new Date(now.getTime() + row.payload.minutes * 60000).toISOString() } };
}

function cleanAnswers(row, d) {
  const p = row.payload;
  const answers = {};
  const written = {};
  const a = (d && d.answers) || {};
  const w = (d && d.written) || {};
  (p.items || []).forEach(function (it, i) { const v = Number(a[i]); if (a[i] != null && a[i] !== "" && Number.isInteger(v) && v >= 0 && v < it.opts.length) answers[i] = v; });
  (p.written || []).forEach(function (_, i) { const v = block(w[i], 4000); if (v) written[i] = v; });
  return { answers: answers, written: written };
}

function cleanForm(kind, d) {
  const src = (d && d.form) || {};
  const out = {};
  (kind === "apply" ? APPLY_FIELDS : ONBOARD_FIELDS).forEach(function (f) { out[f] = line(src[f], f === "address" || f === "skills" || f === "education" || f === "landmark" ? 600 : 160); });
  if (kind === "apply") {
    Object.keys(APPLY_LISTS).forEach(function (k) {
      const spec = APPLY_LISTS[k];
      out[k] = (Array.isArray(src[k]) ? src[k] : []).slice(0, spec.max).map(function (r) {
        const o = {};
        spec.f.forEach(function (f) { o[f] = line(r && r[f], 200); });
        return o;
      }).filter(function (o) { return spec.f.some(function (f) { return o[f]; }); });
    });
  }
  return out;
}

/* What the person in the final interview may decide there. */
const GO = { hire: "Go, hire this person", hold: "Keep for later", no: "Do not hire" };
function cleanInterview(row, d) {
  const src = d || {};
  if (isWritten(row)) return { answers: row.payload.items.map(function (it, i) { return { q: it.q, a: block(((Array.isArray(src.answers) && src.answers[i]) || {}).a, 4000) }; }) };
  const type = TYPES.indexOf(str(src.type)) >= 0 ? str(src.type) : str(row.payload.type);
  return Object.assign({
    type: type,
    interviewer: line(src.interviewer, 120),
    answers: row.payload.items.map(function (it, i) {
      const g = (Array.isArray(src.answers) && src.answers[i]) || {};
      return { q: it.q, c: it.c, a: block(g.a, 4000), r: /^[1-5]$/.test(str(g.r)) ? str(g.r) : "" };
    }),
    overall: /^[1-5]$/.test(str(src.overall)) ? str(src.overall) : "",
    verdict: VERDICTS.indexOf(str(src.verdict)) >= 0 ? str(src.verdict) : "",
    notes: block(src.notes, 4000),
  }, type === "Final" && Object.prototype.hasOwnProperty.call(GO, str(src.go)) ? { go: str(src.go) } : {});
}

function cleanDraft(row, d) {
  if (row.kind === "exam") return cleanAnswers(row, d);
  if (row.kind === "interview") return cleanInterview(row, d);
  const out = { form: cleanForm(row.kind, d) };
  if (row.kind === "onboard") {
    const acks = (d && d.acks) || {};
    out.acks = {};
    (row.payload.docs || []).forEach(function (doc) { if (acks[doc.id] === true) out.acks[doc.id] = true; });
  }
  return out;
}

function savePatch(row, body, now) {
  const no = closed(row, now);
  if (no) return no;
  if (row.kind === "exam") {
    if (row.status !== "Started") return fail(409, "not_started", "Press Start first.");
    if (late(row, now, GRACE_MS)) return fail(409, "time_up", "The time is up.");
  }
  return { status: 200, patch: { progress: Object.assign({}, row.progress, { draft: cleanDraft(row, body.draft) }) } };
}

/* By its first bytes, not by the name or type the phone gave it. */
function sniff(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: "image/png", ext: "png" };
  if (buf.length > 5 && buf.subarray(0, 5).toString("latin1") === "%PDF-") return { mime: "application/pdf", ext: "pdf" };
  return null;
}

function uploadPatch(row, body, now) {
  const no = closed(row, now);
  if (no) return no;
  const key = str(body.key);
  const allowed = row.kind === "apply" ? APPLY_UPLOADS.map(function (u) { return u.k; }) : row.kind === "onboard" ? (row.payload.uploads || []).map(function (u) { return u.k; }) : [];
  if (allowed.indexOf(key) < 0) return fail(400, "bad_request", "That file is not asked for here.");
  const uploads = Object.assign({}, (row.progress || {}).uploads);
  const list = (uploads[key] || []).slice();
  if (body.remove === true) {
    const gone = list.pop();
    uploads[key] = list;
    return { status: 200, drop: gone ? gone.path : "", patch: { progress: Object.assign({}, row.progress, { uploads: uploads }) } };
  }
  /* one photo of the applicant: a new one takes the place of the last */
  const face = row.kind === "apply" && key === "photo";
  const gone = face ? list.splice(0) : [];
  const total = Object.keys(uploads).reduce(function (s, k) { return s + uploads[k].length; }, 0);
  if (list.length >= MAX_PER_KEY || total >= MAX_FILES) return fail(400, "too_many", "That is enough files here. Remove one first.");
  const data = str(body.data).replace(/^data:[^,]*,/, "");
  if (!/^[A-Za-z0-9+/]+=*$/.test(data)) return fail(400, "bad_file", "That file could not be read. Try again.");
  const bytes = Buffer.from(data, "base64");
  if (bytes.length > MAX_FILE) return fail(400, "too_large", "That file is over 4 MB. Take a photo of it instead.");
  const type = sniff(bytes);
  if (!type || (face && type.mime === "application/pdf")) return fail(400, "bad_file", face ? "Use a photo." : "Use a photo or a PDF.");
  const path = "hire/" + row.id + "/" + key + "-" + crypto.randomBytes(6).toString("hex") + "." + type.ext;
  list.push({ path: path, name: line(body.name, 120) || UPLOADS[key], mime: type.mime, size: bytes.length, sha256: sha256(bytes), at: now.toISOString() });
  uploads[key] = list;
  return { status: 200, bytes: bytes, drop: gone.length ? gone[0].path : "", path: path, mime: type.mime, patch: { progress: Object.assign({}, row.progress, { uploads: uploads }) } };
}

/* The recording of an interview comes in short parts, each a file that plays
   by itself, so a lost connection loses minutes and not the interview. RA 4200
   (1965) needs everyone recorded to agree first; the row keeps that they did. */
function soundOf(buf) {
  if (buf.length > 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return { mime: "audio/webm", ext: "webm" };
  if (buf.length > 12 && buf.subarray(4, 8).toString("latin1") === "ftyp") return { mime: "audio/mp4", ext: "m4a" };
  if (buf.length > 4 && buf.subarray(0, 4).toString("latin1") === "OggS") return { mime: "audio/ogg", ext: "ogg" };
  return null;
}
/* Jeffrey: "have option to delete recording in the hiring page" (2027-01-02).
   The paper keeps who deleted it and when, never the sound. */
function unrecordPatch(row, by, now) {
  const list = row && row.status === "Done" && row.kind === "interview" ? (row.result || {}).audio || [] : [];
  if (!list.length) return fail(404, "not_found", "That interview has no recording.");
  const result = Object.assign({}, row.result, { audioGone: { by: line(by, 120), at: now.toISOString(), parts: list.length } });
  delete result.audio;
  return { status: 200, files: list.map(function (x) { return x.path; }), patch: { result: result } };
}

function audioPatch(row, body, now) {
  const no = closed(row, now);
  if (no) return no;
  if (body.agreed !== true) return fail(400, "no_consent", "Ask the applicant first, then tick that they agreed.");
  const g = row.progress || {};
  const list = (g.audio || []).slice();
  if (list.length >= MAX_PARTS) return fail(400, "too_many", "That is the longest recording this page keeps.");
  const data = str(body.data).replace(/^data:[^,]*,/, "");
  const bytes = /^[A-Za-z0-9+/]+=*$/.test(data) ? Buffer.from(data, "base64") : Buffer.alloc(0);
  const type = soundOf(bytes);
  if (!type || bytes.length > MAX_AUDIO) return fail(400, "bad_file", "That part of the recording could not be read.");
  const path = "hire/" + row.id + "/audio-" + String(list.length + 1).padStart(2, "0") + "-" + crypto.randomBytes(6).toString("hex") + "." + type.ext;
  list.push({ path: path, mime: type.mime, size: bytes.length, sha256: sha256(bytes), at: now.toISOString() });
  return { status: 200, bytes: bytes, path: path, mime: type.mime, count: list.length, patch: { progress: Object.assign({}, g, { audio: list, recordingAgreed: g.recordingAgreed || now.toISOString() }) } };
}

function markExam(row, given) {
  const p = row.payload;
  const byCat = {};
  let right = 0;
  p.items.forEach(function (it, i) {
    byCat[it.c] = byCat[it.c] || { right: 0, total: 0 };
    byCat[it.c].total += 1;
    if (given.answers[i] === it.a) { right += 1; byCat[it.c].right += 1; }
  });
  const written = p.written.map(function (w, i) { return { q: w.q, a: given.written[i] || "", pts: w.pts, mark: given.written[i] ? null : 0 }; });
  const open = written.some(function (w) { return w.mark == null; });
  const zero = written.reduce(function (s, w) { return s + (w.mark || 0); }, 0);
  return { answers: given.answers, written: written, right: right, score: open ? null : right + zero, max: p.max, passing: p.passing, byCat: byCat };
}

function finishExam(row, given, now, timedOut) {
  const end = Math.min(now.getTime(), Date.parse(row.deadline_at) || now.getTime());
  const result = markExam(row, given);
  result.minutes = Math.max(0, Math.round((end - Date.parse(row.started_at)) / 60000));
  result.timedOut = !!timedOut;
  if ((row.progress || {}).privacy) result.privacy = row.progress.privacy;
  result.on = formatManilaDate(new Date(end));
  return { status: "Done", done_at: new Date(end).toISOString(), result: result };
}

/* An exam whose time ran out with the page closed is marked on what was saved. */
function expirePatch(row, now) {
  if (!row || row.kind !== "exam" || row.status !== "Started" || !late(row, now, GRACE_MS)) return null;
  return finishExam(row, cleanAnswers(row, (row.progress || {}).draft), now, true);
}

function signatureError(s) {
  const v = str(s);
  if (!PNG_RE.test(v) || v.length < MIN_SIG) return "Sign in the box first.";
  if (v.length > MAX_SIG) return "That signature is too large. Clear it and sign again.";
  return "";
}

function needed(form, need) {
  const miss = need.filter(function (n) { return !form[n[0]]; }).map(function (n) { return n[1]; });
  return miss.length ? "Please fill in: " + miss.join(", ") + "." : "";
}

function submitPatch(row, body, meta, now) {
  const no = closed(row, now);
  if (no) return no;
  const who = { ip: line(meta && meta.ip, 80), user_agent: line(meta && meta.userAgent, 400) };
  const via = meta && meta.hr ? "interview view" : body.inPerson ? "in person" : "link";
  if (row.kind === "exam") {
    if (row.status !== "Started") return fail(409, "not_started", "Press Start first.");
    const over = late(row, now, GRACE_MS);
    const given = cleanAnswers(row, over ? (row.progress || {}).draft : body.draft);
    const patch = finishExam(row, given, now, late(row, now, 0) || body.timedOut === true);
    patch.result.via = via;
    return { status: 200, patch: Object.assign(patch, who) };
  }
  if (body.agree !== true) return fail(400, "not_agreed", "Tick the box to confirm.");
  const name = line(body.signedName, 120);
  if (name.length < 3) return fail(400, "no_name", "Type your full name.");
  const bad = signatureError(body.signature);
  if (bad) return fail(400, "no_signature", bad);
  const d = cleanDraft(row, body.draft);
  const result = Object.assign({}, d, { signedName: name, signature: str(body.signature), via: via, on: formatManilaDate(now) });
  const p = row.payload;
  if (isWritten(row)) {
    if (!d.answers.some(function (x) { return x.a; })) return fail(400, "empty", "Type at least one answer first.");
    if (body.privacy !== true) return fail(400, "no_consent", "Read and accept the data privacy notice first.");
    result.privacy = p.notice;
  } else if (row.kind === "interview") {
    result.interviewer = name;
    if (meta && meta.hr) result.signedInAs = line(meta.hr, 160);
    if (((row.progress || {}).audio || []).length) Object.assign(result, { audio: row.progress.audio, recordingAgreed: row.progress.recordingAgreed });
    if (!d.answers.some(function (x) { return x.a || x.r; })) return fail(400, "empty", "Rate or write at least one answer first.");
    if (!d.overall || !d.verdict) return fail(400, "empty", "Give the overall rating and your recommendation.");
    if (d.go === "hire" && !/^Recommend/.test(d.verdict)) return fail(400, "bad_request", "You chose \u201cGo, hire this person\u201d but your recommendation says \u201c" + d.verdict + "\u201d. Change one of them.");
    if (d.go === "no" && !d.notes) return fail(400, "empty", "Write why in Remarks, in one sentence. Only HR and the committee see it.");
  } else {
    const miss = needed(d.form, row.kind === "apply" ? APPLY_NEED : ONBOARD_NEED);
    if (miss) return fail(400, "missing", miss);
    if (row.kind === "apply" && !(((row.progress || {}).uploads || {}).photo || []).length) return fail(400, "missing", "Take your photo first.");
    if (body.privacy !== true) return fail(400, "no_consent", "Read and accept the data privacy notice first.");
    result.privacy = p.notice;
    result.uploads = (row.progress || {}).uploads || {};
    if (row.kind === "onboard") {
      const unread = p.docs.filter(function (x) { return !d.acks[x.id]; });
      if (unread.length) return fail(400, "unread", "Please read and tick: " + unread.map(function (x) { return x.title; }).join(", ") + ".");
      if (p.ppe.length && body.ppe !== true) return fail(400, "ppe", "Confirm the PPE and items you received.");
      result.docs = p.docs;
      result.ppe = p.ppe;
    }
  }
  const named = row.kind === "apply" && !row.person_name ? { person_name: line(d.form.lastName + ", " + d.form.firstName, 160) } : {};
  return { status: 200, patch: Object.assign({ status: "Done", done_at: now.toISOString(), result: result, progress: { uploads: (row.progress || {}).uploads || {} } }, named, who) };
}

/* HR marks the typed answers of an exam. */
function markPatch(row, body, session) {
  if (!row || row.kind !== "exam" || row.status !== "Done") return fail(404, "not_found", "That exam is not finished.");
  const marks = Array.isArray(body.marks) ? body.marks : [];
  const written = (row.result.written || []).map(function (w, i) {
    const m = marks[i] === "" || marks[i] == null ? NaN : Number(marks[i]);
    return Object.assign({}, w, { mark: Number.isFinite(m) && m >= 0 && m <= w.pts ? m : null });
  });
  if (written.some(function (w) { return w.mark == null; })) return fail(400, "bad_mark", "Give every answer a mark from 0 up to its points.");
  const result = Object.assign({}, row.result, { written: written, score: row.result.right + written.reduce(function (s, w) { return s + w.mark; }, 0), markedBy: line(session && (session.name || session.email || session.sub), 120) });
  return { status: 200, patch: { result: result, filed_at: null } };
}

const LIST_COLUMNS = ["id", "kind", "ref_id", "person_name", "title", "status", "rev", "created_at", "expires_at", "opened_at", "started_at", "deadline_at", "done_at", "filed_at", "token_cipher", "by:payload->>by"];

function summary(row, origin, secret, now) {
  const live = row.status === "Started" || (row.status === "Open" && Date.parse(row.expires_at) > now.getTime());
  return {
    id: row.id, kind: row.kind, by: str(row.by || (row.payload || {}).by), refId: str(row.ref_id), name: str(row.person_name), title: str(row.title),
    status: row.status === "Open" && !live ? "Expired" : row.status,
    createdAt: str(row.created_at), openedAt: str(row.opened_at), startedAt: str(row.started_at), doneAt: str(row.done_at), filedAt: str(row.filed_at),
    url: live ? linkOf(row, origin, secret) : "",
  };
}

module.exports = {
  APPLICANT_SITE, FINAL_GUIDE, GO, GRACE_MS, ID_RE, KINDS, LIST_COLUMNS, MAX_FILE, PRIVACY, UPLOADS, VERDICTS,
  audioPatch, createRow, examPayload, expirePatch, isWritten, linkOf, markPatch, newPass, readPass, rowForDoc, safePath, savePatch, sha256, sheetOf, signatureError, sniff, startPatch, stepsOf, submitPatch, summary, tokenHash, typedOf, unrecordPatch, uploadPatch, viewOf,
};
