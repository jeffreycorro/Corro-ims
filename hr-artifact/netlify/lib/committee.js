"use strict";

/**
 * The hiring committee's own page (2027-01-02), /committee on the second HR
 * site. Jeffrey, 2 Jan 2027: "these kinds of data and choices should all be in
 * the second page of hr so that the hiring commitee will their own page", "make
 * the process and system for hiring very easy step by step", "with proper tiles
 * on their status".
 *
 * Which step an applicant is on is nextStep in public/hr-hire.js, the same rule
 * the HR portal uses, so both places always agree.
 *
 * The HR portal saves a whole applicant at once. So that a screen left open
 * there cannot undo what was done here, every change made here is also written
 * down on the applicant (desk.log) and put back by keep(), which db.js calls on
 * each save of an applicant.
 */

const { signSession, verifySession, sessionSecret } = require("./session");
const hire = require("./hire");
const analysis = require("./exam-analysis");
const page = require("../../public/hr-hire.js");

const STAGES = ["Applied", "Screening", "Shortlisted", "On Hold", "Written Exam", "Interview", "Background Check", "Final Interview", "Offer", "Hired", "Rejected"];
const SOURCES = ["Walk-in", "Email", "Referral", "Facebook / Online", "JobStreet", "PESO / LGU", "School", "Agency", "Mynimo"]; /* appEditor in index.html */
const TILES = [
  { k: "papers", t: "Add their papers", d: "HR adds the valid ID and other papers" },
  { k: "send", t: "Send the link", d: "Bio-data and exam in one link" },
  { k: "answer", t: "Answering", d: "Waiting for the applicant, or an exam to mark" },
  { k: "interview", t: "Interview", d: "Answers are in. Interview them" },
  { k: "rec", t: "Recommend", d: "Interviewed. Write the recommendation" },
  { k: "bg", t: "Background check", d: "Recommended. Call a past employer" },
  { k: "final", t: "Final interview", d: "Checked. Ready for the final" },
  { k: "decide", t: "Decide", d: "Final interview done. Hire or not" },
  { k: "offer", t: "Go signal: onboarding", d: "Somebody said go. HR is bringing them in" },
  { k: "follow", t: "Follow up", d: "Did not come, or did not pass" },
  { k: "hold", t: "On hold", d: "Kept for later" },
  { k: "old", t: "Older applicants", d: "No movement for 60 days" },
  { k: "closed", t: "Closed", d: "Hired, not hired or archived" },
];
const NEXT = {
  papers: ["Add their papers", "Scan or photograph the valid ID first, then the resume and the other papers they gave. The bio-data comes after."],
  send: ["Send the link", "Send one link. The applicant does the bio-data with a photo, then the exam."],
  wait: ["Show the link", "The applicant is still answering. Show the QR again, or interview now if they are already here."],
  mark: ["Mark the exam", "The applicant typed some exam answers. Give each one its points."],
  talk: ["Start the interview", "The bio-data and scores are in. They show beside the questions. The applicant never sees the questions."],
  enter: ["Continue the interview", "An interview was started. Go back to it. What was typed is saved."],
  rec: ["Write the recommendation", "The interview is done. What the interviewer said is filled in for you."],
  bg: ["Add a reference call", "Call a past employer and write what they said. It shows beside the questions at the final interview."],
  final: ["Start the final interview", "Everything is ready. Press this when the applicant is in front of the one who decides."],
  decide: ["Decide", "The final interview is finished. Give the go signal, keep for later, or do not hire."],
  follow: ["Interview again or close", "The applicant did not come to the interview, or did not pass it."],
  make: ["HR makes the 201", "HR sees the go signal on the HR Dashboard and makes the 201 from there."],
  start: ["HR starts the onboarding", "The 201 is made. HR sends one link for the details, requirements and company documents."],
  sign: ["The new hire signs", "The onboarding link is out. The new hire answers and signs it."],
  check: ["HR checks and files", "The new hire signed. HR checks it and files it to the 201."],
  hold: ["Put back in the process", "This applicant is kept for later."],
  none: ["Closed", "There is nothing to do."],
};
const OLD_MS = 60 * 86400000;
const LOG_MAX = 40;
const STEPS = ["papers", "send", "answer", "interview", "rec", "bg", "final", "decide"];
/* What the page may change directly, with the longest text each may hold. */
const EDIT = { name: 160, roleId: 60, stage: 40, appliedOn: 10, source: 60, expected: 120, mobile: 40, email: 160 };
const OPINIONS = ["Hire", "Not sure", "Do not hire"];

function str(v) { return v == null ? "" : String(v); }
function line(v, max) { return str(v).replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max || 200); }
function block(v, max) { return str(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, max || 4000); }
function fail(status, code, error) { return { status: status, error: { code: code, error: error } }; }
function same(a, b) { return JSON.stringify(a == null ? "" : a) === JSON.stringify(b == null ? "" : b); }

/* ---- who gets in ---- */

const PASS_MS = { door: 2 * 60000, pass: 8 * 3600000 };
function passKey(secret) { const base = secret || sessionSecret(); return base ? hire.sha256("hr-committee:" + base) : ""; }
/* who: {emp, pv, name}. No emp for Jeffrey and HR, who come from the HR portal. */
function newPass(kind, who, now, secret) {
  return signSession({ kind: "committee-" + kind, emp: str(who.emp), pv: who.pv == null ? 0 : who.pv, by: line(who.name, 120) || "HR", exp: now.getTime() + PASS_MS[kind] }, passKey(secret));
}
function readPass(token, kind, now, secret) {
  const p = verifySession(str(token), passKey(secret));
  return p && p.exp > now.getTime() && p.kind === "committee-" + kind ? { emp: str(p.emp), pv: p.pv, name: line(p.by, 120) } : null;
}

/* ---- where each applicant is ---- */

function placeOf(a, links, now) {
  const stage = str(a.stage).trim();
  if (page.onBoard(a, links, now.getTime())) return { tile: "offer", k: page.boardStep(a, links).k };
  if (/^(hired|rejected|archived)$/i.test(stage)) return { tile: "closed", k: "none" };
  if (/^on hold$/i.test(stage)) return { tile: "hold", k: "hold" };
  const n = page.nextStep(a, links);
  const k = n.k === "decide" && !page.progressOf(a, links).finished ? "follow" : n.k;
  const tile = { wait: "answer", mark: "answer", talk: "interview", enter: "interview" }[k] || k;
  const moved = Math.max.apply(null, [a.appliedOn, (a.initialInterview || {}).at, (a.desk || {}).at, a.hrOn].concat(links.map(function (l) { return l.createdAt; })).map(function (d) { return Date.parse(str(d)) || 0; }));
  if (moved && moved < now.getTime() - OLD_MS) return { tile: "old", k: k, id: n.id, moved: moved };
  return { tile: tile, k: k, id: n.id, moved: moved };
}

/* Who shows on the list: each person once, at the step furthest along, with
   their other applications on the same row. Already hired comes before every
   step (indexOf gives -1), so one 201 takes all their records off the steps. */
const AHEAD = ["offer", "decide", "final", "bg", "rec", "interview", "answer", "follow", "hold", "send", "papers", "old"];
function oncePerPerson(rows) {
  const open = rows.filter(function (r) { return r.tile !== "closed" || r.hired; }).sort(function (x, y) { return AHEAD.indexOf(x.tile) - AHEAD.indexOf(y.tile) || (x.on < y.on ? 1 : x.on > y.on ? -1 : 0); });
  return page.onePerPerson(open.map(function (r) { return { name: r.name === NO_NAME ? "" : r.name, mobile: r.digits, r: r }; })).map(function (g) {
    return Object.assign({}, g.a.r, g.also.length ? { also: g.also.map(function (x) { return { position: x.r.position, on: x.r.on }; }) } : {});
  }).concat(rows.filter(function (r) { return r.tile === "closed" && !r.hired; }));
}
function hiredText(e) { return ["Already hired", "This person already has a 201" + (e.empNo ? ", employee No. " + str(e.empNo) : "") + (e.dateHired ? ", hired " + str(e.dateHired).slice(0, 10) : "") + ". There is nothing to do here."]; }

const NO_NAME = "No name yet";
/* The date of the interview they are waiting for, until the day after it. */
function meetOf(a, k, now) {
  const iv = (k === "final" || k === "bg" ? a.finalInterview : ["papers", "send", "wait", "mark", "talk", "enter"].indexOf(k) >= 0 ? a.initialInterview : null) || {};
  return /^(scheduled|rescheduled)$/i.test(str(iv.status)) && Date.parse(str(iv.at)) > now.getTime() - 86400000 ? str(iv.at).slice(0, 16) : "";
}
function sayer(who) { return who.emp || "hr:" + who.name; }
function rowOf(a, links, now, staff, me) {
  const e = staff ? page.hiredAs(a, staff) : null, p = e ? { tile: "closed", k: "none" } : placeOf(a, links, now), last = (a.exams || []).filter(function (x) { return x && x.score != null && x.score !== ""; }).slice(-1)[0], said = (a.committee || []).filter(Boolean);
  return { id: a.id, name: line(a.name, 160) || NO_NAME, position: line(a.position, 120), stage: line(a.stage, 40) || "Applied", on: str(a.appliedOn).slice(0, 10), tile: p.tile, next: NEXT[p.k][0], hired: e ? hiredText(e)[0] + (e.empNo ? ", No. " + str(e.empNo) : "") : "",
    meet: meetOf(a, p.k, now), days: p.moved && p.tile !== "closed" ? Math.max(0, Math.floor((now.getTime() - p.moved) / 86400000)) : 0,
    said: OPINIONS.map(function (o) { return [o, said.filter(function (x) { return x.say === o; }).length]; }).filter(function (x) { return x[1]; }), mine: !!me && said.some(function (x) { return x.id === me; }),
    exam: last ? str(last.score) + (last.max || last.maxScore ? " / " + str(last.max || last.maxScore) : "") : "", rate: a.hrVerdict ? line(a.hrRating, 4) : "", expected: line(a.expected, 120), hr: line(a.hrVerdict, 80), ai: line(a.aiVerdict, 80), digits: str(a.mobile).replace(/\D/g, "").slice(-10) };
}

/* Everyone who looks like the same person: same number, e-mail or name. */
function twins(a, list) {
  return list.filter(function (x) { return x.id !== a.id && (page.sameAs(a, [x]) || (str(a.email).trim() && str(a.email).trim().toLowerCase() === str(x.email).trim().toLowerCase())); })
    .map(function (x) { return { id: x.id, name: line(x.name, 160), position: line(x.position, 120), stage: line(x.stage, 40) || "Applied", on: str(x.appliedOn).slice(0, 10) }; })
    .sort(function (x, y) { return x.on < y.on ? 1 : -1; }).slice(0, 10);
}

/* ---- changing an applicant ---- */

const QUIET = ["moved", "desk", "committee", "exams", "interviews", "written", "aiReview", "aiSummary", "aiVerdict", "aiOn", "application", "id"];
/* Writes down what changed between two copies. */
function stamp(before, after, by, now) {
  const old = before.desk || {}, at = now.toISOString();
  const add = Object.keys(after).filter(function (k) { return QUIET.indexOf(k) < 0 && !same(before[k], after[k]); })
    .map(function (k) { return { at: at, by: line(by, 120), f: k, from: before[k] == null ? "" : before[k], to: after[k] }; });
  return Object.assign({}, after, { desk: { at: at, log: (old.log || []).concat(add).slice(-LOG_MAX) } });
}

/* One whole save from the HR portal, over what is stored. A copy that was
   opened before the last change made here gets that change back, except where
   HR typed something else in the same box. */
function keep(stored, payload) {
  if (!stored || !stored.desk || !payload || typeof payload !== "object") return payload;
  const seen = str((payload.desk || {}).at);
  const out = Object.assign({}, payload, { desk: stored.desk });
  if (stored.committee) out.committee = stored.committee;
  if (seen >= str(stored.desk.at)) return out;
  (stored.desk.log || []).forEach(function (c) { if (c.at > seen && same(out[c.f], c.from)) out[c.f] = c.to; });
  ["exams", "interviews", "written"].forEach(function (k) {
    const mine = Array.isArray(out[k]) ? out[k] : [];
    const lost = (Array.isArray(stored[k]) ? stored[k] : []).filter(function (x) { return x && x.linkId && !mine.some(function (y) { return y && y.linkId === x.linkId; }); });
    if (lost.length) out[k] = mine.concat(lost);
  });
  /* a file moved off a row here does not come back on it */
  if (stored.moved) {
    out.moved = stored.moved;
    Object.keys(out.docs || {}).forEach(function (k) {
      const mine = out.docs[k] || {}, stays = ((stored.docs || {})[k] || {}).links || [];
      const gone = function (u) { return !!u && stored.moved.indexOf(u) >= 0 && !stays.some(function (x) { return x && x.url === u; }); };
      if (!(Array.isArray(mine.links) && mine.links.some(function (x) { return x && gone(x.url); }))) return;
      const links = mine.links.filter(function (x) { return x && !gone(x.url); }), link = gone(mine.link) ? (links[0] || {}).url || "" : mine.link;
      out.docs = Object.assign({}, out.docs, { [k]: Object.assign({}, mine, { links: links, link: link, s: links.length || link ? mine.s : "" }) });
    });
  }
  /* papers dropped here, when HR's older copy had other papers of its own */
  Object.keys(stored.docs || {}).forEach(function (k) {
    const was = stored.docs[k] || {}, mine = (out.docs || {})[k] || {}, has = Array.isArray(mine.links) ? mine.links : [];
    const lost = (Array.isArray(was.links) ? was.links : []).filter(function (x) { return x && /files\?path=hire-/.test(str(x.url)) && !has.some(function (y) { return y && y.url === x.url; }); });
    if (lost.length) out.docs = Object.assign({}, out.docs, { [k]: Object.assign({}, was, mine, { s: "on", link: mine.link || was.link, filed: mine.filed || was.filed, links: has.concat(lost) }) });
  });
  if (stored.application && !out.application) out.application = stored.application;
  if (stored.aiReview && str((out.aiReview || {}).at) < str(stored.aiReview.at)) return page.fileReview(out, stored.aiReview, str(stored.aiOn));
  return out;
}

/* A paper dropped on the page: a row of the applicant's documents, by the same
   keys as the 201 checklist, so it follows them there when hired. */
const PAPERS = Object.freeze(Object.assign({ govid: "", license: "", prc: "" }, hire.UPLOADS, { iqtest: "IQ test", initint: "Interview paper", recoletter: "Recommendation letter", endorse: "Endorsement letter" }));
function attachPatch(a, body, today) {
  const k = str(body.doc);
  if (!Object.prototype.hasOwnProperty.call(PAPERS, k)) return fail(400, "bad_request", "Pick what the document is.");
  if (a.hiredEmpId) return fail(409, "done", "This person already has a 201. Use the Drop box in the HR portal.");
  const url = "/.netlify/functions/files?path=" + encodeURIComponent(str(body.path)), was = (a.docs || {})[k] || {}, links = Array.isArray(was.links) ? was.links : [];
  if (links.some(function (x) { return x && x.url === url; })) return { status: 200, next: a };
  const row = Object.assign({ expiry: "" }, was, { s: "on", link: was.link || url, filed: was.filed || today, links: links.concat([{ url: url, title: PAPERS[k] + ": " + line(body.title, 100), on: today }]) });
  const n = Object.assign({}, a, { docs: Object.assign({}, a.docs, { [k]: row }) });
  if (k === "resume" && !str(a.resumeLink)) n.resumeLink = url;
  if (k === "photo" && !str(a.photoLink) && /\.(jpe?g|png|webp)$/i.test(str(body.path))) n.photoLink = url;
  return { status: 200, next: n };
}

/* A file put under the wrong name, or on the wrong person. It moves to the
   right row, or comes off this applicant; the file itself is never deleted.
   ref is the file's url, hashed, so no storage path goes to the page. */
function fileRef(url) { return hire.sha256("paper:" + str(url)).slice(0, 24); }
function uploaded(a) {
  const out = {};
  Object.keys(PAPERS).forEach(function (k) { const v = (a.docs || {})[k] || {}; (Array.isArray(v.links) ? v.links : []).forEach(function (x) { if (x && /^\/\.netlify\/functions\/files\?path=hire-/.test(str(x.url))) out[x.url] = k; }); });
  return out;
}
function refilePatch(a, body, today) {
  if (a.hiredEmpId) return fail(409, "done", "This person already has a 201. Change it there, in the HR portal.");
  const all = uploaded(a), url = Object.keys(all).filter(function (u) { return fileRef(u) === str(body.ref); })[0], to = str(body.doc);
  if (!url) return fail(404, "not_found", "That document is not on file any more.");
  if (to !== "off" && !Object.prototype.hasOwnProperty.call(PAPERS, to)) return fail(400, "bad_request", "Pick what the document is.");
  const from = all[url], row = a.docs[from], left = row.links.filter(function (x) { return x && x.url !== url; }), x = row.links.filter(function (y) { return y && y.url === url; })[0];
  if (to === from) return { status: 200, next: a };
  const next = left[0] ? left[0].url : "";
  const n = Object.assign({}, a, { docs: Object.assign({}, a.docs, { [from]: Object.assign({}, row, { links: left, link: row.link === url ? next : row.link || "", s: left.length || (row.link && row.link !== url) ? row.s : "", filed: left.length ? row.filed : "" }) }), moved: (a.moved || []).concat([url]).slice(-60) });
  if (str(a.resumeLink) === url) n.resumeLink = from === "resume" ? next : "";
  if (str(a.photoLink) === url) n.photoLink = from === "photo" ? next : "";
  if (to === "off") return { status: 200, next: n };
  return attachPatch(n, { doc: to, path: decodeURIComponent(url.split("path=")[1]), title: str(x.title).replace(/^[^:]*: /, "") }, today);
}

/* What a former employer said, the same rows HR fills in Recommend for final
   interview. */
function backgroundPatch(a, body) {
  const company = line(body.company, 200), result = block(body.result, 1000);
  if (!company || !result) return fail(400, "bad_request", "Write who you called and what they said.");
  return { status: 200, next: Object.assign({}, a, { background: (a.background || []).concat([{ company: company, result: result, leaving: block(body.leaving, 1000) }]).slice(-30) }) };
}

/* There is nobody to call, so the step is passed; the page says why. */
const NOBODY = ["First job, no past employer", "Past employer could not be reached", "Applicant asked us not to call yet"];
function noBackgroundPatch(a, body, by, today) {
  if (NOBODY.indexOf(str(body.why)) < 0) return fail(400, "bad_request", "Choose why nobody is called.");
  return { status: 200, next: Object.assign({}, a, { noBackground: body.why + " (" + line(by, 120) + ", " + today + ")" }) };
}

/* HR goes on without the valid ID or license; the page keeps saying Missing. */
function noPapersPatch(a, by, today) { return { status: 200, next: Object.assign({}, a, { noPapers: line(by, 120) + ", " + today }) }; }

/* What the boxes on the page may change. */
function editPatch(a, set, roles) {
  const n = Object.assign({}, a);
  for (const k of Object.keys(set || {})) {
    if (!Object.prototype.hasOwnProperty.call(EDIT, k)) return fail(400, "bad_request", "That cannot be changed here.");
    const v = line(set[k], EDIT[k]);
    if (k === "name" && !v) return fail(400, "bad_request", "Type the name.");
    if (k === "stage" && v !== str(a.stage) && (STAGES.indexOf(v) < 0 || v === "Hired")) return fail(400, "bad_request", "HR marks a person Hired when the 201 is made.");
    if (k === "appliedOn" && v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return fail(400, "bad_request", "Choose the date again.");
    if (k === "roleId" && v !== str(a.roleId)) {
      const r = roles.filter(function (x) { return x.id === v; })[0];
      if (v && !r) return fail(400, "bad_request", "That role is no longer on the list.");
      if (r) { n.position = str(r.title); if (r.dept) n.dept = r.dept; }
    }
    n[k] = v;
  }
  if (/^hired$/i.test(str(a.stage)) && n.stage !== a.stage) return fail(409, "done", "This person is already hired. Changes go through the 201 in the HR portal.");
  return { status: 200, next: n };
}

function recPatch(a, body, by, today) {
  const why = block(body.why), rate = line(body.rating, 1);
  if (hire.VERDICTS.indexOf(str(body.verdict)) < 0) return fail(400, "bad_request", "Choose if you recommend this person.");
  if (!why) return fail(400, "bad_request", "Write why, in one or two sentences.");
  if (!/^[1-5]$/.test(rate)) return fail(400, "bad_request", "Choose a rating.");
  if (body.go === true && !/^Recommend/.test(body.verdict)) return fail(400, "bad_request", "You chose \u201c" + body.verdict + "\u201d. Press Save only, or change your answer.");
  return { status: 200, next: Object.assign({}, a, { hrVerdict: body.verdict, hrRating: rate, hrNotes: why, hrBy: line(by, 120), hrOn: today }, body.go === true ? { stage: "Final Interview" } : {}) };
}

/* Close, at any step: the person leaves every list and the record stays. Only
   a judgement about them counts as Rejected. */
const CLOSE = [
  { k: "Did not pass", to: "Rejected" }, { k: "Does not fit the job", to: "Rejected" }, { k: "Did not come or cannot be reached", to: "Archived" },
  { k: "Withdrew or took another job", to: "Archived" }, { k: "The position is filled", to: "Archived" }, { k: "Same person listed twice", to: "Archived" }, { k: "Other", to: "Archived" },
];
function closePatch(a, body, by, today) {
  const pick = CLOSE.filter(function (x) { return x.k === str(body.reason); })[0], note = block(body.note, 1000), stage = str(a.stage).trim();
  if (a.hiredEmpId || /^hired$/i.test(stage)) return fail(409, "done", "This person already has a 201. HR changes that in the HR portal.");
  if (/^(rejected|archived)$/i.test(stage)) return fail(409, "done", "This application is already closed.");
  if (!pick) return fail(400, "bad_request", "Pick why you are closing it.");
  if (pick.k === "Other" && !note) return fail(400, "bad_request", "Write the reason in one sentence.");
  return { status: 200, next: Object.assign({}, a, { stage: pick.to, decision: { how: "close", why: pick.k === "Other" ? note : pick.k + (note ? ". " + note : ""), by: line(by, 120), on: today, was: stage || "Applied" } }) };
}
/* Opened again at the stage it had. A go signal has to be given again. */
function reopenPatch(a) {
  if (a.hiredEmpId || !/^(rejected|archived)$/i.test(str(a.stage).trim())) return fail(409, "done", "This application is not closed.");
  const was = (a.decision || {}).was;
  return { status: 200, next: Object.assign({}, a, { stage: was === "Offer" ? "Final Interview" : STAGES.indexOf(was) >= 0 ? was : "Shortlisted", decision: null }) };
}

const DECIDE = { hire: "Offer", hold: "On Hold", no: "Rejected", back: "Shortlisted" };
function decidePatch(a, body, by, today) {
  const to = DECIDE[str(body.how)], why = block(body.why, 1000);
  if (!to) return fail(400, "bad_request", "Choose what to do.");
  if (/^hired$/i.test(str(a.stage))) return fail(409, "done", "This person is already hired.");
  if (body.how === "no" && !why) return fail(400, "bad_request", "Write why, in one sentence. Only HR and the committee see it.");
  return { status: 200, next: Object.assign({}, a, { stage: to }, body.how === "back" ? {} : { decision: { how: body.how, why: why, by: line(by, 120), on: today } }) };
}

/* A new date for the interview, kept the way Recruitment keeps one
   (moveDatedInterview in hr-recruit.js). */
function meetPatch(a, body, by, now) {
  const final = body.final === true, key = final ? "finalInterview" : "initialInterview";
  const at = str(body.at).slice(0, 16), was = a[key] && typeof a[key] === "object" ? a[key] : {};
  if (final && !/^final interview$/i.test(str(a.stage).trim())) return fail(409, "done", "This applicant is not waiting for a final interview.");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at)) return fail(400, "bad_request", "Choose the date and the time.");
  if (Date.parse(at + ":00+08:00") < now.getTime() - 3600000) return fail(400, "bad_request", "That time has passed. Choose a later one.");
  const iv = Object.assign({ interviewer: "", notes: "" }, was, { at: at, status: was.at ? "Rescheduled" : "Scheduled", updatedAt: now.toISOString() });
  if (was.at && was.at !== at) {
    iv.reschedules = (was.reschedules || []).concat([{ from: was.at, to: at, reason: line(body.reason, 200), by: line(by, 120), at: now.toISOString() }]);
    iv.originalAt = was.originalAt || was.at;
  }
  return { status: 200, next: Object.assign({}, a, { [key]: iv }, !final && /^(|applied|screening|shortlisted|on hold|written exam)$/i.test(str(a.stage).trim()) ? { stage: "Interview" } : {}) };
}

/* One opinion for each member; a new one takes the place of their old one. */
function sayPatch(a, body, who, now) {
  if (OPINIONS.indexOf(str(body.say)) < 0) return fail(400, "bad_request", "Choose one of the three.");
  const id = sayer(who);
  return { status: 200, next: Object.assign({}, a, { committee: (a.committee || []).filter(function (x) { return x && x.id !== id; }).concat([{ id: id, by: line(who.name, 120), say: body.say, note: block(body.note, 1000), at: now.toISOString() }]).slice(-20) }) };
}

/* ---- choices for the one link ---- */

function sittable(x) { return x && x.kind === "exam" && !x.programme && x.audience !== "staff" && ((x.items || []).length || (x.written || []).length); }
/* index.html gatedRole */
function testNeeded(r) { return !!r && (r.examRequired === true || (r.examRequired !== false && ["Admin", "Accounting", "HR", "Procurement"].indexOf(r.dept) >= 0)); }
function examFor(a, role, exams) {
  const list = exams.filter(sittable);
  const own = ((role || {}).examIds || []).map(function (id) { return list.filter(function (x) { return x.id === id; })[0]; }).filter(function (x) { return x && thinking(x); })[0];
  if (own) return own.id;
  const all = list.filter(thinking), set = all.filter(function (x) { return x.set === "reason"; });
  const forms = (set.length ? set : all.filter(function (x) { return x.form; })).sort(function (x, y) { return str(x.title).localeCompare(str(y.title)); });
  if (!forms.length) return "";
  const kept = all.filter(function (x) { return x.id === a.formId; })[0], took = takenIds(a);
  let h = 0;
  for (const c of str(a.id || a.name)) h = (h * 31 + c.charCodeAt(0)) % 9973;
  if (kept && took.indexOf(kept.id) < 0) return kept.id;
  /* one they have not taken, so a retake is a new test */
  for (let i = 0; i < forms.length; i += 1) { const x = forms[(h + i) % forms.length]; if (took.indexOf(x.id) < 0) return x.id; }
  return forms[h % forms.length].id;
}
/* IQ and aptitude tests; the others are about a job. */
function thinking(x) { return analysis.isReason(str(x.set), x.title); }
function takenIds(a) { return (a.exams || []).map(function (x) { return str((x || {}).examId); }); }
/* The exam written for this job: HR's own choice on the role first, then the
   one whose job names are in the position. The general office exam comes last,
   so "Admin staff / Finance" gets the Finance one. */
function jobExamFor(a, role, exams) {
  const list = exams.filter(sittable).filter(function (x) { return !thinking(x); });
  const own = ((role || {}).examIds || []).map(function (id) { return list.filter(function (x) { return x.id === id; })[0]; }).filter(Boolean)[0];
  if (own) return own;
  const job = (str(a.position) + " | " + str((role || {}).title)).toLowerCase();
  let best = null, size = 0;
  list.forEach(function (x) { (x.fits || []).forEach(function (f) { const t = str(f).toLowerCase(), n = t && job.indexOf(t) >= 0 ? t.length + (x.dept === "Admin" && !/^(hr|human|recruit)/.test(t) ? 0 : 100) : 0; if (n > size) { size = n; best = x; } }); });
  return best;
}
/* The role's own final script, or one that fits; hr-hire.js finalGuide. */
function finalGuide(a, role, all) {
  const list = all.filter(function (x) { return x.kind === "guide" && /\bfinal\b/i.test(str(x.title)) && (x.items || []).length; }), job = str(a.position).toLowerCase();
  const pick = function (f) { return list.filter(f)[0]; };
  return (pick(function (x) { return x.id === (role || {}).finalGuideId; }) || pick(function (x) { return job && str(x.title).toLowerCase().indexOf(job) >= 0; }) || pick(function (x) { return /management|general|all positions/i.test(str(x.title)); }) || hire.FINAL_GUIDE).id;
}
function choicesFor(a, role, all) {
  const name = function (x) { return { id: x.id, title: line(x.title) }; };
  const abc = function (x, y) { return x.title.localeCompare(y.title); };
  const guides = all.filter(function (x) { return x.kind === "guide" && (x.items || []).length; });
  const can = all.filter(sittable), timed = function (x) { return { id: x.id, title: line(x.title) + (Number(x.timeMin) ? " (" + Number(x.timeMin) + " min)" : "") }; }, job = jobExamFor(a, role, all), took = takenIds(a);
  const test = role ? (a.examWaived ? "waived" : testNeeded(role) ? "needed" : "no") : "", did = function (is) { return can.some(function (x) { return thinking(x) === is && took.indexOf(x.id) >= 0; }); };
  const doneIq = did(true), doneJob = job ? took.indexOf(job.id) >= 0 : did(false);
  return { iqs: can.filter(thinking).map(timed).sort(abc), jobs: can.filter(function (x) { return !thinking(x); }).map(timed).sort(abc), iq: examFor(a, role, all), job: job ? job.id : "", doneIq: doneIq, doneJob: doneJob,
    /* site jobs get the job exam alone */
    tickIq: !doneIq && test !== "waived" && (job && job.set === "job" ? job.iq !== false : test === "needed"), tickJob: !!job && !doneJob && test !== "waived", guides: guides.map(name).sort(abc), guide: page.guideFor(a, role || {}, guides), test: test };
}

module.exports = { CLOSE, NOBODY, noBackgroundPatch, closePatch, reopenPatch, NEXT, OPINIONS, PAPERS, attachPatch, backgroundPatch, fileRef, refilePatch, sayer, uploaded, meetOf, SOURCES, STAGES, STEPS, TILES, choicesFor, decidePatch, editPatch, finalGuide, keep, meetPatch, newPass, noPapersPatch, placeOf, readPass, recPatch, oncePerPerson, hiredText, rowOf, sayPatch, stamp, twins };
