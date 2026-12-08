/**
 * Site Reports — HR's screen for the morning and afternoon site reports
 * (build 2026-12-08l).
 *
 * Jeffrey, 8 Dec 2026: "how about filing of morning and afternoon report ...
 * QR also to make it easier for them where they can attach photos ... and hr
 * collates and makes the final reports". One person per site (the CORCONDEV
 * Office included) files from corcondev-hr.netlify.app/report: who is at the
 * site, the work done and photos (netlify/functions/site-report.js).
 *
 * This screen shows each site's morning and afternoon report for a day, side
 * by side, with the photos, and what Accept would change on Daily Manpower:
 *   - ticked here: "Has not yet arrived" (or nothing) becomes Present;
 *   - not ticked: Present or "Has not yet arrived" becomes Absent (Present
 *     is the day's default, so the report is the evidence);
 *   - anything HR set more precisely (late, undertime, half day, leave,
 *     holiday) is kept, and where the report disagrees HR sees both and
 *     picks; a person the report puts on another site is shown the same way.
 * Accept writes through dailySave (index.html), so it lands in the day's
 * edit log like any HR edit, and refuses a day Daily Manpower has not
 * started. Nothing reaches Daily Manpower until HR accepts.
 *
 * HR also prints the day's site report (every site's reports, names and
 * photos) and the A4 QR poster for /report.
 *
 * Loaded by claude-shim.js. Does not rewrite the artifact.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.hrSiteReport = api;
  if (typeof window !== "undefined" && window && window.document) {
    window.hrSiteReport = api;
    var go = function () {
      try { api.attach(window); } catch (e) { /* the portal keeps working without it */ }
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
    else go();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var API = "/.netlify/functions/site-report";
  /* A printed poster must point at the live site, whatever screen printed it. */
  var LIVE_REPORT = "https://corcondev-hr.netlify.app/report";
  var VIEW = "sitereports";
  var MANILA_MS = 8 * 3600 * 1000;
  var PART_LABEL = { am: "Morning", pm: "Afternoon" };
  var PRESENT_OK = /^(present|present\/late|undertime|half day)$/i;
  var PENDING = /^(has not yet arrived)?$/i;
  var AWAY_OK = /^(absent|leave|leave with pay|rest day|regular holiday|special holiday)$/i;

  function str(v) { return v == null ? "" : String(v); }
  function esc(s) {
    return str(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function siteKey(name) { return str(name).trim().replace(/\s+/g, " ").toLowerCase(); }
  function todayManila(now) {
    return new Date((now ? now.getTime() : Date.now()) + MANILA_MS).toISOString().slice(0, 10);
  }
  function addDays(date, n) {
    var t = Date.parse(date + "T00:00:00Z");
    return new Date(t + n * 86400000).toISOString().slice(0, 10);
  }
  function clockOf(iso) {
    var t = Date.parse(str(iso));
    if (!isFinite(t)) return "";
    var d = new Date(t + MANILA_MS);
    var h = d.getUTCHours(), m = d.getUTCMinutes();
    return (h % 12 === 0 ? 12 : h % 12) + ":" + (m < 10 ? "0" : "") + m + " " + (h < 12 ? "AM" : "PM");
  }
  function longDate(date) {
    var t = Date.parse(date + "T00:00:00Z");
    if (!isFinite(t)) return date;
    var d = new Date(t);
    var days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    var months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    return days[d.getUTCDay()] + ", " + months[d.getUTCMonth()] + " " + d.getUTCDate() + ", " + d.getUTCFullYear();
  }
  function timeOf(r) { return str(r && (r.counted_at || r.submitted_at)); }

  /* ---- reports → one line per site and day ---- */
  function groupReports(rows) {
    var by = {};
    (rows || []).forEach(function (r) {
      if (!r || !r.site || !r.work_date) return;
      var key = str(r.work_date).slice(0, 10) + "|" + siteKey(r.site);
      var g = by[key] || (by[key] = { key: key, date: str(r.work_date).slice(0, 10), site: str(r.site), reports: [] });
      g.reports.push(r);
    });
    return Object.keys(by).map(function (k) {
      var g = by[k];
      g.reports.sort(function (a, b) { return timeOf(a).localeCompare(timeOf(b)); });
      var live = g.reports.filter(function (r) { return r.status !== "Rejected"; });
      ["am", "pm"].forEach(function (p) {
        var mine = live.filter(function (r) { return r.part === p; });
        g[p] = mine.length ? mine[mine.length - 1] : null; /* the latest counts */
        g[p + "Count"] = mine.length;
      });
      g.waiting = live.filter(function (r) { return r.status === "New"; });
      g.status = g.waiting.length ? "New" : live.some(function (r) { return r.status === "Accepted"; }) ? "Accepted" : "Rejected";
      return g;
    }).sort(function (a, b) { return b.date.localeCompare(a.date) || a.site.localeCompare(b.site); });
  }

  /* Everyone on the site's reports that day: here in the morning, the
     afternoon, or both. null = not on that report (or no report). */
  function peopleOf(g) {
    var by = {};
    var order = [];
    ["am", "pm"].forEach(function (p) {
      var r = g[p];
      ((r && r.people) || []).forEach(function (x) {
        if (!x || !x.empId) return;
        if (!by[x.empId]) { by[x.empId] = { empId: x.empId, name: str(x.name), am: null, pm: null }; order.push(x.empId); }
        by[x.empId][p] = x.present === true;
      });
    });
    return order.map(function (id) {
      var p = by[id];
      p.here = p.am === true || p.pm === true;
      return p;
    }).sort(function (a, b) { return a.name.localeCompare(b.name); });
  }

  /* What Accept writes on Daily Manpower. dmOf(empId) → {onDay, s, site}. */
  function planAccept(g, dmOf, choice) {
    var ch = choice || {};
    var out = { set: {}, conflicts: [], notOnDay: [], changes: [], kept: [] };
    peopleOf(g).forEach(function (p) {
      var dm = (dmOf && dmOf(p.empId)) || { onDay: false };
      if (!dm.onDay) { out.notOnDay.push(p.name); return; }
      var have = str(dm.s).trim();
      var set = {};
      var push = function (f, from, to) {
        var c = { empId: p.empId, name: p.name, f: f, have: from, report: to };
        out.conflicts.push(c);
        if (ch[p.empId + ":" + f] === "report") set[f] = to;
        else out.kept.push(c);
      };
      if (p.here) {
        if (PENDING.test(have)) set.s = "Present";
        else if (!PRESENT_OK.test(have)) push("s", have, "Present");
        var at = str(dm.site).trim();
        if (!at) set.site = g.site;
        else if (siteKey(at) !== siteKey(g.site)) push("site", at, g.site);
      } else {
        if (PENDING.test(have) || /^present$/i.test(have)) set.s = "Absent";
        else if (!AWAY_OK.test(have)) push("s", have, "Absent");
      }
      if (Object.keys(set).length) {
        out.set[p.empId] = set;
        out.changes.push({ empId: p.empId, name: p.name, text: (set.s ? (have || "blank") + " → " + set.s : "") + (set.s && set.site ? "; " : "") + (set.site ? "site → " + set.site : "") });
      }
    });
    return out;
  }

  function flagsFor(g, ctx) {
    var c = ctx || {};
    var out = [];
    ["am", "pm"].forEach(function (p) {
      var r = g[p];
      var label = PART_LABEL[p];
      if (!r) {
        if (p === "am" || g.date < (c.today || "") || (c.hour != null && c.hour >= 17)) out.push({ k: "missing", level: "warn", text: label + " report not filed" });
        return;
      }
      if (g[p + "Count"] > 1) out.push({ k: "repeat", level: "info", text: label + " filed " + g[p + "Count"] + " times — the latest is used" });
      if (r.offline) out.push({ k: "offline", level: "info", text: label + ": no signal — made " + clockOf(r.counted_at) + ", sent " + clockOf(r.submitted_at) });
      var chk = str(r.clock_check);
      if (chk === "changed" || chk === "moved_back" || chk === "future") out.push({ k: "clock_changed", level: "bad", text: label + ": the phone's clock looks changed — check the time" });
      else if (chk === "no_sync" || chk === "too_old") out.push({ k: "clock_unchecked", level: "warn", text: label + ": the time is the phone's own clock" });
      var m = Number(r.site_m), rad = Number(r.site_radius_m);
      if (r.site_m != null && isFinite(m) && isFinite(rad) && m > rad) out.push({ k: "away", level: "warn", text: label + ": filed " + (m >= 1000 ? (m / 1000).toFixed(1) + " km" : Math.round(m) + " m") + " from the site pin" });
    });
    peopleOf(g).forEach(function (p) {
      if (p.am === true && p.pm === false) out.push({ k: "left", level: "warn", text: p.name + ": here in the morning, not in the afternoon" });
      if (p.am === false && p.pm === true) out.push({ k: "late", level: "info", text: p.name + ": came in the afternoon" });
    });
    return out;
  }

  /* ---- the portal side ---- */
  function bindStore(host) {
    var a = host && host.hrApprover;
    if (a && typeof a.bindStore === "function") return a.bindStore(host);
    if (host && host.__hrS) return host.__hrS;
    try {
      var s = host.document.createElement("script");
      s.textContent = "window.__hrS=S;";
      (host.document.documentElement || host.document.head).appendChild(s);
      if (s.parentNode) s.parentNode.removeChild(s);
    } catch (e) { /* not in the portal */ }
    return (host && host.__hrS) || {};
  }
  function state(S) {
    S.ui = S.ui || {};
    if (!S.ui.sr) S.ui.sr = { date: "", rows: [], photos: {}, loadedFor: "", loading: false, error: "", show: "waiting", choice: {} };
    return S.ui.sr;
  }
  function toast(host, msg, kind) {
    if (host && typeof host.toast === "function") host.toast(msg, kind);
  }
  function rerender(host) {
    var S = bindStore(host);
    if (S.ui && S.ui.view === VIEW && typeof host.render === "function") host.render();
    else if (typeof host.renderNav === "function") host.renderNav();
  }
  function api(body) {
    return fetch(API, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      credentials: "same-origin",
      cache: "no-store",
      body: JSON.stringify(body),
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (!res.ok) throw new Error(j.error || "Site reports did not answer (" + res.status + ").");
        return j;
      });
    });
  }
  function load(host, date) {
    var S = bindStore(host);
    var sr = state(S);
    sr.date = date;
    sr.loading = true;
    sr.error = "";
    rerender(host);
    return api({ action: "list", from: date, to: date }).then(function (j) {
      if (sr.date !== date) return;
      sr.rows = j.rows || [];
      sr.photos = j.photos || {};
      sr.loadedFor = date;
      sr.loading = false;
      rerender(host);
    }).catch(function (err) {
      if (sr.date !== date) return;
      sr.loading = false;
      sr.error = err.message;
      rerender(host);
    });
  }

  /* Daily Manpower as it stands for one person that day. */
  function dmReader(host, S, date) {
    var rec = typeof host.dailyGet === "function" ? host.dailyGet(date) : null;
    return {
      rec: rec,
      of: function (empId) {
        var emp = (S.employees || {})[empId] || null;
        if (!rec || !emp) return { onDay: false, exists: !!rec };
        var raw = rec.rows ? rec.rows[empId] : null;
        var shown = raw;
        try { if (typeof host.dailyRow === "function") shown = host.dailyRow(rec, emp); } catch (e) { /* raw row */ }
        var site = raw && raw.site;
        try { if (!site && typeof host.dailySiteOf === "function") site = host.dailySiteOf(rec, emp); } catch (e) { /* none */ }
        return { onDay: !!raw, exists: true, s: str(shown && shown.s), site: str(site) };
      },
    };
  }
  function groupsFor(host, S, sr) {
    var hour = new Date(Date.now() + MANILA_MS).getUTCHours();
    return groupReports(sr.rows).map(function (g) {
      var dm = dmReader(host, S, g.date);
      g.dmExists = !!dm.rec;
      g.dmOf = dm.of;
      g.plan = planAccept(g, dm.of, sr.choice);
      g.flags = flagsFor(g, { today: todayManila(), hour: hour });
      return g;
    });
  }

  function flagHtml(f) {
    var cls = f.level === "bad" ? "crit" : f.level === "warn" ? "warn" : "mut";
    return '<span class="pill ' + cls + '" style="white-space:normal;margin:2px 4px 2px 0;display:inline-block">' + esc(f.text) + "</span>";
  }
  function reportCell(r, photos, part) {
    if (!r) return '<div class="lbl">' + esc(PART_LABEL[part]) + " report not filed</div>";
    var here = (r.people || []).filter(function (p) { return p.present; }).length;
    var shots = (r.photo_paths || []).map(function (p, i) {
      var u = photos[p];
      return u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener" title="Photo ' + (i + 1) + '"><img src="' + esc(u) + '" alt="" style="width:74px;height:74px;object-fit:cover;border-radius:6px;border:1px solid var(--line,#ddd)"></a>' : "";
    }).join(" ");
    return '<div><b>' + esc(PART_LABEL[part]) + "</b> · " + esc(clockOf(r.counted_at || r.submitted_at))
      + (r.offline ? ' <span class="lbl">(no signal, sent ' + esc(clockOf(r.submitted_at)) + ")</span>" : "")
      + '<br><span class="lbl">by ' + esc(r.filer_name) + "</span></div>"
      + '<div style="margin:4px 0"><b>' + here + "</b> here · " + ((r.people || []).length - here) + " not here</div>"
      + (r.work_done ? '<div style="white-space:pre-wrap;margin:4px 0">' + esc(r.work_done) + "</div>" : '<div class="lbl">No work notes.</div>')
      + '<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:6px">' + (shots || '<span class="lbl">no photos</span>') + "</div>";
  }
  function mark(v) { return v === true ? '<span class="pill ok">here</span>' : v === false ? '<span class="pill warn">not here</span>' : '<span class="lbl">—</span>'; }

  function siteCard(host, S, sr, g) {
    var people = peopleOf(g);
    var conflictsBy = {};
    g.plan.conflicts.forEach(function (c) { (conflictsBy[c.empId] = conflictsBy[c.empId] || []).push(c); });
    var changeBy = {};
    g.plan.changes.forEach(function (c) { changeBy[c.empId] = c.text; });
    var rows = people.map(function (p) {
      var dm = g.dmOf(p.empId);
      var cs = (conflictsBy[p.empId] || []).map(function (c) {
        var pick = sr.choice[p.empId + ":" + c.f] === "report";
        return '<div style="margin-top:4px"><select data-sr-choice="' + esc(p.empId + ":" + c.f) + '">'
          + '<option value="keep"' + (pick ? "" : " selected") + ">Keep " + esc(c.f === "site" ? "site " + c.have : c.have || "blank") + "</option>"
          + '<option value="report"' + (pick ? " selected" : "") + ">Use the report: " + esc(c.f === "site" ? "site " + c.report : c.report) + "</option></select></div>";
      }).join("");
      return "<tr><td class=\"nm\">" + esc(p.name) + "</td><td>" + mark(p.am) + "</td><td>" + mark(p.pm) + "</td>"
        + "<td>" + (dm.onDay ? esc(dm.s || "—") + '<br><span class="lbl">' + esc(dm.site || "") + "</span>" : '<span class="lbl">' + (g.dmExists ? "not on the day" : "day not started") + "</span>") + "</td>"
        + "<td>" + (g.status === "New" ? (changeBy[p.empId] ? "<b>" + esc(changeBy[p.empId]) + "</b>" : cs ? "" : '<span class="lbl">no change</span>') + cs : '<span class="lbl">—</span>') + "</td></tr>";
    }).join("");
    var actions = "";
    if (g.status === "New") {
      actions = '<button class="btn sm pri" data-sr-accept="' + esc(g.key) + '">Accept — fill Daily Manpower</button> '
        + '<button class="btn sm" data-sr-reject="' + esc(g.key) + '">Reject</button>';
    } else if (g.status === "Rejected") {
      actions = '<button class="btn sm" data-sr-reopen="' + esc(g.key) + '">Reopen</button>';
    } else {
      var last = g.reports.filter(function (r) { return r.status === "Accepted"; }).pop();
      actions = '<span class="lbl">Accepted' + (last && last.decided_by ? " by " + esc(last.decided_by) : "") + "</span>";
    }
    return '<div class="card" style="margin-bottom:14px"><div class="card-h"><h3>' + esc(g.site) + "</h3>"
      + '<span class="pill ' + (g.status === "New" ? "warn" : g.status === "Accepted" ? "ok" : "mut") + '">' + esc(g.status === "New" ? "waiting" : g.status.toLowerCase()) + "</span>"
      + '<div style="margin-left:auto">' + actions + "</div></div><div class=\"card-b\">"
      + '<div style="display:grid;grid-template-columns:1fr 1fr;gap:14px">'
      + '<div style="border:1px solid var(--line,#ddd);border-radius:8px;padding:10px">' + reportCell(g.am, sr.photos, "am") + "</div>"
      + '<div style="border:1px solid var(--line,#ddd);border-radius:8px;padding:10px">' + reportCell(g.pm, sr.photos, "pm") + "</div></div>"
      + (g.flags.length ? '<div style="margin-top:8px">' + g.flags.map(flagHtml).join("") + "</div>" : "")
      + (g.plan.notOnDay.length && g.dmExists ? '<div class="lbl" style="margin-top:6px">Not on Daily Manpower that day (Accept skips them): ' + esc(g.plan.notOnDay.join(", ")) + "</div>" : "")
      + '<div class="tbl-wrap" style="margin-top:10px"><table class="tbl"><thead><tr><th>Name</th><th>Morning</th><th>Afternoon</th><th>Daily Manpower now</th><th>On Accept</th></tr></thead><tbody>'
      + rows + "</tbody></table></div></div></div>";
  }

  function viewHtml(host, S) {
    var sr = state(S);
    var date = sr.date || todayManila();
    var qr = host.hrQr;
    var link = reportLink(host);
    var qrBox = qr && typeof qr.svg === "function" ? qr.svg(link, { px: 132, title: "QR code: " + link }) : "";
    var h = '<div class="card" style="margin-bottom:14px"><div class="card-h"><h3>Site Reports</h3><span class="sub">morning and afternoon, from the sites</span></div><div class="card-b">'
      + '<div class="note" style="margin-bottom:10px">One person per site (the office too) opens <b>' + esc(link) + "</b> on their phone, picks the site and their name, ticks who is at the site, writes the work done and adds photos — once in the morning and once in the afternoon. "
      + "<b>Nothing reaches Daily Manpower until you Accept.</b> Accept marks the people not ticked Absent and the ones ticked Present where the day still has the default; anything you set yourself (late, undertime, half day, leave) is kept, and where the report disagrees you pick. Print the day's site report for the file.</div>"
      + '<div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">' + (qrBox ? '<div style="width:132px">' + qrBox + "</div>" : "")
      + '<div><button class="btn sm" data-sr-copy="' + esc(link) + '">Copy the site report link</button> <a class="btn sm" href="' + esc(link) + '" target="_blank" rel="noopener">Open it</a>'
      + '<div style="margin-top:8px"><button class="btn sm pri" data-sr-poster>Print the QR poster</button> <button class="btn sm" data-sr-print>Print the day\'s site report</button></div></div></div>'
      + '<div style="display:flex;gap:8px;align-items:center;margin-top:12px;flex-wrap:wrap"><button class="btn sm" data-sr-day="-1">◀</button><input type="date" data-sr-date value="' + esc(date) + '" max="' + esc(todayManila()) + '"><button class="btn sm" data-sr-day="1"' + (date >= todayManila() ? " disabled" : "") + ">▶</button>"
      + '<select data-sr-show><option value="waiting"' + (sr.show !== "all" ? " selected" : "") + '>Waiting</option><option value="all"' + (sr.show === "all" ? " selected" : "") + ">All</option></select>"
      + '<button class="btn sm" data-sr-refresh>Refresh</button></div></div></div>';
    if (sr.error) return h + '<div class="card"><div class="card-b" style="color:var(--err,#a33)">' + esc(sr.error) + "</div></div>";
    if (sr.loading && sr.loadedFor !== date) return h + '<div class="card"><div class="card-b">Loading…</div></div>';
    var groups = groupsFor(host, S, sr).filter(function (g) { return sr.show === "all" || g.status === "New"; });
    if (!groups.length) return h + '<div class="card"><div class="card-b">' + (sr.show === "all" ? "No site reports for " + esc(longDate(date)) + "." : "Nothing waiting for " + esc(longDate(date)) + ".") + "</div></div>";
    groups.forEach(function (g) { h += siteCard(host, S, sr, g); });
    return h;
  }

  /* ---- the day's site report, printed ---- */
  function printHtml(groups, photos, date, head) {
    var list = groups.filter(function (g) { return g.status !== "Rejected"; });
    var body = (head || "")
      + '<div style="font-family:Arial,sans-serif;color:#000">'
      + '<div style="text-align:center;font-weight:800;font-size:15pt;margin:4mm 0 1mm">DAILY SITE REPORT</div>'
      + '<div style="text-align:center;font-size:10.5pt;margin-bottom:4mm">' + esc(longDate(date)) + " · " + list.length + " site" + (list.length === 1 ? "" : "s") + "</div>";
    if (!list.length) body += '<div style="text-align:center;font-size:10pt">No site reports for this day.</div>';
    list.forEach(function (g) {
      var people = peopleOf(g);
      var here = people.filter(function (p) { return p.here; });
      var away = people.filter(function (p) { return !p.here; });
      body += '<div style="border:1px solid #000;margin:0 0 4mm;page-break-inside:avoid;break-inside:avoid">'
        + '<div style="background:#e8e8e8;padding:1.5mm 3mm;font-weight:700;font-size:11pt;border-bottom:1px solid #000">' + esc(g.site)
        + '<span style="float:right;font-weight:400;font-size:9pt">' + here.length + " here · " + away.length + " not here" + (g.status === "Accepted" ? " · accepted by HR" : "") + "</span></div>"
        + '<table style="width:100%;border-collapse:collapse;font-size:9pt;table-layout:fixed"><tr>';
      ["am", "pm"].forEach(function (p) {
        var r = g[p];
        body += '<td style="vertical-align:top;padding:2mm 3mm;border-right:' + (p === "am" ? "1px solid #000" : "0") + '">'
          + "<b>" + esc(PART_LABEL[p]) + "</b>"
          + (r ? " · " + esc(clockOf(r.counted_at || r.submitted_at)) + " · by " + esc(r.filer_name)
            + (r.work_done ? '<div style="white-space:pre-wrap;margin-top:1mm">' + esc(r.work_done) + "</div>" : "")
            : ' <i>not filed</i>')
          + "</td>";
      });
      body += "</tr></table>"
        + '<div style="padding:1.5mm 3mm;border-top:1px solid #000;font-size:9pt"><b>Here:</b> ' + (here.length ? esc(here.map(function (p) { return p.name + (p.am === true && p.pm === false ? " (morning only)" : p.am === false && p.pm === true ? " (afternoon only)" : ""); }).join("; ")) : "—")
        + (away.length ? '<br><b>Not here:</b> ' + esc(away.map(function (p) { return p.name; }).join("; ")) : "") + "</div>";
      var shots = [];
      ["am", "pm"].forEach(function (p) { ((g[p] && g[p].photo_paths) || []).forEach(function (path) { if (photos[path]) shots.push(photos[path]); }); });
      if (shots.length) {
        body += '<div style="padding:1.5mm 3mm;border-top:1px solid #000;display:flex;flex-wrap:wrap;gap:1.5mm">'
          + shots.map(function (u) { return '<img src="' + esc(u) + '" alt="" style="width:43mm;height:32mm;object-fit:cover;border:1px solid #999">'; }).join("")
          + "</div>";
      }
      body += "</div>";
    });
    body += '<table style="width:100%;margin-top:8mm;font-size:9.5pt;border-collapse:collapse"><tr>'
      + '<td style="width:50%;padding-right:10mm">Prepared by:<div style="border-bottom:1px solid #000;height:9mm"></div><div style="text-align:center">HR</div></td>'
      + '<td style="width:50%;padding-left:10mm">Noted by:<div style="border-bottom:1px solid #000;height:9mm"></div><div style="text-align:center">&nbsp;</div></td></tr></table></div>';
    return body;
  }
  function printDay(host) {
    var S = bindStore(host);
    var sr = state(S);
    var date = sr.date || todayManila();
    if (sr.loadedFor !== date) { toast(host, "Wait for the day to load, then print.", "err"); return Promise.resolve(false); }
    var groups = groupsFor(host, S, sr);
    var head = typeof host.pfHead === "function" ? host.pfHead() : "";
    var body = printHtml(groups, sr.photos, date, head);
    if (typeof host.printDoc !== "function") { toast(host, "Printing is not available on this screen.", "err"); return Promise.resolve(false); }
    /* the photos come from signed links: load them before the print dialog opens */
    var urls = [];
    body.replace(/<img src="([^"]+)"/g, function (_, u) { urls.push(u.replace(/&amp;/g, "&")); return _; });
    toast(host, "Getting " + urls.length + " photo" + (urls.length === 1 ? "" : "s") + " ready to print…", "ok");
    return Promise.all(urls.map(function (u) {
      return new Promise(function (resolve) {
        var img = new host.Image();
        var done = function () { resolve(); };
        img.onload = done;
        img.onerror = done;
        setTimeout(done, 15000);
        img.src = u;
      });
    })).then(function () { return host.printDoc("", body, "site-report"); });
  }

  /* ---- the QR poster ---- */
  function reportLink() { return LIVE_REPORT; }
  function posterHtml(link, qrSvg, head) {
    var steps = [
      ["Scan this code with your phone camera.", "I-scan kini gamit ang camera sa imong phone."],
      ["Pick your site and your name.", "Pilia ang imong site ug ang imong ngalan."],
      ["Choose Morning or Afternoon.", "Pilia ang Buntag o Hapon."],
      ["Tick who is at the site; add anyone missing.", "Tsekan kung kinsa ang naa sa site; i-add ang kulang."],
      ["Write the work done, add photos, then Send.", "Isulat ang trabaho, i-add ang mga litrato, dayon i-Send."],
    ];
    return (head || "")
      + '<div class="sr-poster" style="text-align:center;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#111">'
      + '<div style="font-size:28pt;font-weight:800;letter-spacing:.02em;margin:4mm 0 0">SITE REPORT</div>'
      + '<div style="font-size:15pt;font-weight:700;margin:1mm 0 0">Morning and Afternoon</div>'
      + '<div style="font-size:13pt;font-style:italic;color:#444;margin:1mm 0 0">Report sa buntag ug hapon gikan sa site</div>'
      + '<div style="margin:4mm auto 1mm;width:72mm">' + qrSvg + "</div>"
      + '<div style="font-size:12.5pt;font-weight:600;margin:0 0 3.5mm">' + esc(link.replace(/^https?:\/\//, "")) + "</div>"
      + '<table style="margin:0 auto;border-collapse:collapse;text-align:left;font-size:12.5pt;max-width:160mm">'
      + steps.map(function (st, i) {
          return '<tr><td style="vertical-align:top;padding:1mm 4mm 1mm 0;font-weight:800;font-size:16pt">' + (i + 1) + "</td>"
            + '<td style="padding:1mm 0;line-height:1.3"><b>' + esc(st[0]) + '</b><br><i style="color:#444">' + esc(st[1]) + "</i></td></tr>";
        }).join("")
      + "</table>"
      + '<div style="font-size:9.5pt;color:#333;margin:4mm auto 0;max-width:170mm;line-height:1.4;text-align:left">'
      + '<div style="padding:2.5mm 3.5mm;border:1px solid #999;border-radius:2mm">'
      + "<b>One report from each site, every morning and every afternoon.</b> The foreman, timekeeper or engineer files it. "
      + "<b>No signal at the site?</b> Add this page to your Home Screen, then open it from the Home Screen once where there is signal. After that it opens with no signal and sends the report when the signal is back."
      + "<br><i>Usa ka report kada site, kada buntag ug kada hapon. Ang foreman, timekeeper o engineer ang mo-file. Walay signal sa site? I-add kini nga page sa imong Home Screen, dayon ablihi gikan sa Home Screen kausa kung naay signal. "
      + "Pagkahuman, maabli kini bisan walay signal ug ma-send ang report inig balik sa signal.</i></div>"
      + '<div style="margin-top:2.5mm;text-align:center">The names, photos and location are used for attendance, payroll and site records only (Data Privacy Act of 2012).'
      + "<br><i>Ang mga ngalan, litrato ug lokasyon gamiton lang para sa attendance, payroll ug rekord sa site.</i></div></div>"
      + "</div>";
  }
  function printPoster(host) {
    var qr = host.hrQr;
    if (!qr || typeof qr.svg !== "function") { toast(host, "The QR maker did not load. Reload the portal and try again.", "err"); return false; }
    var link = reportLink(host);
    var head = typeof host.pfHead === "function" ? host.pfHead() : "";
    var body = posterHtml(link, qr.svg(link, { px: 272, title: "QR code: " + link }), head); /* 72 mm */
    if (typeof host.printDoc === "function") return host.printDoc("", body, "site-report-poster");
    toast(host, "Printing is not available on this screen.", "err");
    return false;
  }

  /* ---- Accept / Reject ---- */
  function findGroup(host, key) {
    var S = bindStore(host);
    var sr = state(S);
    var hit = groupsFor(host, S, sr).filter(function (g) { return g.key === key; })[0];
    return { S: S, sr: sr, g: hit || null };
  }
  function writeDaily(host, g) {
    var ids = Object.keys(g.plan.set);
    if (!ids.length) return Promise.resolve(false);
    if (typeof host.dailySave !== "function" || typeof host.dailyGet !== "function") {
      return Promise.reject(new Error("Daily Manpower is not loaded. Reload the portal and try again."));
    }
    var base = host.dailyGet(g.date);
    if (!base) return Promise.reject(new Error("Daily Manpower for " + g.date + " is not started yet. Open that day on Daily Manpower first, then accept."));
    var rec = typeof host.clone === "function" ? host.clone(base) : JSON.parse(JSON.stringify(base));
    if (typeof host.persistRosterOnDay === "function") host.persistRosterOnDay(rec);
    var wrote = [];
    ids.forEach(function (id) {
      var row = rec.rows && rec.rows[id];
      if (!row) return;
      rec.rows[id] = Object.assign({}, row, g.plan.set[id]);
      wrote.push(id);
    });
    if (!wrote.length) return Promise.resolve(false);
    return Promise.resolve(host.dailySave(rec, "site report — HR accepted " + g.site + " (" + wrote.length + " " + (wrote.length === 1 ? "person" : "people") + ")"))
      .then(function () { return true; });
  }
  function accept(host, key) {
    var f = findGroup(host, key);
    if (!f.g || f.g.status !== "New") return Promise.resolve(false);
    var g = f.g;
    if (!g.dmExists) {
      toast(host, "Daily Manpower for " + g.date + " is not started yet. Open that day on Daily Manpower first, then accept.", "err");
      return Promise.resolve(false);
    }
    var ids = g.waiting.map(function (r) { return r.id; });
    return writeDaily(host, g).then(function (wrote) {
      return api({
        action: "decide",
        ids: ids,
        status: "Accepted",
        applied: { date: g.date, site: g.site, set: g.plan.set, kept: g.plan.kept.map(function (c) { return { empId: c.empId, f: c.f, have: c.have }; }), notOnDay: g.plan.notOnDay.length, wroteDaily: wrote },
      });
    }).then(function (j) {
      mergeRows(f.sr, j.rows || []);
      var n = Object.keys(g.plan.set).length;
      toast(host, g.site + ": accepted — " + (n ? n + " " + (n === 1 ? "change" : "changes") + " on Daily Manpower" : "Daily Manpower already matched"), "ok");
      rerender(host);
      return true;
    }).catch(function (err) {
      toast(host, err.message, "err");
      return false;
    });
  }
  function decideOnly(host, key, status) {
    var f = findGroup(host, key);
    if (!f.g) return Promise.resolve(false);
    var from = status === "New" ? "Rejected" : "New";
    var ids = f.g.reports.filter(function (r) { return r.status === from; }).map(function (r) { return r.id; });
    if (!ids.length) return Promise.resolve(false);
    return api({ action: "decide", ids: ids, status: status }).then(function (j) {
      mergeRows(f.sr, j.rows || []);
      toast(host, f.g.site + ": " + (status === "Rejected" ? "rejected — nothing goes to Daily Manpower" : "back to waiting"), "ok");
      rerender(host);
      return true;
    }).catch(function (err) {
      toast(host, err.message, "err");
      return false;
    });
  }
  function mergeRows(sr, rows) {
    var by = {};
    rows.forEach(function (r) { by[r.id] = r; });
    sr.rows = sr.rows.map(function (r) { return by[r.id] ? Object.assign({}, r, by[r.id]) : r; });
  }
  function waitingCount(S) {
    var sr = S.ui && S.ui.sr;
    if (!sr || !sr.rows || sr.loadedFor !== sr.date) return 0;
    return groupReports(sr.rows).filter(function (g) { return g.status === "New"; }).length;
  }

  function ensureNav(host) {
    var doc = host.document;
    var nav = doc && doc.getElementById("nav");
    if (!nav) return;
    var S = bindStore(host);
    var btn = nav.querySelector('[data-nav="' + VIEW + '"]');
    if (!btn) {
      btn = doc.createElement("button");
      btn.type = "button";
      btn.setAttribute("data-nav", VIEW);
      var after = nav.querySelector('[data-nav="timeclock"]') || nav.querySelector('[data-nav="daily"]');
      if (after && after.parentNode) after.parentNode.insertBefore(btn, after.nextSibling);
      else nav.appendChild(btn);
    }
    var n = waitingCount(S);
    btn.className = "nav-i" + (S.ui && S.ui.view === VIEW ? " on" : "");
    btn.innerHTML = '<svg><use href="#i-doc"/></svg><span>Site Reports</span>' + (n ? '<span class="cnt">' + n + "</span>" : "");
  }

  function bindClicks(host) {
    if (host.__hrSiteReportClicks) return;
    host.__hrSiteReportClicks = true;
    var doc = host.document;
    doc.addEventListener("click", function (ev) {
      var t = ev.target && ev.target.closest ? ev.target.closest("[data-sr-copy],[data-sr-poster],[data-sr-print],[data-sr-day],[data-sr-refresh],[data-sr-accept],[data-sr-reject],[data-sr-reopen]") : null;
      if (!t) return;
      var S = bindStore(host);
      var sr = state(S);
      if (t.hasAttribute("data-sr-copy")) {
        var link = t.getAttribute("data-sr-copy");
        var nav = host.navigator;
        if (nav && nav.clipboard && nav.clipboard.writeText) {
          nav.clipboard.writeText(link).then(function () { toast(host, "Link copied: " + link, "ok"); }, function () { toast(host, link, "ok"); });
        } else toast(host, link, "ok");
        return;
      }
      if (t.hasAttribute("data-sr-poster")) { printPoster(host); return; }
      if (t.hasAttribute("data-sr-print")) { printDay(host); return; }
      if (t.hasAttribute("data-sr-day")) {
        var next = addDays(sr.date || todayManila(), Number(t.getAttribute("data-sr-day")) || 0);
        if (next > todayManila()) return;
        load(host, next);
        return;
      }
      if (t.hasAttribute("data-sr-refresh")) { load(host, sr.date || todayManila()); return; }
      if (t.disabled) return;
      t.disabled = true;
      var done = function () { t.disabled = false; };
      if (t.hasAttribute("data-sr-accept")) accept(host, t.getAttribute("data-sr-accept")).then(done, done);
      else if (t.hasAttribute("data-sr-reject")) decideOnly(host, t.getAttribute("data-sr-reject"), "Rejected").then(done, done);
      else if (t.hasAttribute("data-sr-reopen")) decideOnly(host, t.getAttribute("data-sr-reopen"), "New").then(done, done);
    });
    doc.addEventListener("change", function (ev) {
      var t = ev.target;
      if (!t || !t.hasAttribute) return;
      var S = bindStore(host);
      var sr = state(S);
      if (t.hasAttribute("data-sr-date")) {
        var d = str(t.value).slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(d)) load(host, d);
      } else if (t.hasAttribute("data-sr-show")) {
        sr.show = t.value;
        rerender(host);
      } else if (t.hasAttribute("data-sr-choice")) {
        sr.choice[t.getAttribute("data-sr-choice")] = t.value;
        rerender(host);
      }
    });
  }

  function attach(host) {
    host = host || (typeof window !== "undefined" ? window : null);
    if (!host || host.__hrSiteReportAttached) return apiObj;
    if (typeof host.renderNav === "function" && !host.renderNav._hrSiteReport) {
      var origNav = host.renderNav;
      host.renderNav = function () {
        var out = origNav.apply(this, arguments);
        try { ensureNav(host); } catch (e) { /* nav still drawn */ }
        return out;
      };
      host.renderNav._hrSiteReport = true;
    }
    if (typeof host.go === "function" && !host.go._hrSiteReport) {
      var origGo = host.go;
      host.go = function (view) {
        if (view === VIEW) {
          var S = bindStore(host);
          S.ui = S.ui || {};
          S.ui.view = VIEW;
          var sr = state(S);
          if (typeof host.scrollTo === "function") host.scrollTo(0, 0);
          load(host, sr.date || todayManila());
          return;
        }
        return origGo.apply(this, arguments);
      };
      host.go._hrSiteReport = true;
    }
    if (typeof host.render === "function" && !host.render._hrSiteReport) {
      var origRender = host.render;
      host.render = function () {
        var S = bindStore(host);
        if (S.ui && S.ui.view === VIEW) {
          if (typeof host.renderNav === "function") host.renderNav();
          if (typeof host.setCrumb === "function") host.setCrumb("Site Reports", "Payroll");
          var view = host.document.getElementById("view");
          if (view) {
            try { view.innerHTML = viewHtml(host, S); }
            catch (err) { view.innerHTML = '<div class="card"><div class="card-b">The site reports screen did not draw: ' + esc(err && err.message) + "</div></div>"; }
          }
          if (typeof host.wire === "function") { try { host.wire(); } catch (e) { /* this screen wires itself */ } }
          return;
        }
        return origRender.apply(this, arguments);
      };
      host.render._hrSiteReport = true;
    }
    bindClicks(host);
    try { ensureNav(host); } catch (e) { /* drawn on the next renderNav */ }
    host.__hrSiteReportAttached = true;
    apiObj.attached = true;
    return apiObj;
  }

  var apiObj = {
    attached: false,
    attach: attach,
    LIVE_REPORT: LIVE_REPORT,
    clockOf: clockOf,
    flagsFor: flagsFor,
    groupReports: groupReports,
    longDate: longDate,
    peopleOf: peopleOf,
    planAccept: planAccept,
    posterHtml: posterHtml,
    printHtml: printHtml,
    reportLink: reportLink,
    todayManila: todayManila,
    viewHtml: viewHtml,
  };
  return apiObj;
});
