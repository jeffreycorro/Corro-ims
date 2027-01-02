"use strict";

/**
 * The finished paper of a hiring link, drawn from the stored row: what HR
 * opens from the applicant or the 201 file, and prints only if somebody asks
 * for paper. No scripts, everything escaped.
 */

const hire = require("./hire");
const exam = require("./exam-analysis");

function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}
function text(v) { return esc(v).replace(/\n/g, "<br>"); }
function stamp(iso) {
  const d = new Date(iso);
  if (!iso || isNaN(d.getTime())) return "";
  return d.toLocaleString("en-PH", { timeZone: "Asia/Manila", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
}
function rows(list) {
  return "<table>" + list.filter(function (r) { return r[1] !== "" && r[1] != null; }).map(function (r) {
    return "<tr><th>" + esc(r[0]) + "</th><td>" + text(r[1]) + "</td></tr>";
  }).join("") + "</table>";
}
function fileHref(path) { return "/.netlify/functions/files?path=" + encodeURIComponent(path); }
function files(uploads) {
  const keys = Object.keys(uploads || {}).filter(function (k) { return uploads[k].length; });
  if (!keys.length) return "";
  return "<h2>Files sent</h2><ul>" + keys.map(function (k) {
    return uploads[k].map(function (f) { return "<li>" + esc(hire.UPLOADS[k] || k) + ': <a href="' + esc(fileHref(f.path)) + '" target="_blank" rel="noopener noreferrer">' + esc(f.name) + "</a></li>"; }).join("");
  }).join("") + "</ul>";
}
function grid(head, list) {
  if (!list.length) return "";
  return '<table class="g"><tr>' + head.map(function (h) { return "<td><b>" + esc(h) + "</b></td>"; }).join("") + "</tr>"
    + list.map(function (r) { return "<tr>" + r.map(function (c) { return "<td>" + text(c) + "</td>"; }).join("") + "</tr>"; }).join("") + "</table>";
}
function signed(row, what) {
  const r = row.result || {};
  return '<div class="sig"><img alt="Signature" src="' + esc(r.signature) + '"><b>' + esc(r.signedName) + "</b><span>" + esc(what) + "</span><span>Signed "
    + esc(stamp(row.done_at)) + (r.via === "interview view" ? ", signed in to the HR portal as " + esc(r.signedInAs) : r.via === "in person" ? ", in person" : r.via === "staff site" ? ", signed in on the staff site" : ", on their own link") + "</span></div>";
}

const LABEL = {
  mobile: "Mobile", email: "Email", address: "Address", position: "Position applied for", expected: "Expected pay", available: "Can start",
  sites: "Willing to be assigned to any site", education: "Education", skills: "Skills, licenses and trainings", languages: "Languages", birthdate: "Birth date", sex: "Sex", civil: "Civil status",
  landmark: "Directions and landmarks to the house", emergName: "Emergency contact", emergRel: "Relationship", emergNo: "Emergency number",
  sssNo: "SSS No.", philhealthNo: "PhilHealth No.", pagibigNo: "Pag-IBIG No.", tinNo: "TIN",
};
function formRows(form, keys) { return rows(keys.map(function (k) { return [LABEL[k], form[k]]; })); }

/* The initial analysis, above the answers. */
function reading(x) {
  if (!x || !x.areas.length) return "";
  const ul = function (t, l) { return l.length ? "<h3>" + esc(t) + "</h3><ul>" + l.map(function (v) { return "<li>" + v + "</li>"; }).join("") + "</ul>" : ""; };
  const two = function (v) { return "<b>" + esc(v.area) + ".</b> " + esc(v.q || v.t); };
  return '<h2>Initial analysis</h2><p class="lead">' + esc(x.headline) + "</p>" + '<table class="skills">' + x.areas.map(function (a) {
    return "<tr><th>" + esc(a.name) + (a.use ? "<small>" + esc(a.use) + "</small>" : "") + '</th><td><span class="meter"><i class="' + a.level.toLowerCase() + '" style="width:' + a.pct + '%"></i></span></td><td class="n">' + a.right + " of " + a.total + "<small>" + a.level + "</small></td></tr>";
  }).join("") + "</table>" + ul("Strong points", x.strengths.map(esc)) + ul("Needs attention", x.gaps.concat(x.watch).map(esc)) + ul("How they took the test", x.how.map(esc))
    + ul("Ask in the interview", x.ask.map(two)) + ul("Training, if hired or already with us", x.train.map(two))
    + "<p><small>Strong is 80% and up, Good 60%, Fair 40%, Weak below that. Worked out from the answers by fixed rules. Each skill has only a few questions, so use it to guide the interview and not to decide alone. It is not an IQ number.</small></p>";
}

function body(row, photo) {
  const r = row.result || {};
  const p = row.payload || {};
  if (row.kind === "apply") {
    const f = r.form;
    return (photo ? '<img class="face" alt="Photo of the applicant" src="' + esc(photo) + '">' : "") + "<h1>Bio-data and application for employment</h1>" + rows([["Name", [f.lastName + ",", f.firstName, f.middleName].filter(Boolean).join(" ")]])
      + formRows(f, ["position", "mobile", "email", "address", "expected", "available", "sites", "education", "skills", "languages"])
      + (f.work.length ? "<h2>Work history</h2>" + grid(["Company", "Position", "From", "To", "Reason for leaving"], f.work.map(function (w) { return [w.company, w.position, w.from, w.to, w.reason]; })) : "")
      + (f.refs.length ? "<h2>References</h2>" + grid(["Name", "Relationship", "Mobile"], f.refs.map(function (w) { return [w.name, w.relation, w.mobile]; })) : "")
      + files(r.uploads) + "<h2>Data privacy consent</h2><p>" + esc(r.privacy.text) + "</p><p>I accept this notice. What I wrote on this form is true and complete.</p>" + signed(row, "Applicant");
  }
  if (row.kind === "exam") {
    const right = r.answers || {};
    return "<h1>Written examination</h1>" + rows([["Candidate", row.person_name], ["Examination", p.examTitle + (p.form ? " (Form " + p.form + ")" : "")], ["Started", stamp(row.started_at)],
      ["Time taken", r.minutes + " of " + p.minutes + " minutes" + (r.timedOut ? " (time ran out)" : "")], ["Taken", r.via === "in person" ? "At the office" : r.via === "staff site" ? "Signed in on the staff site" : "On their own link"],
      ["Score", r.score == null ? "Waiting for HR to mark the typed answers" : r.score + " out of " + r.max + (r.score >= r.passing ? " (passed)" : " (below the passing mark)")], ["Passing mark", String(r.passing)], ["Typed answers marked by", r.markedBy || ""]])
      + reading(exam.analyse(row))
      + (p.items.length ? "<h2>Multiple choice</h2>" + grid(["No.", "Question", "Answer given", "Correct answer"], p.items.map(function (it, i) {
        const why = (p.why || [])[i] ? "\n" + p.why[i] : "";
        return [String(i + 1), it.q, right[i] == null ? "No answer" : (right[i] === it.a ? "✓ " : "✗ ") + it.opts[right[i]], it.opts[it.a] + why];
      })) : "")
      + (r.written.length ? "<h2>Typed answers</h2>" + grid(["No.", "Question", "Answer given", "Mark"], r.written.map(function (w, i) {
        return [String(i + 1), w.q, w.a || "No answer", (w.mark == null ? "Not marked" : w.mark) + " / " + w.pts];
      })) : "")
      + (r.privacy ? "<h2>Data privacy consent</h2><p>" + esc(r.privacy.text) + "</p><p>Accepted by the candidate before starting.</p>" : "");
  }
  if (row.kind === "read") {
    const z = r.quiz;
    return "<h1>" + (p.sign ? "Read and signed" : "Training finished") + "</h1>" + rows([["Employee", row.person_name], ["Employee no.", p.empNo], ["Position", p.position], ["Document", row.title], ["Version", p.version], ["Batch", row.round], ["Finished", stamp(row.done_at)], ["Quiz", z ? z.right + " of " + z.max + " right (needed " + z.passing + ")" : ""]])
      + (p.path ? '<p><a href="' + esc(fileHref(p.path)) + '" target="_blank" rel="noopener noreferrer">Open the document as it was read</a><br><small>File fingerprint (SHA-256): ' + esc(p.sha256) + "</small></p>" : p.link ? "<p>Link: " + esc(p.link) + "</p>" : "")
      + (z ? "<h2>Quiz</h2>" + grid(["No.", "Question", "Answer given"], z.items.map(function (it, i) { return [String(i + 1), it.q, (it.ok ? "✓ " : "✗ ") + it.given]; })) : "")
      + (p.sign ? "<p>I have read this document, I understand it, and I will follow it.</p>" + signed(row, "Employee") : "<p>The employee confirmed that they read or watched it.</p>");
  }
  if (row.kind === "interview") {
    return "<h1>Interview evaluation</h1>" + rows([["Applicant", row.person_name], ["Position", p.position], ["Interview", r.type || p.type], ["Script", p.guideTitle], ["Date", stamp(row.done_at)]])
      + grid(["No.", "Question", "What they said", "Rating"], r.answers.map(function (a, i) { return [String(i + 1), a.q, a.a, a.r ? a.r + " / 5" : ""]; }))
      + rows([["Overall rating", r.overall + " / 5"], ["Recommendation", r.verdict], ["Decision", hire.GO[r.go] || ""], ["Remarks", r.notes], ["Recording", (r.audio || []).length ? r.audio.length + (r.audio.length === 1 ? " part" : " parts") + ". The applicant agreed to be recorded, " + stamp(r.recordingAgreed) : r.audioGone ? "Deleted by " + r.audioGone.by + ", " + stamp(r.audioGone.at) : ""]]) + signed(row, "Interviewer");
  }
  const f = r.form;
  return "<h1>Onboarding record</h1>" + rows([["Employee", row.person_name], ["Employee no.", p.empNo], ["Position", p.position]])
    + formRows(f, ["birthdate", "sex", "civil", "mobile", "email", "address", "landmark", "emergName", "emergRel", "emergNo", "sssNo", "philhealthNo", "pagibigNo", "tinNo"])
    + (r.docs.length ? "<h2>Read and accepted</h2><ul>" + r.docs.map(function (d) {
      return '<li><a href="' + esc(fileHref(d.path)) + '" target="_blank" rel="noopener noreferrer">' + esc(d.title) + "</a>" + (d.version ? ", version " + esc(d.version) : "") + '<br><small>File fingerprint (SHA-256): ' + esc(d.sha256) + "</small></li>";
    }).join("") + "</ul><p>I have read each document above, I understand it, and I will follow it.</p>" : "")
    + (r.ppe.length ? "<h2>PPE and items received</h2><ul>" + r.ppe.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul><p>I received these items and will take care of them.</p>" : "")
    + files(r.uploads) + "<h2>Data privacy consent</h2><p>" + esc(r.privacy.text) + "</p><p>I accept this notice.</p>" + signed(row, "Employee");
}

function recordHtml(row, photo) {
  return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>' + esc(row.person_name + " - " + row.title) + "</title><style>"
    + "body{margin:0;background:#eef1f5;color:#1d2430;font:14px/1.45 Arial,sans-serif}main{max-width:800px;margin:16px auto;background:#fff;padding:28px 32px}header{border-bottom:2px solid #1f2a3c;padding-bottom:8px;font-weight:700}h1{font-size:20px;margin:16px 0 10px}h2{font-size:14px;margin:20px 0 6px}"
    + "table{width:100%;border-collapse:collapse;margin:6px 0}th{width:34%;text-align:left;font-weight:600}th,td{border:1px solid #cfd5de;padding:6px 8px;vertical-align:top;overflow-wrap:anywhere}tr{break-inside:avoid}h3{font-size:13px;margin:14px 0 4px}ul{margin:4px 0;padding-left:20px}.lead{font-size:16px;font-weight:700;margin:6px 0 12px}.skills th{width:46%}.skills small{display:block;font-weight:400}.skills .n{width:74px;text-align:right;white-space:nowrap}.meter{display:block;height:12px;background:#e6eaf0;border-radius:6px;overflow:hidden;margin-top:4px;-webkit-print-color-adjust:exact;print-color-adjust:exact}.meter i{display:block;height:100%;background:#1f5fa8}.meter .fair{background:#b7791f}.meter .weak{background:#b3382c}small{color:#5d6675;overflow-wrap:anywhere}"
    + ".face{float:right;width:120px;height:120px;object-fit:cover;border:1px solid #cfd5de;margin:0 0 10px 14px}table{clear:right}.sig{margin-top:26px;width:300px;break-inside:avoid}.sig img{display:block;max-height:70px;max-width:280px}.sig b{display:block;border-top:1px solid #1d2430;padding-top:4px}.sig span{display:block;font-size:12px;color:#5d6675}footer{margin-top:24px;font-size:11px;color:#5d6675}"
    + "@media (max-width:600px){main{margin:0;padding:16px}}@page{size:A4;margin:14mm}@media print{body{background:#fff}main{margin:0;padding:0;max-width:none}}</style></head><body><main><header>CORRO CONSTRUCTION DEVELOPMENT AND TRADE CORPORATION</header>"
    + body(row, photo) + "<footer>Electronic record " + esc(row.id) + ". Finished " + esc(stamp(row.done_at)) + " Manila time." + (row.ip ? " IP " + esc(row.ip) + "." : "") + "</footer></main></body></html>";
}

module.exports = { recordHtml };
