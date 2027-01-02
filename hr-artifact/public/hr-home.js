/**
 * HR's day, at the top of the Dashboard (2026-12-30).
 *
 * Six numbers and the lists behind them: interviews, applicants, people
 * starting, missing 201 papers, leave and payroll. The findings and headcount
 * that index.html draws stay below, under "201 records".
 *
 * It only reads what the portal has already loaded and never saves (renewing
 * a contract is hr-renew.js). No rate,
 * pay or cash advance amount is shown here, and what waits behind the
 * Approver's password is a count only.
 *
 * Loaded by claude-shim.js. It wraps viewDash, so index.html is not changed.
 */
/* global S, leaveType */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof window !== "undefined" && window && window.document) {
    window.hrHome = api;
    var go = function () { try { api.attach(window); } catch (e) { /* the old dashboard still draws */ } };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
    else go();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var OPEN_STAGES = ["Applied", "Screening", "Shortlisted", "On Hold", "Written Exam", "Interview", "Background Check", "Final Interview", "Offer"];
  var NEW_HIRE_DAYS = 90; /* the same window as the Onboarding page */
  var SHOW = 6;

  function str(v) { return v == null ? "" : String(v); }
  function esc(s) {
    return str(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; });
  }
  function vals(o) { return Object.keys(o || {}).map(function (k) { return o[k]; }).filter(Boolean); }
  function iso(v) { var m = str(v).match(/^\d{4}-\d{2}-\d{2}/); return m ? m[0] : ""; }
  function addDays(d, n) { var t = new Date(d + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
  function dow(d) { return new Date(d + "T00:00:00Z").getUTCDay(); }
  function nice(d) {
    return iso(d) ? new Date(iso(d) + "T00:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }) : "";
  }
  function short(d) { return iso(d) ? new Date(iso(d) + "T00:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" }) : ""; }
  function clock(at) {
    var m = str(at).match(/[T ](\d{2}):(\d{2})/);
    return m ? (+m[1] % 12 || 12) + ":" + m[2] + (+m[1] < 12 ? " AM" : " PM") : "";
  }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many || one + "s"); }
  function by(f) { return function (a, b) { var x = f(a), y = f(b); return x < y ? -1 : x > y ? 1 : 0; }; }
  function todayManila() { return new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); }

  function stageOf(a) { var s = str(a.stage).trim(); return !s ? "Applied" : s === "For Final Interview" ? "Final Interview" : s; }
  function yes(v) { return v === true || /^(1|true|yes)$/i.test(str(v).trim()); }
  function gone(a) { return yes(a.removed) || yes(a.deleted) || yes(a.archived) || !!iso(a.removedOn || a.removedAt || a.archivedOn || a.archivedAt); }

  /* ---- the numbers ---- */

  function hiring(S, today) {
    var open = vals(S.applicants).filter(function (a) { return !gone(a) && OPEN_STAGES.indexOf(stageOf(a)) >= 0; });
    var out = { open: open.length, stages: [], fresh: 0, today: [], next: [], noResult: [], failed: [], noFile: [] };
    var week = addDays(today, 7);
    OPEN_STAGES.forEach(function (s) {
      var n = open.filter(function (a) { return stageOf(a) === s; }).length;
      if (n) out.stages.push({ stage: s, n: n });
    });
    out.fresh = open.filter(function (a) { var d = iso(a.appliedOn); return d && d > addDays(today, -7) && d <= today; }).length;
    open.forEach(function (a) {
      var iv = a.initialInterview;
      if (!iv || typeof iv !== "object") return;
      var day = iso(iv.at || iv.when || iv.date), s = str(iv.status).trim().toLowerCase();
      var row = { id: a.id, name: str(a.name) || "(no name)", position: str(a.position), day: day, at: str(iv.at || iv.when), who: str(iv.interviewer) };
      /* still at Interview: a later stage already says how it went */
      if (s === "failed") { if (stageOf(a) === "Interview") out.failed.push(row); return; }
      if (!day || (s && s !== "scheduled" && s !== "rescheduled")) return;
      if (day === today) out.today.push(row);
      else if (day > today) { if (day <= week) out.next.push(row); }
      else if (stageOf(a) === "Interview") out.noResult.push(row);
    });
    out.today.sort(by(function (r) { return r.at; }));
    out.next.sort(by(function (r) { return r.at || r.day; }));
    out.noResult.sort(by(function (r) { return r.day; })).reverse();
    vals(S.applicants).forEach(function (a) {
      if (!gone(a) && stageOf(a) === "Hired" && !(a.hiredEmpId && S.employees[a.hiredEmpId])) out.noFile.push({ id: a.id, name: str(a.name) || "(no name)", position: str(a.position) });
    });
    return out;
  }

  /* Everyone active, not only atWork(): that leaves out a number the August
     reports did not name until HR confirms the person, which is every new hire. */
  function starting(emps, today, h) {
    return emps.map(function (e) {
      var d = [iso(e.dateHired), iso(e.rehireDate)].sort().pop();
      if (!d || d < addDays(today, -NEW_HIRE_DAYS)) return null;
      var ob = h.obProgress(e);
      return { id: e.id, name: str(e.name), position: str(e.position), day: d, soon: d > today, pct: ob.pct, done: ob.done, need: ob.need, missing: h.compliance(e).missing.length };
    }).filter(Boolean).filter(function (r) { return r.soon || r.pct < 100 || r.missing; }).sort(by(function (r) { return r.day; })).reverse();
  }

  function papers(emps, h) {
    var docs = {}, people = 0, total = 0;
    emps.forEach(function (e) {
      var m = h.compliance(e).missing;
      if (m.length) people += 1;
      total += m.length;
      m.forEach(function (x) { (docs[x.k] = docs[x.k] || { name: x.n, n: 0 }).n += 1; });
    });
    return { people: people, total: total, of: emps.length, top: vals(docs).sort(function (a, b) { return b.n - a.n; }).slice(0, SHOW) };
  }

  function contracts(emps, h) {
    return emps.map(function (e) {
      var c = h.contractState(e);
      var r = h.renewal ? h.renewal(e, c) : null;
      return ["expired", "expiring", "lapsed"].indexOf(c.k) >= 0 || (c.k === "prob" && c.sev === "warn") ? { id: e.id, name: str(e.name), label: c.label, sev: c.sev, days: c.days, renewal: r } : null;
    }).filter(Boolean).sort(function (a, b) { return a.days - b.days; });
  }

  function leave(S, today, h) {
    var out = { check: [], approval: 0, away: [], next: [] };
    vals(S.leaves).forEach(function (l) {
      var e = (S.employees || {})[l.empId] || {}, from = iso(l.from), to = iso(l.to) || from;
      var row = { id: l.id, no: str(l.no), empId: l.empId, name: str(e.name) || "Name not set", type: l.type ? h.leaveName(l.type) : "Type not set", from: from, to: to, late: !!from && from <= today };
      if (l.status === "Filed" || l.status === "For signature") out.check.push(row);
      else if (l.status === "For approval") { if (!l.pdfIncludesSignature) out.approval += 1; }
      else if ((l.status === "Approved" || l.status === "Availed") && from) {
        if (from <= today && to >= today) out.away.push(row);
        else if (from > today && from <= addDays(today, 7)) out.next.push(row);
      }
    });
    out.check.sort(by(function (r) { return r.from; }));
    out.away.sort(by(function (r) { return r.to; }));
    out.next.sort(by(function (r) { return r.from; }));
    return out;
  }

  /* The period open today and the one that closed before it, for each payroll.
     A closed one is listed until it is approved. */
  function payroll(S, today, h) {
    var rows = [];
    [["weekly", "Weekly, site"], ["semi", "Semi-monthly, office"]].forEach(function (k) {
      var now = h.payPeriod(k[0], today), last = h.payPeriod(k[0], addDays(now.from, -1));
      [last, now].forEach(function (p) {
        var closed = p.to < today, run = h.payRunGet(k[0], p.from, p.to), st = run ? h.payRunStatusOf(run) : "none", pay = h.payRelease(k[0], p);
        if (closed && st === "approved") return;
        rows.push({ kind: k[0], name: k[1], from: p.from, to: p.to, release: pay, closed: closed, closesToday: p.to === today, status: st, late: st !== "approved" && !!pay && pay < today });
      });
    });
    rows.sort(by(function (r) { return r.release; }));
    /* working days in the periods still open or unpaid, up to yesterday */
    var have = {}, missing = [];
    vals(S.daily).forEach(function (r) { have[iso(r.date)] = 1; });
    var d = rows.length ? rows.map(function (r) { return r.from; }).sort()[0] : today;
    for (; d < today; d = addDays(d, 1)) if (dow(d) !== 0 && !have[d]) missing.push(d);
    var next = rows.filter(function (r) { return r.status !== "approved"; })[0] || null;
    return { rows: rows, missing: missing, next: next };
  }

  function build(S, today, h) {
    var links = (h.hireLinks || []).filter(function (l) { return l.status === "Done" && !l.filedAt; });
    var appr = {};
    (h.approverItems || []).forEach(function (r) { appr[r.kind] = (appr[r.kind] || 0) + 1; });
    return {
      today: today,
      hiring: hiring(S, today),
      starting: starting(h.active || h.emps, today, h),
      papers: papers(h.emps, h),
      contracts: contracts(h.emps, h), notary: h.notary || [],
      leave: leave(S, today, h),
      payroll: payroll(S, today, h),
      signed: links.filter(function (l) { return l.kind === "onboard"; }).length,
      toMark: links.filter(function (l) { return l.toMark; }).length,
      siteReports: h.siteReports || 0,
      go: h.go || [],
      approver: appr,
      approverTotal: (h.approverItems || []).length,
    };
  }

  /* ---- drawing ---- */

  var RUN = {
    none: { t: "Not started", s: "mut" },
    draft: { t: "Being prepared", s: "warn" },
    submitted: { t: "Waiting for approval", s: "acc" },
    approved: { t: "Approved", s: "ok" },
  };
  var APPR = { leave: "Leave", contract: "Contracts", doc: "COE and notices", ca: "Cash advances", rfd: "Disbursement" };
  var CSS = ".hd-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}"
    + "button.hd-t{text-align:left;font:inherit;color:inherit;cursor:pointer;width:100%}button.hd-t:hover{border-color:var(--ink3)}button.hd-t .k{font-size:12.5px;font-weight:600;color:var(--ink)}button.hd-t .sub{font-family:var(--f-ui);font-size:11.5px;color:var(--ink2);line-height:1.35}"
    + ".hd-cols{columns:330px;column-gap:12px;margin-top:14px}.hd-cols>.card{break-inside:avoid;margin-bottom:12px}"
    + ".hd-l{font-size:11.5px;font-weight:600;color:var(--ink2);padding:11px 15px 3px}"
    + "button.hd-r{display:flex;gap:10px;align-items:center;width:100%;text-align:left;font:inherit;color:inherit;background:none;border:0;border-top:1px solid var(--line);padding:8px 15px;min-height:44px;cursor:pointer}button.hd-r:hover{background:var(--surface2)}"
    + ".hd-l+button.hd-r{border-top:0}.hd-r .m{flex:1;min-width:0}.hd-r .m b{display:block;font-weight:600;font-size:13px;overflow-wrap:anywhere}.hd-r .m span{display:block;font-size:11.5px;color:var(--ink2);line-height:1.35}.hd-r .pill{flex:none}"
    + ".hd-none{padding:12px 15px;font-size:12.5px;color:var(--ink2)}.hd-more{padding:4px 15px 10px}"
    + ".hd-s{display:grid;grid-template-columns:112px 1fr 34px;gap:8px;align-items:center;padding:3px 15px;font-size:12px}.hd-s i{display:block;height:8px;border-radius:2px;background:var(--accent)}.hd-s span:last-child{text-align:right;font-variant-numeric:tabular-nums}"
    + "@media print{.hd-more{display:none}}";

  function to(view, extra) {
    var o = extra || {};
    return ' data-hd="' + esc(view) + '"' + Object.keys(o).map(function (k) { return " data-hd-" + k + '="' + esc(o[k]) + '"'; }).join("");
  }
  function tile(v, k, sub, sev, link) { return '<button type="button" class="tile hd-t ' + (sev || "") + '"' + link + '><div class="v">' + esc(v) + '</div><div class="k">' + esc(k) + '</div><div class="sub">' + esc(sub) + "</div></button>"; }
  function pill(s, t) { return '<span class="pill ' + s + '">' + esc(t) + "</span>"; }
  function row(link, name, sub, tag) { return '<button type="button" class="hd-r"' + link + '><span class="m"><b>' + esc(name) + "</b><span>" + esc(sub) + "</span></span>" + (tag || "") + "</button>"; }
  function label(t) { return '<div class="hd-l">' + esc(t) + "</div>"; }
  function more(n, link, what) { return n > 0 ? '<div class="hd-more"><button type="button" class="btn sm"' + link + ">" + esc(n + " more " + what) + "</button></div>" : ""; }
  function none(t) { return '<div class="hd-none">' + esc(t) + "</div>"; }
  function card(title, link, open, body) {
    return '<div class="card"><div class="card-h"><h3>' + esc(title) + '</h3><div class="sp"><button type="button" class="btn sm"' + link + ">" + esc(open) + "</button></div></div>" + body + "</div>";
  }
  function dates(a, b) { return short(a) + (b && b !== a ? " to " + short(b) : ""); }
  function list(rows, draw, max, link, what) { return rows.slice(0, max).map(draw).join("") + more(rows.length - max, link, what); }

  function hiringCard(m) {
    var g = m.hiring, max = Math.max.apply(null, g.stages.map(function (s) { return s.n; }).concat([1])), h = "";
    var app = function (tag) { return function (r) { return row(to("recruit", { app: r.id }), r.name, [r.position, r.who && "with " + r.who].filter(Boolean).join(" · ") || "Position not set", tag(r)); }; };
    h += label("Interviews today") + (g.today.length ? list(g.today, app(function (r) { return pill("acc", clock(r.at) || "Time not set"); }), SHOW, to("recruit"), "today") : none("No interview today."));
    if (g.next.length) h += label("Next 7 days") + list(g.next, app(function (r) { return pill("mut", nice(r.day) + (clock(r.at) ? ", " + clock(r.at) : "")); }), SHOW, to("recruit"), "this week");
    if (g.noFile.length) h += label("Marked hired, with no 201 file yet") + list(g.noFile, app(function () { return pill("warn", "Add the 201"); }), 4, to("recruit"), "hired");
    if (g.noResult.length) h += label("Interview date passed, no result typed") + list(g.noResult, app(function (r) { return pill("warn", short(r.day)); }), 4, to("recruit"), "with no result");
    if (g.failed.length) h += '<div class="hd-none">' + esc(plural(g.failed.length, "applicant") + " marked Failed " + (g.failed.length === 1 ? "is" : "are") + " still at the Interview stage. Move them to Rejected so the list stays true.") + "</div>";
    if (m.toMark) h += row(to("hiring"), plural(m.toMark, "exam") + " to mark", "Typed answers are waiting", pill("warn", "Mark"));
    if (g.stages.length) h += label("Where the " + g.open + " open applicants are") + g.stages.map(function (s) {
      return '<div class="hd-s"><span>' + esc(s.stage) + '</span><i style="width:' + Math.max(2, Math.round(s.n / max * 100)) + '%"></i><span>' + s.n + "</span></div>";
    }).join("") + '<div style="height:10px"></div>';
    return card("Hiring", to("recruit"), "Recruitment", h);
  }
  /* Somebody said go: HR brings the person in (hr-hire.js, boardModal). */
  function goCard(m) {
    if (!m.go.length) return "";
    return card("Go signal: start the onboarding", to("hiring"), "Paperless Hiring", m.go.map(function (r) {
      return row(' data-hh="board" data-ref="' + esc(r.id) + '"', r.name, [r.position, r.go].filter(Boolean).join(" · "), pill(r.k === "sign" ? "mut" : "warn", r.k === "sign" ? "Waiting for the new hire" : r.t));
    }).join(""));
  }
  function startCard(m) {
    var h = m.signed ? row(to("hiring"), plural(m.signed, "signed onboarding", "signed onboardings") + " to check", "Check it, then it files to the 201", pill("warn", "Check")) : "";
    h += m.starting.length ? label("Started in the last " + NEW_HIRE_DAYS + " days, or starting soon") + list(m.starting, function (r) {
      return row(to("employees", { emp: r.id, tab: "onboard" }), r.name, [r.position || "Position not set", (r.soon ? "starts " : "started ") + short(r.day), r.missing ? plural(r.missing, "paper") + " missing" : "papers complete"].join(" · "),
        pill(r.soon ? "acc" : r.pct >= 100 ? "ok" : "warn", "Onboarding " + r.done + "/" + r.need));
    }, SHOW, to("onboarding"), "new people") : m.signed ? "" : none("Nobody new with onboarding or papers left to finish.");
    return card("People starting", to("onboarding"), "Onboarding", h);
  }
  function payCard(m) {
    var p = m.payroll, h = p.rows.map(function (r) {
      var s = RUN[r.status], when = r.closed ? "closed " + short(r.to) : r.closesToday ? "closes today" : "closes " + short(r.to);
      return row(to("payrun", { kind: r.kind, from: r.from }), r.name + ": " + dates(r.from, r.to), when + (r.release ? " · pay day " + nice(r.release) : ""),
        r.late ? pill("crit", "Late: " + s.t.toLowerCase()) : !r.closed && !r.closesToday && r.status === "none" ? pill("mut", "Period still open") : pill(r.closed && r.status === "none" ? "warn" : s.s, s.t));
    }).join("");
    if (p.missing.length) h += label("Days with no Daily Manpower report") + list(p.missing, function (d) { return row(to("daily", { day: d }), nice(d), "Payroll reads this day from the report", pill("warn", "No report")); }, SHOW, to("daily"), "days");
    else h += none("Every working day in these periods has a Daily Manpower report.");
    if (m.siteReports) h += row(to("sitereports"), plural(m.siteReports, "site report") + " to accept", "Accepted reports go into Daily Manpower", pill("warn", "Accept"));
    return card("Payroll", to("payrun"), "Payroll Maker", h);
  }
  function leaveCard(m) {
    var l = m.leave, h = "", when = function (r) { return r.type + " · " + (dates(r.from, r.to) || "dates not set"); };
    h += label("To check") + (l.check.length ? list(l.check, function (r) { return row(to("leave", { leave: r.id }), r.name, [r.no, when(r)].filter(Boolean).join(" · "), r.late ? pill("crit", "Already started") : pill("warn", "Check")); }, SHOW, to("leave"), "to check") : none("No leave form waiting for HR."));
    h += label("Away today") + (l.away.length ? list(l.away, function (r) { return row(to("leave", { leave: r.id }), r.name, when(r), pill("acc", "Back after " + short(r.to))); }, SHOW, to("leave"), "away") : none("Nobody is on approved leave today."));
    if (l.next.length) h += label("Away in the next 7 days") + list(l.next, function (r) { return row(to("leave", { leave: r.id }), r.name, when(r), pill("mut", nice(r.from))); }, SHOW, to("leave"), "going");
    return card("Leave", to("leave"), "Leave", h);
  }
  function paperCard(m) {
    var p = m.papers, h = p.top.length ? label("Missing most often, of " + p.of + " people") + p.top.map(function (d) { return row(to("gaps", { gap: "doc" }), d.name, plural(d.n, "person", "people") + " without it"); }).join("") : none("Every 201 file is complete.");
    return card("Missing 201 papers", to("gaps", { gap: "person" }), "By person", h);
  }
  function contractCard(m) {
    var made = m.contracts.filter(function (c) { return c.renewal && c.renewal.doc; }), left = m.contracts.filter(function (c) { return !(c.renewal && c.renewal.doc); });
    var when = function (c) { return c.days == null ? "" : c.days < 0 ? plural(-c.days, "day") + " ago" : c.days === 0 ? "today" : "in " + plural(c.days, "day"); };
    var doc = function (id) { return ' data-renew-doc="' + esc(id) + '"'; }, h = "";
    if (m.notary.length) h += label("Signed, for the notary") + list(m.notary, function (d) { return row(doc(d.id), d.name, "Contract " + d.no, pill("ok", "Print")); }, SHOW, to("contracts"), "for the notary");
    if (made.length) h += label("Renewals being signed") + list(made, function (c) { return row(doc(c.renewal.doc), c.name, "Contract " + c.renewal.no + " · " + c.renewal.label, pill(c.renewal.sev, "QR code")); }, SHOW, to("contracts"), "being signed");
    if (left.length) h += (h ? label("Still to renew") : "") + list(left, function (c) {
      if (c.renewal) return row(' data-renew="' + esc(c.id) + '"', c.name, [c.label, when(c)].filter(Boolean).join(" · "), pill(c.sev, "Renew"));
      return row(to("employees", { emp: c.id }), c.name, when(c), pill(c.sev, c.label));
    }, SHOW, to("contracts"), "contracts");
    return card("Contracts ending", to("contracts"), "Contracts", h || none("No contract or probation ends soon."));
  }
  function approvalCard(m) {
    if (!m.approverTotal) return "";
    return card("Waiting for final approval", to("approver"), "Approver", Object.keys(m.approver).map(function (k) { return row(to("approver"), APPR[k] || k, "Checked by HR, not yet approved", pill("warn", m.approver[k])); }).join(""));
  }

  function html(m) {
    var g = m.hiring, l = m.leave, p = m.payroll, n = p.next, late = p.rows.filter(function (r) { return r.late; }).length;
    var toStart = m.starting.filter(function (r) { return r.soon; }).length;
    var tiles = [
      tile(g.today.length, "Interviews today", g.next.length + " more in 7 days · " + g.noResult.length + " with no result", g.noResult.length ? "warn" : "ok", to("recruit")),
      tile(g.fresh, "New applicants this week", g.open + " open in all", "acc", to("recruit")),
      tile(m.starting.length, "New people to finish", toStart ? toStart + " still to start" : "onboarding or papers left", m.starting.length ? "warn" : "ok", to("onboarding")),
      tile(m.papers.people, "People with missing papers", plural(m.papers.total, "paper") + " to collect", m.papers.people ? "warn" : "ok", to("gaps", { gap: "person" })),
      tile(l.check.length, "Leave forms to check", plural(l.away.length, "person", "people") + " away today", l.check.some(function (r) { return r.late; }) ? "crit" : l.check.length ? "warn" : "ok", to("leave")),
      tile(n && n.release ? short(n.release) : "Ready", late ? "Pay day missed" : "Next pay day", n ? n.name + ": " + RUN[n.status].t.toLowerCase() : "every open payroll is approved", late ? "crit" : n && n.closed ? "warn" : "ok", n ? to("payrun", { kind: n.kind, from: n.from }) : to("payrun")),
    ];
    return "<style>" + CSS + '</style><div class="hd-tiles">' + tiles.join("") + '</div><div class="hd-cols">'
      + goCard(m) + payCard(m) + leaveCard(m) + approvalCard(m) + contractCard(m) + hiringCard(m) + startCard(m) + paperCard(m) + "</div>";
  }

  /* ---- the portal's side ---- */

  function fromPortal(host) {
    var sr = S.ui.sr, leaveName = function (k) { var t = typeof leaveType === "function" ? leaveType(k) : null; return t && t.k === k ? t.n : k; };
    var queue = [];
    try { queue = host.hrApprover.queueItems(S); } catch (e) { queue = []; }
    var rn = host.hrRenew;
    if (rn) rn.refresh(host);
    return build(S, todayManila(), {
      renewal: rn && function (e, c) {
        if (!rn.canRenew(e, c, host.statusIsProjectBased)) return null;
        var d = rn.openFor(S, e.id);
        return d ? Object.assign({ doc: d.id, no: str(d.no) }, rn.progress(d)) : {};
      },
      notary: rn ? rn.forNotary(S).map(function (d) { return { id: d.id, no: str(d.no), name: str((S.employees[d.empId] || {}).name) }; }) : [],
      emps: host.atWork(), active: host.activeEmps(), compliance: host.compliance, obProgress: host.obProgress, contractState: host.contractState,
      payPeriod: host.payPeriod, payRelease: host.payRelease, payRunGet: host.payRunGet, payRunStatusOf: host.payRunStatusOf,
      leaveName: leaveName, approverItems: queue, hireLinks: host.hrHire ? host.hrHire.state.links : [], go: host.hrHire ? host.hrHire.goList() : [],
      siteReports: sr && typeof sr.waitingTotal === "number" ? sr.waitingTotal : 0,
    });
  }

  function open(host, d) {
    if (d.hdGap) S.ui.gapMode = d.hdGap;
    if (d.hdDay) S.ui.dailyDate = d.hdDay;
    if (d.hdKind) { S.ui.payKind = d.hdKind; S.ui.payAnchor = d.hdFrom; S.ui.payFrom = ""; S.ui.payTo = ""; S.ui.paySnapped = 0; }
    host.go(d.hd, d.hdEmp || null, d.hdEmp ? d.hdTab || null : null);
    if (d.hdApp && S.applicants[d.hdApp]) host.appEditor(d.hdApp);
    if (d.hdLeave && S.leaves[d.hdLeave]) host.lvEditor(d.hdLeave);
  }

  function attach(host) {
    if (host.__hrHomeAttached || typeof host.viewDash !== "function") return;
    host.__hrHomeAttached = true;
    var old = host.viewDash;
    host.viewDash = function () {
      var below = old.apply(this, arguments);
      if (typeof S === "undefined" || !S.ready) return below;
      try { return html(fromPortal(host)) + '<div class="sect-h"><h2>201 records</h2><span class="rule"></span></div>' + below; } catch (e) {
        console.error("The HR day could not be drawn:", e);
        return below;
      }
    };
    document.addEventListener("click", function (ev) {
      var t = ev.target.closest && ev.target.closest("[data-hd]");
      if (t) { ev.preventDefault(); open(host, t.dataset); }
    });
    var draw = function () { if (S.ready && S.ui.view === "dash" && !document.querySelector("#modal-root .modal")) host.render(); };
    if (typeof S !== "undefined" && S.ready) draw();
    /* the hiring links arrive after the first drawing */
    var tries = 0, wait = setInterval(function () {
      tries += 1;
      if (typeof S !== "undefined" && S.ready && host.hrHire && host.hrHire.state.loaded) { clearInterval(wait); if (host.hrHire.state.links.length) draw(); } else if (tries > 120) clearInterval(wait);
    }, 1000);
  }

  return { attach: attach, build: build, html: html };
});
