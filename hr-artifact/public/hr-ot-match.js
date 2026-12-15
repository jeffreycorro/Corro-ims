/**
 * OT Reports → Match with phone (build 2026-12-15h).
 *
 * Jeffrey, 15 Dec 2026: "lets add a Time in Time out for overtime. this is
 * their concern so that we can also audit to match the reports", and "for
 * reports for now that are not matching, let Catherine Largo add in the
 * report".
 *
 * One line per person per night: what the Morning OT Report says beside what
 * the phone says (OT in / OT out on corcondev-hr.netlify.app/clock), and
 * whether they agree. Nothing here pays anything. OT is still paid only from
 * a Morning OT Report that both sides signed.
 *
 * Before OT in / OT out existed, crews tapped Time in / Time out a second
 * time, or tapped Time out only when the overtime ended. Those taps are used
 * when there is no OT tap, and are labeled so.
 *
 * Add to report puts a person the report left out on it, through the server
 * (ot-sync add-person): name from the PIN, reason required, the old report
 * backed up, refused when that person's payroll for the date is closed.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.hrOtMatch = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  var MANILA_MS = 8 * 3600 * 1000;
  var DAY = 24 * 60;
  var START_SLACK = 15;   /* OT in this many minutes after the report's start still agrees */
  var EARLY_SLACK = 15;   /* OT out this many minutes before the report's end still agrees */
  var LATE_SLACK = 30;    /* reports count in half hours */
  var EVENING = 15 * 60;  /* a report that starts before 3 PM is daytime overtime (rest day) */
  var SECOND_IN = 17 * 60 + 30;
  var NIGHT_END = 6 * 60; /* a Time out before 6 AM closes the night before */
  var MAX_DAYS = 31;
  var OT_KIND = { ot_in: 1, ot_out: 1 };

  function str(v) { return v == null ? "" : String(v); }
  function esc(s) {
    return str(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function day10(v) { var s = str(v).slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ""; }
  function addDays(d, n) { return new Date(Date.parse(d + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10); }
  function todayManila(now) { return new Date((now ? now.getTime() : Date.now()) + MANILA_MS).toISOString().slice(0, 10); }
  function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
  function siteKey(s) { return str(s).trim().replace(/\s+/g, " ").toLowerCase(); }

  /* "18:00", "6:00 PM" → minutes of the day */
  function minsOf(v) {
    var m = /^\s*(\d{1,2}):(\d{2})\s*([ap])?\.?\s*m?\.?\s*$/i.exec(str(v));
    if (!m) return null;
    var h = Number(m[1]), n = Number(m[2]);
    if (h > 24 || n > 59) return null;
    if (m[3]) { h = h % 12; if (/p/i.test(m[3])) h += 12; }
    return (h % 24) * 60 + n;
  }
  function clock(min) {
    var m = ((Math.round(min) % DAY) + DAY) % DAY, h = Math.floor(m / 60);
    return (h % 12 === 0 ? 12 : h % 12) + ":" + String(m % 60).padStart(2, "0") + " " + (h < 12 ? "AM" : "PM");
  }
  function hhmm(min) {
    var m = ((Math.round(min) % DAY) + DAY) % DAY;
    return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
  }
  function long(min) {
    var m = Math.round(min), h = Math.floor(m / 60), r = m % 60;
    return (h ? h + " h" : "") + (h && r ? " " : "") + (r || !h ? r + " min" : "");
  }

  /* Minutes from midnight (Manila) of `date` to this punch. */
  function punchMin(p, date) {
    var t = Date.parse(str(p && (p.counted_at || p.punched_at)));
    /* whole minutes, cut like the Phone Time Clock: 6:14:40 is 6:14 PM on both */
    return isFinite(t) ? Math.floor((t + MANILA_MS - Date.parse(date + "T00:00:00Z")) / 60000) : null;
  }
  function timesOf(list, kind, date) {
    return (list || []).filter(function (p) { return p && p.kind === kind && p.status !== "Rejected"; })
      .map(function (p) { return punchMin(p, date); })
      .filter(function (m) { return m != null; })
      .sort(function (a, b) { return a - b; });
  }

  /* What the phone shows for one person's overtime on `date`.
     today/next: that person's punches with work_date = date and the day after.
     from: the report's start in minutes, or null when there is no report. */
  function phoneOf(date, today, next, from) {
    var otIn = timesOf(today, "ot_in", date), otOut = timesOf(today, "ot_out", date);
    if (otIn.length || otOut.length) {
      return { source: "ot", in: otIn.length ? otIn[0] : null, out: otOut.length ? otOut[otOut.length - 1] : null };
    }
    var ins = timesOf(today, "in", date), outs = timesOf(today, "out", date);
    /* a Time out after midnight, with no Time in before it that day */
    var nextIns = timesOf(next, "in", date);
    timesOf(next, "out", date).forEach(function (m) {
      if (m < DAY + NIGHT_END && !(nextIns.length && nextIns[0] < m) && (ins.length || outs.length)) outs.push(m);
    });
    if (!ins.length && !outs.length) return null;
    var lastOut = outs.length ? outs[outs.length - 1] : null;
    if (from != null && from < EVENING) return { source: "day", in: ins.length ? ins[0] : null, out: lastOut };
    /* the second Time in of the day */
    var again = null;
    ins.forEach(function (m) {
      if (again != null) return;
      if (outs.length && m > outs[0] && m >= EVENING) again = m;
      /* forgot the Time out, then tapped Time in again for the overtime. A tap
         around 5 PM is the usual slip for Time out, so it does not count. */
      else if (m >= SECOND_IN && ins[0] <= m - 4 * 60) again = m;
    });
    if (from == null) return again == null ? null : { source: "day", in: again, out: lastOut > again ? lastOut : null };
    if (again != null) return { source: "day", in: again, out: lastOut > again ? lastOut : null };
    if (lastOut != null && lastOut <= from) return { source: "day", in: null, out: null, left: lastOut };
    return { source: "day", in: null, out: lastOut };
  }

  /* The report's own times, as minutes from midnight of the OT date. */
  function reportSpan(row) {
    var from = minsOf(row && row.timeFrom), to = minsOf(row && row.timeTo);
    if (from == null || to == null || from === to) return { from: null, to: null };
    return { from: from, to: to <= from ? to + DAY : to };
  }
  function hoursOf(row) {
    var n = Number(row && row.hours);
    if (isFinite(n) && n > 0) return round2(n);
    var s = reportSpan(row);
    return s.from == null ? 0 : round2((s.to - s.from) / 60);
  }

  /* status: match | differs | no_phone | not_on_report | no_ot */
  function judge(rows, phone) {
    var notes = [];
    var did = (rows || []).filter(function (x) { return !(x.report.noOt || x.row.noOt); });
    if (!rows || !rows.length) return phone ? { status: "not_on_report", notes: ["On the phone, but on no OT report"] } : null;
    if (!did.length) {
      if (phone && phone.in != null && phone.out != null) return { status: "differs", notes: ["The report says No OT, the phone shows overtime"] };
      return { status: "no_ot", notes: [] };
    }
    var from = null, to = null, hours = 0;
    did.forEach(function (x) {
      var s = reportSpan(x.row), h = hoursOf(x.row);
      hours = round2(hours + h);
      if (s.from != null) {
        from = from == null ? s.from : Math.min(from, s.from);
        to = to == null ? s.to : Math.max(to, s.to);
        var span = (s.to - s.from) / 60;
        /* an hour less is the meal break of a whole day */
        if (Math.abs(span - h) > 0.5 && Math.abs(span - 1 - h) > 0.5) {
          notes.push("The report's own times do not add up: " + clock(s.from) + " to " + clock(s.to) + " is " + round2(span) + " h, it says " + h + " h");
        }
      }
      if (!(h > 0)) notes.push("The report has no hours for this person");
    });
    if (did.length > 1) notes.push("On " + did.length + " OT reports this night");
    if (!phone) return { status: notes.length ? "differs" : "no_phone", notes: notes.concat(["No tap on the phone that night"]) };
    if (phone.left != null) return { status: notes.length ? "differs" : "no_phone", notes: notes.concat(["Timed out at " + clock(phone.left) + ", before the overtime, and no OT tap"]) };
    if (phone.source === "day" && phone.in == null && phone.out == null) return { status: notes.length ? "differs" : "no_phone", notes: notes.concat(["Only a Time in on the phone, no Time out and no OT tap"]) };
    if (phone.source === "ot" && phone.in == null) notes.push("No OT in on the phone");
    if (phone.out == null) notes.push(phone.source === "ot" ? "No OT out on the phone" : "No Time out on the phone after the overtime started");
    if (from != null && phone.in != null && phone.in > from + START_SLACK) notes.push("Phone in " + clock(phone.in) + ", report starts " + clock(from));
    if (to != null && phone.out != null && phone.out < to - EARLY_SLACK) notes.push("Phone out " + clock(phone.out) + ", report ends " + clock(to) + " (" + long(to - phone.out) + " more than the phone)");
    if (to != null && phone.out != null && phone.out > to + LATE_SLACK) notes.push("Phone out " + clock(phone.out) + ", report ends " + clock(to) + " (" + long(phone.out - to) + " less than the phone)");
    return { status: notes.length ? "differs" : "match", notes: notes };
  }

  function rowsOf(doc) {
    if (typeof root.hrOtRowsOf === "function") return root.hrOtRowsOf(doc);
    return doc && Array.isArray(doc.rows) ? doc.rows.filter(Boolean) : [];
  }

  /* opts: {from, to, punches, reports, names: {empId: name}, siteOf(empId, date)} */
  function build(opts) {
    var byDay = {}, map = {};
    (opts.punches || []).forEach(function (p) {
      var d = day10(p && p.work_date);
      if (!d || !p.emp_id) return;
      var k = d + "|" + p.emp_id;
      (byDay[k] = byDay[k] || []).push(p);
    });
    var slot = function (date, empId) {
      var k = date + "|" + empId;
      if (!map[k]) map[k] = { key: k, date: date, empId: str(empId), name: "", site: "", rows: [] };
      return map[k];
    };
    var inRange = function (d) { return d && d >= opts.from && d <= opts.to; };
    (opts.reports || []).forEach(function (rep) {
      var d = day10(rep && rep.otDate);
      if (!inRange(d)) return;
      rowsOf(rep).forEach(function (row) {
        if (!row || !row.empId) return;
        var e = slot(d, row.empId);
        e.rows.push({ report: rep, row: row });
        e.name = e.name || str(row.name);
        e.site = e.site || str(rep.site);
      });
    });
    Object.keys(byDay).forEach(function (k) {
      var d = k.slice(0, 10), id = k.slice(11);
      if (inRange(d)) { var e = slot(d, id); e.name = e.name || str(byDay[k][0].emp_name); }
    });
    return Object.keys(map).map(function (k) {
      var e = map[k], from = null;
      e.rows.forEach(function (x) {
        var s = reportSpan(x.row);
        if (s.from != null && !(x.report.noOt || x.row.noOt)) from = from == null ? s.from : Math.min(from, s.from);
      });
      e.phone = phoneOf(e.date, byDay[k], byDay[addDays(e.date, 1) + "|" + e.empId], from);
      var j = judge(e.rows, e.phone);
      if (!j) return null;
      e.status = j.status;
      e.notes = j.notes;
      if (opts.names && opts.names[e.empId]) e.name = opts.names[e.empId];
      if (!e.site && typeof opts.siteOf === "function") e.site = str(opts.siteOf(e.empId, e.date));
      e.site = e.site || "Unassigned";
      return e;
    }).filter(Boolean).sort(function (a, b) {
      return b.date.localeCompare(a.date) || a.site.localeCompare(b.site, "en") || a.name.localeCompare(b.name, "en");
    });
  }

  function counts(list) {
    var c = { match: 0, differs: 0, no_phone: 0, not_on_report: 0, no_ot: 0 };
    (list || []).forEach(function (e) { c[e.status] += 1; });
    return c;
  }

  /* What the Add box starts with: the phone's times on the half hour. The
     start goes to the nearest half hour, the end down (5 minutes short of the
     half hour still counts as it). HR can change both. */
  function suggest(phone) {
    var a = phone && phone.in != null ? Math.round(phone.in / 30) * 30 : null;
    var b = phone && phone.out != null ? Math.floor((phone.out + 5) / 30) * 30 : null;
    return { from: a == null ? "" : hhmm(a), to: b == null ? "" : hhmm(b), hours: a != null && b != null && b > a ? round2((b - a) / 60) : "" };
  }

  /* ---- the portal side ---- */
  function store() {
    if (root.__hrOtMatchState) return root.__hrOtMatchState;
    if (typeof S !== "undefined" && S) return S; /* index.html's own store */
    return { employees: {}, otreps: {}, ui: {} };
  }
  function ui() {
    var st = store();
    st.ui = st.ui || {};
    if (!st.ui.otMatch) {
      var t = todayManila();
      st.ui.otMatch = { from: addDays(t, -6), to: t, show: "problems", punches: [], loaded: "", loading: false, error: "" };
    }
    return st.ui.otMatch;
  }
  function toast(msg, kind) { if (typeof root.toast === "function") root.toast(msg, kind); }
  function redraw() {
    var st = store();
    if (st.ui && st.ui.view === "otfile" && st.ui.otFile && st.ui.otFile.tab === "match" && typeof root.render === "function") root.render();
  }
  function post(url, body) {
    return root.fetch(url, {
      method: "POST", credentials: "include", cache: "no-store",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (!res.ok) throw new Error(j.error || "The server did not answer (" + res.status + ").");
        return j;
      });
    });
  }
  function load(force) {
    var u = ui(), key = u.from + "|" + u.to;
    if (!force && (u.loaded === key || u.loading === key)) return Promise.resolve();
    u.loading = key;
    u.error = "";
    return post("/.netlify/functions/time-clock", { action: "list", from: u.from, to: addDays(u.to, 1), photos: false }).then(function (j) {
      if (u.loading !== key) return;
      u.punches = j.rows || [];
      u.loaded = key;
      u.loading = false;
      redraw();
    }).catch(function (err) {
      if (u.loading !== key) return;
      u.loading = false;
      u.loaded = key;
      u.punches = [];
      u.error = err.message;
      redraw();
    });
  }
  function reportList() {
    var all = store().otreps || {};
    return Object.keys(all).map(function (id) { return all[id] && Object.assign({ id: id }, all[id]); }).filter(Boolean);
  }
  function siteOf(empId, date) {
    var st = store(), emp = (st.employees || {})[empId] || {};
    var rec = typeof root.dailyGet === "function" ? root.dailyGet(date) : null;
    var row = rec && rec.rows && rec.rows[empId];
    var s = str((row && row.site) || emp.project);
    return typeof root.paySiteForPin === "function" ? root.paySiteForPin(s) : s;
  }
  function names() {
    var out = {}, emps = store().employees || {};
    Object.keys(emps).forEach(function (id) { if (emps[id] && emps[id].name) out[id] = str(emps[id].name); });
    return out;
  }
  function current() {
    var u = ui();
    return build({ from: u.from, to: u.to, punches: u.punches, reports: reportList(), names: names(), siteOf: siteOf });
  }
  function signed(rep) { return !!(rep && rep.deptSign && rep.deptSign.signed && rep.hrSign && rep.hrSign.signed); }

  var LABEL = {
    match: ["ok", "Matches"],
    differs: ["crit", "Does not match"],
    no_phone: ["warn", "No OT tap"],
    not_on_report: ["crit", "Not on a report"],
    no_ot: ["mut", "No OT"],
  };
  function small(html) { return '<span style="font-size:11.5px;color:var(--ink2)">' + html + "</span>"; }
  function phoneHtml(p) {
    if (!p) return small("nothing");
    if (p.left != null) return small("Time out " + esc(clock(p.left)));
    if (p.in == null && p.out == null) return small("no Time out");
    var next = function (m) { return m != null && m >= DAY ? " " + small("next day") : ""; };
    return "<b>" + esc(p.in == null ? "—" : clock(p.in)) + "</b> to <b>" + esc(p.out == null ? "—" : clock(p.out)) + "</b>" + next(p.out)
      + (p.in != null && p.out != null ? "<br>" + esc(long(p.out - p.in)) : "")
      + (p.source === "day" ? "<br>" + small("from Time in / Time out taps") : "");
  }
  function reportHtml(e) {
    if (!e.rows.length) return small("not on a report");
    return e.rows.map(function (x) {
      var r = x.row, s = reportSpan(r);
      var t = x.report.noOt || r.noOt ? "No OT" : (s.from == null ? "no times" : "<b>" + esc(clock(s.from)) + "</b> to <b>" + esc(clock(s.to)) + "</b>") + "<br>" + hoursOf(r) + " h";
      return "<div>" + t + (signed(x.report) ? "" : ' <span class="pill warn">not signed yet</span>')
        + (r.added ? "<br>" + small("Added by " + esc(str(r.added.by).replace(/\s*<[^>]*>\s*$/, "")) + ": " + esc(r.added.reason)) : "") + "</div>";
    }).join("");
  }
  function actionHtml(e) {
    if (e.status === "not_on_report") return '<button class="btn sm pri" type="button" data-otm-add="' + esc(e.key) + '">Add to report</button>';
    if (e.status === "match" || e.status === "no_ot" && !e.notes.length) return "";
    return e.rows.map(function (x) {
      return signed(x.report) && !(x.report.noOt || x.row.noOt)
        ? '<button class="btn sm" type="button" data-ot-edit="' + esc(x.report.id) + '" data-ot-emp="' + esc(e.empId) + '">Edit OT</button>'
        : '<button class="btn sm" type="button" data-otf-edit="' + esc(x.report.id) + '" data-otf-kind="report">Open report</button>';
    }).join(" ");
  }

  function tabHtml() {
    var u = ui();
    load(false);
    var list = u.loaded ? current() : [];
    var c = counts(list);
    var shown = list.filter(function (e) {
      if (u.show === "all") return true;
      if (u.show === "problems") return e.status === "differs" || e.status === "not_on_report";
      return e.status === u.show;
    });
    var opt = function (v, label) { return '<option value="' + v + '"' + (u.show === v ? " selected" : "") + ">" + label + "</option>"; };
    var h = '<div class="card" style="margin-bottom:14px"><div class="card-h"><h3>Match with phone</h3><span class="lbl">the OT report beside OT in / OT out</span></div><div class="card-b stack">'
      + '<div class="row"><div class="f" style="width:160px"><label>From</label><input type="date" data-otm-from value="' + esc(u.from) + '"></div>'
      + '<div class="f" style="width:160px"><label>To</label><input type="date" data-otm-to value="' + esc(u.to) + '" max="' + esc(todayManila()) + '"></div>'
      + '<div class="f" style="width:260px"><label>Show</label><select data-otm-show>'
      + opt("problems", "Does not match (" + (c.differs + c.not_on_report) + ")") + opt("no_phone", "No OT tap (" + c.no_phone + ")")
      + opt("match", "Matches (" + c.match + ")") + opt("all", "All (" + list.length + ")") + "</select></div>"
      + '<button class="btn" type="button" data-otm-refresh>Refresh</button>'
      + '<button class="btn pri" type="button" data-otm-new>Add a person to a report</button></div>'
      + '<div class="note">A start up to ' + START_SLACK + " minutes after the report, an end up to " + EARLY_SLACK + " minutes before it or " + LATE_SLACK + " minutes after it, still matches. "
      + "The phone is for checking only. Overtime is paid from the signed Morning OT Report.</div></div></div>";
    if (u.loading && !u.loaded) return h + '<div class="card"><div class="card-b">Loading the phone taps…</div></div>';
    if (u.error) return h + '<div class="card"><div class="card-b"><div class="note" style="border-left-color:var(--crit)">The phone taps did not load: ' + esc(u.error) + "</div></div></div>";
    if (!shown.length) return h + '<div class="card"><div class="card-b">' + (list.length ? "Nothing to show for this choice." : "No overtime in these dates.") + "</div></div>";
    var groups = {}, order = [];
    shown.forEach(function (e) { var k = e.date + "|" + e.site; if (!groups[k]) { groups[k] = []; order.push(k); } groups[k].push(e); });
    order.forEach(function (k) {
      h += '<div class="card" style="margin-bottom:14px"><div class="card-h"><h3>' + esc(k.slice(11)) + '</h3><span class="lbl">night of ' + esc(k.slice(0, 10)) + "</span></div>"
        + '<div class="tw"><table><thead><tr><th>Name</th><th>OT report</th><th>Phone</th><th>Result</th><th></th></tr></thead><tbody>'
        + groups[k].map(function (e) {
          var l = LABEL[e.status];
          return '<tr><td class="nm">' + esc(e.name || e.empId) + "</td><td>" + reportHtml(e) + "</td><td>" + phoneHtml(e.phone) + "</td>"
            + '<td><span class="pill ' + l[0] + '">' + l[1] + "</span>" + (e.notes.length ? '<div style="margin-top:4px;max-width:340px">' + e.notes.map(esc).join("<br>") + "</div>" : "") + "</td>"
            + '<td style="white-space:nowrap">' + actionHtml(e) + "</td></tr>";
        }).join("") + "</tbody></table></div></div>";
    });
    return h;
  }

  /* ---- Add to report ---- */
  function reportsOn(date) {
    return reportList().filter(function (r) { return day10(r.otDate) === date; })
      .sort(function (a, b) { return str(a.site).localeCompare(str(b.site), "en"); });
  }
  function sameSite(a, b) {
    if (root.hrOtSync && typeof root.hrOtSync.sitesMatch === "function" && root.hrOtSync.sitesMatch(a, b)) return true;
    return siteKey(a) === siteKey(b);
  }
  function reportOptions(date, site) {
    var list = reportsOn(date);
    var pick = list.filter(function (r) { return sameSite(r.site, site); })[0];
    return '<option value="">' + (list.length ? "— choose the report —" : "— no OT report for this date —") + "</option>"
      + list.map(function (r) {
        return '<option value="' + esc(r.id) + '"' + (pick && pick.id === r.id ? " selected" : "") + ">" + esc(str(r.site) + " · " + str(r.deptHead || "no name") + " · " + rowsOf(r).length + " people" + (signed(r) ? "" : " · not signed yet")) + "</option>";
      }).join("")
      + '<option value="new">New OT report…</option>';
  }
  function openAdd(e) {
    if (typeof root.openModal !== "function") return;
    var u = ui();
    /* a report is written the morning after, so last night is the usual one */
    var last = addDays(todayManila(), -1);
    var date = e ? e.date : u.to < last ? u.to : last;
    var s = suggest(e && e.phone);
    var emps = store().employees || {};
    var people = (typeof root.hrOtActiveRoster === "function" ? root.hrOtActiveRoster({ S: store() }) : Object.keys(emps).map(function (id) { return emps[id]; }))
      .filter(function (p) { return p && p.id && p.name; }).sort(function (a, b) { return str(a.name).localeCompare(str(b.name), "en"); });
    var phoneText = e && e.phone ? (e.phone.source === "ot" ? "OT in " : "in ") + (e.phone.in == null ? "—" : clock(e.phone.in)) + ", " + (e.phone.source === "ot" ? "OT out " : "out ") + (e.phone.out == null ? "—" : clock(e.phone.out)) : "";
    root.openModal({
      title: e ? "Add " + e.name + " to an OT report" : "Add a person to an OT report",
      wide: true,
      body: '<div class="stack">'
        + (phoneText ? '<div class="note">Phone that night: <b>' + esc(phoneText) + "</b>. The times below start from it. Change them if needed.</div>" : "")
        + '<div class="row"><div class="f" style="width:170px"><label>Night of</label><input id="otm-date" type="date" value="' + esc(date) + '" max="' + esc(todayManila()) + '"' + (e ? " disabled" : "") + "></div>"
        + '<div class="f" style="width:300px"><label>Person</label><select id="otm-emp"' + (e ? " disabled" : "") + '><option value="">— choose —</option>'
        + people.map(function (p) { return '<option value="' + esc(p.id) + '"' + (e && e.empId === p.id ? " selected" : "") + ">" + esc(p.name) + "</option>"; }).join("")
        + (e && !people.some(function (p) { return p.id === e.empId; }) ? '<option value="' + esc(e.empId) + '" selected>' + esc(e.name) + "</option>" : "") + "</select></div></div>"
        + '<div class="f"><label>OT report</label><select id="otm-rep">' + reportOptions(date, e ? e.site : "") + "</select></div>"
        + '<div class="row"><div class="f" style="width:150px"><label>OT start</label><input id="otm-from" type="time" value="' + esc(s.from) + '"></div>'
        + '<div class="f" style="width:150px"><label>OT end</label><input id="otm-to" type="time" value="' + esc(s.to) + '"></div>'
        + '<div class="f" style="width:120px"><label>Hours</label><input id="otm-hours" type="number" min="0" step="0.5" value="' + esc(s.hours) + '"></div></div>'
        + '<div class="f"><label>Work done</label><input id="otm-desc" placeholder="Required"></div>'
        + '<div class="f"><label>Why they were not on the report</label><input id="otm-why" placeholder="Required. It stays on the report with your name."></div>'
        + '<div class="note">On a report that is already signed, these hours go to Daily Manpower and count for pay. The signatures stay as they are.</div>'
        + '<div class="note" id="otm-err" style="border-left-color:var(--crit)" hidden></div></div>',
      foot: '<button class="btn" type="button" id="otm-cancel">Cancel</button><button class="btn pri" type="button" id="otm-save">Add to report</button>',
    });
    var $ = function (id) { return root.document.getElementById(id); };
    var fail = function (m) { var el = $("otm-err"); if (el) { el.hidden = !m; el.textContent = m || ""; } };
    var hours = function () {
      var a = minsOf($("otm-from").value), b = minsOf($("otm-to").value);
      if (a == null || b == null || a === b) return;
      $("otm-hours").value = round2(((b <= a ? b + DAY : b) - a) / 60);
    };
    $("otm-from").onchange = hours;
    $("otm-to").onchange = hours;
    var refill = function () {
      var d = day10($("otm-date").value), id = $("otm-emp").value;
      $("otm-rep").innerHTML = reportOptions(d, id ? siteOf(id, d) : "");
    };
    $("otm-date").onchange = refill;
    if (!e) $("otm-emp").onchange = refill;
    $("otm-cancel").onclick = function () { root.closeModal(); };
    $("otm-save").onclick = function () {
      var d = day10($("otm-date").value), empId = $("otm-emp").value, rep = $("otm-rep").value;
      if (!d) return fail("Choose the night.");
      if (!empId) return fail("Choose the person.");
      if (!rep) return fail("Choose the OT report.");
      if (rep === "new") {
        var typed = { empId: empId, hours: $("otm-hours").value, timeFrom: $("otm-from").value, timeTo: $("otm-to").value, noOt: false, task: "", reason: "", description: $("otm-desc").value, notInPlanReason: $("otm-why").value };
        root.closeModal();
        if (root.hrOtFiling && typeof root.hrOtFiling.openNew === "function") {
          root.hrOtFiling.openNew("report", {
            otDate: d, site: siteOf(empId, d),
            rows: [typed],
          });
        }
        return;
      }
      fail("");
      var btn = $("otm-save");
      btn.disabled = true;
      return post("/.netlify/functions/ot-sync", {
        op: "add-person", reportId: rep, empId: empId,
        timeFrom: $("otm-from").value, timeTo: $("otm-to").value, hours: $("otm-hours").value,
        description: $("otm-desc").value, reason: $("otm-why").value,
        phone: e && e.phone ? { in: e.phone.in == null ? "" : clock(e.phone.in), out: e.phone.out == null ? "" : clock(e.phone.out) } : null,
      }).then(function (j) {
        var st = store();
        st.otreps = st.otreps || {};
        if (j.report) st.otreps[rep] = Object.assign({ id: rep }, j.report);
        (j.manpower || []).forEach(function (p) { if (typeof root.applyOtFields === "function") root.applyOtFields(j.date, p.empId, p); });
        root.closeModal();
        var text = (j.row && j.row.name) + " is on the report: " + (j.row && j.row.hours) + " h.";
        if (j.syncError) toast(text + " Daily Manpower was not updated: " + j.syncError, "err");
        else if (!j.counts) toast(text + " The report is not signed yet, so the hours do not count for pay.", "ok");
        else if ((j.missing || []).length) toast(text + " Daily Manpower for that day is not started yet.", "ok");
        else if (!(j.manpower || []).length) toast(text + " They are not on Daily Manpower that day, so the hours are not there yet.", "err");
        else toast(text + " Daily Manpower is updated.", "ok");
        redraw();
      }).catch(function (err) {
        btn.disabled = false;
        fail(err.message);
      });
    };
  }

  function setRange(from, to) {
    var u = ui();
    var a = day10(from) || u.from, b = day10(to) || u.to;
    if (b < a) { if (from) b = a; else a = b; }
    if (addDays(a, MAX_DAYS - 1) < b) { if (from) b = addDays(a, MAX_DAYS - 1); else a = addDays(b, -(MAX_DAYS - 1)); }
    u.from = a;
    u.to = b;
    u.loaded = "";
    redraw();
  }
  function bind() {
    var doc = root.document;
    if (!doc || root.__hrOtMatchBound) return;
    root.__hrOtMatchBound = true;
    doc.addEventListener("click", function (ev) {
      var t = ev.target && ev.target.closest ? ev.target.closest("[data-otm-add],[data-otm-new],[data-otm-refresh]") : null;
      if (!t) return;
      if (t.hasAttribute("data-otm-refresh")) { ui().loaded = ""; redraw(); return; }
      if (t.hasAttribute("data-otm-new")) { openAdd(null); return; }
      var key = t.getAttribute("data-otm-add");
      var hit = current().filter(function (e) { return e.key === key; })[0];
      if (hit) openAdd(hit);
    });
    doc.addEventListener("change", function (ev) {
      var t = ev.target;
      if (!t || !t.hasAttribute) return;
      if (t.hasAttribute("data-otm-from")) setRange(t.value, "");
      else if (t.hasAttribute("data-otm-to")) setRange("", t.value);
      else if (t.hasAttribute("data-otm-show")) { ui().show = t.value; redraw(); }
    });
  }
  bind();

  return {
    build: build, clock: clock, counts: counts, judge: judge, minsOf: minsOf, phoneOf: phoneOf,
    reportSpan: reportSpan, suggest: suggest, tabHtml: tabHtml, openAdd: openAdd,
  };
});
