"use strict";

/**
 * POST /.netlify/functions/site-report — morning and afternoon site reports
 * (build 2026-12-08l; see netlify/lib/site-report.js for Jeffrey's choices).
 *
 * The person filing (no login, corcondev-hr.netlify.app/report):
 *   start   {}                     → {now, today, sites:[name], people:[{id, name}]}
 *   crew    {site, date (09g)}     → {site, date, people:[{id, name, timedIn, fromElsewhere, dm}],
 *                                      lastNight: null | {otDate, start, task, people:[{id, name, until, hours}]},
 *                                      dmStarted, prevPm (09g): null | {date, filer, people:[{id, name, present}]}}
 *   report  {clientId, site, part: am|pm, filerId, people:[{id, present}],
 *            work, photos:[jpeg data URLs, 1..8], lat, lng, accuracy,
 *            files (09d): [{name, data: data URL}] 0..3, PDF/Word/Excel/CSV/text, 3 MB in all,
 *            forDate: "" | today | up to LATE_OT_FILING_DAYS before today,
 *            lateReason: required when forDate is earlier than the day it is made,
 *            takenAt, phoneTime, sentAt, clock,
 *            ot (08p): afternoon {start, task, reason, people:[{id, until}]}
 *                      morning   {description, people:[{id, did, until, noReason, noNote, notInPlanReason}]}}
 *            → receipt
 * HR (signed in):
 *   list    {from, to, withPrev}   → {rows, photos:{path: url}, files:{path: url},
 *                                      prev (09g, withPrev): the afternoon reports of the 3 days before `from`}
 *   decide  {ids, status, note, applied} → {rows}
 *   edit    {id, people:[{empId, present}]} (09g) → {row}
 *   edit-ot {id, empId, start, until, reason} (2026-12-15b) → {row}
 *           morning overtime time, before that person is accepted
 *
 * Reports live in public.hr_site_reports
 * (supabase/migrations/20261208000005_hr_site_reports.sql), photos in the
 * private Storage bucket hr-site-reports and files (2026-12-09d) in the
 * private bucket hr-site-report-files, all written only here with the
 * service role. Nothing here touches Daily Manpower: HR's Accept in the
 * portal does that (public/hr-sitereport.js).
 */

const { json, readSession } = require("../lib/session");
const hrOperator = require("../lib/hr-operator");
const supabase = require("../lib/supabase");
const clock = require("../lib/time-clock");
const sr = require("../lib/site-report");

const TABLE = "/rest/v1/hr_site_reports";
const BUCKET = "hr-site-reports";
const FILE_BUCKET = "hr-site-report-files";
const PHOTO_URL_SECONDS = 3600;
/* 2026-12-14c: how far back HR's "Waiting" list looks (the list reads at most 62 days) */
const WAITING_DAYS = 45;

let SEP_ROSTER = null;
function sepRoster() {
  if (SEP_ROSTER) return SEP_ROSTER;
  try {
    SEP_ROSTER = clock.sepRosterMap(require("../../public/separated-roster.json"));
  } catch (e) {
    SEP_ROSTER = {};
  }
  return SEP_ROSTER;
}

function enc(v) {
  return encodeURIComponent(String(v == null ? "" : v));
}

const EMP_SELECT = [
  "id",
  "name:data->>name",
  "empNo:data->>empNo",
  "status:data->>status",
  "separatedOn:data->>separatedOn",
  "rehireDate:data->>rehireDate",
  "project:data->>project",
  "deleted:data->>deleted",
].join(",");

/* Read with every column; without edits before migration 20261209000002
   (09g), without files too before 20261209000001 (09d), and without ot too
   before 20261208000006 (08p). */
async function withColumns(run) {
  const sets = [
    sr.LIST_COLUMNS.concat(hrOperator.DECISION_COLUMNS),
    sr.NO_EDITS_LIST_COLUMNS,
    sr.NO_FILES_LIST_COLUMNS,
    sr.BASE_LIST_COLUMNS,
  ];
  for (let i = 0; ; i++) {
    try {
      return await run(sets[i]);
    } catch (err) {
      if (i === sets.length - 1 || !clock.missingColumn(err)) throw err;
    }
  }
}

async function storageCall(method, path, body, contentType) {
  const url = supabase.supabaseUrl();
  const key = supabase.serviceRole();
  if (!url || !key) {
    const err = new Error("Supabase Storage is not configured on this site.");
    err.statusCode = 500;
    throw err;
  }
  const res = await fetch(url + "/storage/v1" + path, {
    method: method,
    headers: {
      apikey: key,
      authorization: "Bearer " + key,
      "content-type": contentType || "application/json",
      "x-upsert": "true",
    },
    body: body == null ? undefined : contentType ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let out = null;
  try { out = text ? JSON.parse(text) : null; } catch (e) { out = { raw: text }; }
  return { ok: res.ok, status: res.status, json: out };
}

/* short-lived links to private objects: {path: url} */
async function signIn(bucket, paths) {
  if (!paths.length) return {};
  const res = await storageCall("POST", "/object/sign/" + bucket, { expiresIn: PHOTO_URL_SECONDS, paths: paths });
  const out = {};
  if (!res.ok || !Array.isArray(res.json)) return out;
  const base = supabase.supabaseUrl() + "/storage/v1";
  res.json.forEach(function (r) {
    const u = r && (r.signedURL || r.signedUrl);
    if (r && r.path && u) out[r.path] = /^https?:/i.test(u) ? u : base + (u.charAt(0) === "/" ? "" : "/") + u;
  });
  return out;
}

function defaultStore() {
  return {
    async employees() {
      const rows = await supabase.rest({ method: "GET", path: "/rest/v1/docs", query: "collection=eq.employees&select=" + EMP_SELECT });
      return Array.isArray(rows) ? rows : [];
    },
    async tombstones() {
      const row = await supabase.getDoc("meta", "employeeTombstones");
      return (row && row.data && row.data.byId) || {};
    },
    async projects() {
      const rows = await supabase.rest({ method: "GET", path: "/rest/v1/docs", query: "collection=eq.projects&select=id,data" });
      return (Array.isArray(rows) ? rows : []).map(function (r) { return r && r.data; }).filter(Boolean);
    },
    /* the latest Daily Manpower day on or before `date`: where HR has put people */
    async latestDay(date) {
      const id = "d" + String(date).replace(/-/g, "");
      const rows = await supabase.rest({ method: "GET", path: "/rest/v1/docs", query: "collection=eq.daily&id=lte." + enc(id) + "&order=id.desc&limit=1&select=id,rows:data->rows" });
      return Array.isArray(rows) && rows[0] ? { id: rows[0].id, rows: rows[0].rows || {} } : null;
    },
    /* today's phone time clock punches; none if that table is not there */
    async punches(date) {
      try {
        const rows = await supabase.rest({ method: "GET", path: "/rest/v1/hr_time_punches", query: "work_date=eq." + enc(date) + "&status=neq.Rejected&select=emp_id,kind,near_site&limit=5000" });
        return Array.isArray(rows) ? rows : [];
      } catch (e) {
        return [];
      }
    },
    async putPhoto(path, bytes) {
      let res = await storageCall("POST", "/object/" + BUCKET + "/" + path, bytes, "image/jpeg");
      if (!res.ok && (res.status === 404 || /bucket not found/i.test(JSON.stringify(res.json || "")))) {
        /* the migration makes the bucket; this covers a site where it was not run yet */
        await storageCall("POST", "/bucket", { id: BUCKET, name: BUCKET, public: false, file_size_limit: 1048576, allowed_mime_types: ["image/jpeg"] });
        res = await storageCall("POST", "/object/" + BUCKET + "/" + path, bytes, "image/jpeg");
      }
      if (!res.ok) {
        const err = new Error("A photo did not save. Try again.");
        err.statusCode = 502;
        throw err;
      }
      return true;
    },
    async signPhotos(paths) {
      return signIn(BUCKET, paths);
    },
    /* 2026-12-09d: a report's files, in their own private bucket */
    async putFile(path, bytes, type) {
      let res = await storageCall("POST", "/object/" + FILE_BUCKET + "/" + path, bytes, type);
      if (!res.ok && (res.status === 404 || /bucket not found/i.test(JSON.stringify(res.json || "")))) {
        await storageCall("POST", "/bucket", { id: FILE_BUCKET, name: FILE_BUCKET, public: false, file_size_limit: sr.MAX_FILES_BYTES, allowed_mime_types: sr.FILE_TYPES });
        res = await storageCall("POST", "/object/" + FILE_BUCKET + "/" + path, bytes, type);
      }
      if (!res.ok) {
        const err = new Error("A file did not save. Try again.");
        err.statusCode = 502;
        throw err;
      }
      return true;
    },
    /* files = [{path, name, type}]: a PDF opens in the browser; the others
       download under the name the phone sent */
    async signFiles(files) {
      const signed = await signIn(FILE_BUCKET, files.map(function (f) { return f.path; }));
      const out = {};
      files.forEach(function (f) {
        const u = signed[f.path];
        if (!u) return;
        out[f.path] = f.type === "application/pdf" ? u : u + (u.indexOf("?") < 0 ? "?" : "&") + "download=" + encodeURIComponent(f.name || "file");
      });
      return out;
    },
    async getReport(id) {
      const rows = await withColumns(function (cols) {
        return supabase.rest({ method: "GET", path: TABLE, query: "id=eq." + enc(id) + "&select=" + cols.join(",") });
      });
      return Array.isArray(rows) && rows[0] ? rows[0] : null;
    },
    async insertReport(row) {
      const post = function (body) {
        return supabase.rest({ method: "POST", path: TABLE, query: "on_conflict=id", prefer: "resolution=ignore-duplicates,return=representation", body: body });
      };
      /* a column the table does not have yet: files (2026-12-09d, migration
         20261209000001) or ot (08p, migration 20261208000006). Saved without
         it when the report has none; refused with a message when it has. */
      const REFUSED = {
        files: "Files can't be saved until HR updates the system. Remove the files and send, or try again later.",
        ot: "Overtime can't be saved until HR updates the system. Untick the overtime and send, or try again later.",
      };
      const used = function (name) {
        const v = row[name];
        return name === "files" ? Array.isArray(v) && v.length > 0 : !!(v && Object.keys(v).length);
      };
      let body = row;
      let rows;
      for (let tries = 0; ; tries++) {
        try {
          rows = await post(body);
          break;
        } catch (err) {
          if (!clock.missingColumn(err) || tries >= 2) throw err;
          const named = sr.missingColumnName(err);
          const gone = (named ? [named] : ["files", "ot"]).filter(function (k) { return Object.prototype.hasOwnProperty.call(body, k); });
          if (!gone.length) throw err;
          const refuse = gone.filter(used)[0];
          if (refuse) {
            const e = new Error(REFUSED[refuse]);
            e.statusCode = 503;
            throw e;
          }
          body = Object.assign({}, body);
          gone.forEach(function (k) { delete body[k]; });
        }
      }
      return Array.isArray(rows) ? rows[0] || null : rows;
    },
    async listReports(from, to) {
      const rows = await withColumns(function (cols) {
        const query = "select=" + cols.join(",") + "&work_date=gte." + enc(from) + "&work_date=lte." + enc(to)
          + "&order=work_date.desc,site.asc,counted_at.asc&limit=2000";
        return supabase.rest({ method: "GET", path: TABLE, query: query });
      });
      return Array.isArray(rows) ? rows : [];
    },
    async patchReports(ids, fromStatus, patch) {
      const send = function (body) {
        return withColumns(function (cols) {
          const query = "id=in.(" + ids.map(enc).join(",") + ")&status=eq." + enc(fromStatus) + "&select=" + cols.join(",");
          return supabase.rest({ method: "PATCH", path: TABLE, query: query, prefer: "return=representation", body: body });
        });
      };
      let rows;
      try {
        rows = await send(patch);
      } catch (err) {
        if (!clock.missingColumn(err)) throw err;
        rows = await send(hrOperator.stripDecisionColumns(patch));
      }
      return Array.isArray(rows) ? rows : [];
    },
    /* 08p: site reports of the last few days: afternoon plans and (08q)
       the mornings that already answered them */
    async recentReports(from, to) {
      try {
        const query = "select=id,work_date,part,site,status,counted_at,submitted_at,filer_emp_id,filer_name,ot&status=neq.Rejected"
          + "&work_date=gte." + enc(from) + "&work_date=lte." + enc(to) + "&order=counted_at.asc&limit=500";
        const rows = await supabase.rest({ method: "GET", path: TABLE, query: query });
        return Array.isArray(rows) ? rows : [];
      } catch (err) {
        if (clock.missingColumn(err)) return [];
        throw err;
      }
    },
    /* 09g: the afternoon reports a morning report is matched with */
    /* 2026-12-14c: the site and day of every report still waiting */
    async waitingKeys(from, to) {
      const query = "select=work_date,site,filer_emp_id,filer_name&status=eq.New"
        + "&work_date=gte." + enc(from) + "&work_date=lte." + enc(to) + "&order=work_date.asc&limit=2000";
      const rows = await supabase.rest({ method: "GET", path: TABLE, query: query });
      return Array.isArray(rows) ? rows : [];
    },
    async pmReports(from, to) {
      const query = "select=id,work_date,part,site,status,counted_at,submitted_at,filer_emp_id,filer_name,people&part=eq.pm&status=neq.Rejected"
        + "&work_date=gte." + enc(from) + "&work_date=lte." + enc(to) + "&order=counted_at.asc&limit=500";
      const rows = await supabase.rest({ method: "GET", path: TABLE, query: query });
      return Array.isArray(rows) ? rows : [];
    },
    /* 09g: HR's edit, only while the report is still waiting */
    async patchReport(id, patch) {
      try {
        const rows = await withColumns(function (cols) {
          const query = "id=eq." + enc(id) + "&status=eq.New&select=" + cols.join(",");
          return supabase.rest({ method: "PATCH", path: TABLE, query: query, prefer: "return=representation", body: patch });
        });
        return Array.isArray(rows) ? rows : [];
      } catch (err) {
        if (clock.missingColumn(err) && sr.missingColumnName(err) === "edits") {
          const e = new Error("Editing site reports needs the database update first (migration 20261209000002). Ask Jeffrey.");
          e.statusCode = 503;
          throw e;
        }
        throw err;
      }
    },
    /* 08q: the plans that already have a Morning OT Report in the portal */
    async otConfirmed(from, to) {
      const query = "collection=eq.otreps&data->>otDate=gte." + enc(from) + "&data->>otDate=lte." + enc(to) + "&select=id,planId:data->>planId&limit=1000";
      const rows = await supabase.rest({ method: "GET", path: "/rest/v1/docs", query: query });
      return (Array.isArray(rows) ? rows : []).map(function (r) { return r && r.planId; }).filter(Boolean);
    },
    /* 08p: Afternoon OT Plans HR made in the portal for those days */
    /* Pay runs, so a late overtime filing can be refused when that date is
       already submitted or approved. A failed read is the caller's to handle. */
    async payruns() {
      const rows = await supabase.rest({
        method: "GET",
        path: "/rest/v1/docs",
        query: "collection=eq.payruns&select=id,data&limit=500",
      });
      return (Array.isArray(rows) ? rows : []).map(function (r) {
        const data = r && r.data && typeof r.data === "object" ? r.data : {};
        return Object.assign({ id: r.id }, data);
      });
    },
    async otPlans(from, to) {
      const query = "collection=eq.otplans&data->>otDate=gte." + enc(from) + "&data->>otDate=lte." + enc(to) + "&select=id,data&limit=500";
      const rows = await supabase.rest({ method: "GET", path: "/rest/v1/docs", query: query });
      return (Array.isArray(rows) ? rows : []).map(function (r) {
        return r && r.data && typeof r.data === "object" ? Object.assign({ id: r.id }, r.data) : null;
      }).filter(Boolean);
    },
  };
}

/* A public page that takes photos: a cap per phone address so a stuck
   retry loop or a prank cannot fill the bucket. */
function makeThrottle(max, windowMs) {
  const hits = {};
  return {
    take(key, t) {
      const list = (hits[key] || []).filter(function (x) { return t - x < windowMs; });
      if (list.length >= max) { hits[key] = list; return false; }
      list.push(t);
      hits[key] = list;
      return true;
    },
  };
}

/* The same opaque ids as the time clock list: no new key. */
function defaultSecret() {
  const explicit = process.env.HR_TIME_CLOCK_SECRET || "";
  if (explicit) return explicit;
  const role = supabase.serviceRole();
  return role ? require("crypto").createHash("sha256").update("hr-time-clock:" + role).digest("hex") : "";
}

function makeHandler(deps) {
  deps = deps || {};
  const store = deps.store || defaultStore();
  const now = deps.now || function () { return new Date(); };
  const session = deps.session || readSession;
  const throttle = deps.throttle || makeThrottle(30, 15 * 60 * 1000);
  const secretOf = function () { return deps.secret !== undefined ? deps.secret : defaultSecret(); };

  async function liveRoster(at) {
    const [emps, dead] = await Promise.all([store.employees(), store.tombstones()]);
    const list = clock.rosterOf(emps, { tombstones: dead, sepRoster: sepRoster(), today: clock.manilaDate(at), secret: secretOf() });
    const byPid = {};
    list.forEach(function (p) { byPid[p.id] = p; });
    return { list: list, byPid: byPid, employees: emps };
  }

  async function start() {
    const at = now();
    const [r, projects] = await Promise.all([liveRoster(at), store.projects()]);
    return json(200, {
      ok: true,
      now: at.toISOString(),
      today: clock.manilaDate(at),
      sites: sr.activeSites(projects),
      people: r.list.map(function (p) { return { id: p.id, name: p.name }; }),
    });
  }

  /* 08p: last night's overtime plan for the site, for the morning report.
     Never stops the report: no plan found is the same as no plan. */
  function nightArgs(site, date, reports, plans, confirmed, who) {
    const w = who || {};
    return {
      reports: reports, plans: plans, confirmed: confirmed, site: site, date: date,
      filerEmpId: w.empId || "", filerName: w.name || "", planId: w.planId || "",
    };
  }
  async function nightSources(site, date) {
    if (typeof store.recentReports !== "function" && typeof store.otPlans !== "function") return null;
    const from = new Date(Date.parse(date + "T00:00:00Z") - 3 * 86400000).toISOString().slice(0, 10);
    const to = new Date(Date.parse(date + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);
    const [reports, plans, confirmed] = await Promise.all([
      typeof store.recentReports === "function" ? store.recentReports(from, to).catch(function () { return []; }) : [],
      typeof store.otPlans === "function" ? store.otPlans(from, to).catch(function () { return []; }) : [],
      /* 08q: without this list a confirmed plan could be offered again, so
         a failed read means no plan is offered (the phone can still add
         people who did OT) */
      typeof store.otConfirmed === "function" ? store.otConfirmed(from, to).then(function (x) { return x; }, function () { return null; }) : [],
    ]);
    if (confirmed === null) return null;
    return { reports: reports, plans: plans, confirmed: confirmed };
  }
  async function lastNight(site, date, who) {
    const src = await nightSources(site, date);
    if (!src) return null;
    return sr.lastNightOf(nightArgs(site, date, src.reports, src.plans, src.confirmed, who));
  }

  /* 09g: the afternoon report this morning's is matched with. who, when
     set, prefers that filer's own afternoon. */
  async function prevBundle(site, date, who) {
    if (typeof store.pmReports !== "function") return { prev: null, choices: [] };
    const from = new Date(Date.parse(date + "T00:00:00Z") - 3 * 86400000).toISOString().slice(0, 10);
    const to = new Date(Date.parse(date + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);
    const reports = await store.pmReports(from, to).catch(function () { return []; });
    const args = { reports: reports, site: site, date: date, filerEmpId: who && who.empId, filerName: who && who.name, reportId: who && who.reportId };
    return { prev: sr.prevPmOf(args), choices: sr.prevPmChoices(args) };
  }

  function byEmpId(list) {
    const byEmp = {};
    (list || []).forEach(function (p) { if (p && p.empId) byEmp[p.empId] = p.id; });
    return byEmp;
  }
  /* Public ids only. planId is the afternoon plan the morning will confirm. */
  function phoneNight(night, list) {
    const phone = sr.lastNightForPhone(night, list);
    if (!phone || !night) return phone;
    const byEmp = byEmpId(list);
    phone.reportId = night.reportId || "";
    phone.filer = night.filer || "";
    phone.filerId = night.filerEmpId && byEmp[night.filerEmpId] ? byEmp[night.filerEmpId] : "";
    return phone;
  }
  function phonePrev(prev, list) {
    const phone = sr.prevPmForPhone(prev, list);
    if (!phone || !prev) return phone;
    const byEmp = byEmpId(list);
    phone.id = prev.id || "";
    phone.filerId = prev.filerEmpId && byEmp[prev.filerEmpId] ? byEmp[prev.filerEmpId] : "";
    return phone;
  }

  async function crew(body) {
    const at = now();
    /* today, or up to LATE_OT_FILING_DAYS before, for a report filed late */
    const when = sr.workDateOf(body.date, clock.manilaDate(at));
    if (when.status) return json(when.status, when.error);
    const date = when.date;
    const [r, projects, day, punches] = await Promise.all([liveRoster(at), store.projects(), store.latestDay(date), store.punches(date)]);
    const site = sr.findSite(sr.activeSites(projects), body.site);
    if (!site) return json(400, { code: "bad_site", error: "Pick your site from the list." });
    const dm = sr.dmCheckOf(day, date);
    const people = sr.crewOf({ site: site, list: r.list, employees: r.employees, day: day, punches: punches }).map(function (p) {
      const hit = r.byPid[p.id];
      return Object.assign({}, p, { dm: hit ? dm.of(hit.empId) : "" });
    });
    const filer = body.filerId ? (r.byPid[String(body.filerId).slice(0, 40)] || null) : null;
    const who = filer ? { empId: filer.empId, name: filer.name } : null;
    const [src, prevB] = await Promise.all([nightSources(site, date), prevBundle(site, date, who)]);
    let night = null;
    let choices = [];
    if (src) {
      const args = nightArgs(site, date, src.reports, src.plans, src.confirmed, who);
      night = sr.lastNightOf(args);
      choices = sr.nightChoicesOf(args);
    }
    return json(200, {
      ok: true, now: at.toISOString(), site: site, date: date, late: when.late, people: people,
      lastNight: phoneNight(night, r.list),
      openNights: choices.map(function (n) { return phoneNight(n, r.list); }).filter(Boolean),
      dmStarted: dm.started,
      prevPm: phonePrev(prevB.prev, r.list),
      openPrev: (prevB.choices || []).map(function (p) { return phonePrev(p, r.list); }).filter(Boolean),
    });
  }

  async function report(body, event) {
    const at = now();
    const ip = clock.clientIp(event.headers) || "unknown";
    const id = sr.reportId(body.clientId);
    if (id) {
      /* the phone retrying a report the server already has */
      const had = await store.getReport(id);
      if (had) return json(200, Object.assign(sr.receipt(had), { repeat: true, now: at.toISOString() }));
    }
    if (!throttle.take("ip:" + ip, at.getTime())) {
      return json(429, { code: "rate_limited", error: "Too many reports from this phone. Wait 15 minutes or ask HR." });
    }
    const [r, projects] = await Promise.all([liveRoster(at), store.projects()]);
    const filer = r.byPid[String(body.filerId || "").slice(0, 40)] || null;
    /* 08p: the morning report confirms last night's plan for its own day,
       including when the report is filed late. The filer's own afternoon
       plan, or the open plan they picked (otPlanId). */
    let night = null;
    const when = sr.workDateOf(body.forDate, clock.manilaDate(clock.countedTime(at, body).at));
    if (String(body.part) === "am" && !when.status) {
      const site = sr.findSite(sr.activeSites(projects), body.site);
      if (site) night = await lastNight(site, when.date, { empId: filer && filer.empId, name: filer && filer.name, planId: String(body.otPlanId || "") });
    }
    let payruns = [];
    if (!when.status && when.late && typeof store.payruns === "function") {
      try {
        const got = await store.payruns();
        payruns = Array.isArray(got) ? got : [];
      } catch (e) {
        return json(503, { code: "payrun_unknown", error: "Payroll status could not be checked. Try again before filing this late report." });
      }
    }
    let sundayPresent = {};
    if (!when.status && typeof store.latestDay === "function") {
      const otDay = String(body.part) === "pm" ? when.date : (night && (night.otDate || night.date)) || "";
      if (sr.isSundayIso(otDay)) {
        try {
          const day = await store.latestDay(otDay);
          const want = "d" + String(otDay).replace(/-/g, "");
          if (day && day.id === want && day.rows) {
            Object.keys(day.rows).forEach(function (id) {
              const st = String((day.rows[id] && (day.rows[id].s || day.rows[id].status)) || "").trim();
              if (/^(present|present\/late|undertime)$/i.test(st)) sundayPresent[id] = true;
            });
          }
        } catch (e) { sundayPresent = {}; }
      }
    }
    const made = sr.reportRow(body, {
      filer: filer,
      byPid: r.byPid,
      list: r.list,
      lastNight: night,
      sundayPresent: sundayPresent,
      payruns: payruns,
      sites: sr.activeSites(projects),
      pins: clock.pinnedSites(projects),
      meta: { ip: ip, userAgent: (event.headers && (event.headers["user-agent"] || event.headers["User-Agent"])) || "" },
    }, at);
    if (made.status !== 200) return json(made.status, made.error);
    await Promise.all(made.row.photo_paths.map(function (p, i) { return store.putPhoto(p, made.photos[i]); })
      .concat(made.row.files.map(function (f, i) { return store.putFile(f.path, made.files[i].bytes, f.type); })));
    const saved = await store.insertReport(made.row);
    if (!saved) {
      const had = await store.getReport(made.row.id);
      return json(200, Object.assign(sr.receipt(had || made.row), { repeat: true, now: at.toISOString() }));
    }
    return json(200, Object.assign(sr.receipt(Object.assign({}, made.row, saved)), { now: at.toISOString() }));
  }

  /* 2026-12-14c: HR's "Waiting" list is every site and day that still has a
     waiting report, oldest first, whatever day it is for. All of that site's
     reports for the day come along (an accepted afternoon beside a waiting
     morning). count:true answers only how many, for the menu. */
  async function waitingRange(body) {
    const today = clock.manilaDate(now());
    const from = new Date(Date.parse(today + "T00:00:00Z") - WAITING_DAYS * 86400000).toISOString().slice(0, 10);
    let keys;
    if (typeof store.waitingKeys === "function") keys = await store.waitingKeys(from, today);
    else keys = (await store.listReports(from, today)).filter(function (r) { return r && r.status === "New"; });
    const days = {};
    const cards = {};
    let first = "";
    let last = "";
    (keys || []).forEach(function (k) {
      const d = String((k && k.work_date) || "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !k.site) return;
      const dayKey = d + "|" + sr.siteKey(k.site);
      days[dayKey] = true;
      cards[dayKey + "|" + (sr.filerKey(k) || "anon")] = true;
      if (!first || d < first) first = d;
      if (!last || d > last) last = d;
    });
    const count = Object.keys(cards).length;
    if (body.count) return { count: count };
    if (!count) return { count: 0, from: today, to: today, rows: [] };
    const rows = (await store.listReports(first, last)).filter(function (r) {
      return r && days[String(r.work_date || "").slice(0, 10) + "|" + sr.siteKey(r.site)];
    });
    return { count: count, from: first, to: last, rows: rows };
  }

  async function list(body) {
    let range;
    let rows;
    if (body.waiting === true) {
      const w = await waitingRange(body);
      if (body.count) return json(200, { ok: true, waiting: true, count: w.count });
      range = { from: w.from, to: w.to };
      rows = w.rows;
    } else {
      range = clock.rangeOf(body, now());
      if (range.error) return json(400, range.error);
      rows = await store.listReports(range.from, range.to);
    }
    const paths = [];
    rows.forEach(function (r) { (r.photo_paths || []).forEach(function (p) { if (p) paths.push(p); }); });
    let photos = {};
    try { photos = await store.signPhotos(paths); } catch (e) { photos = {}; }
    /* 2026-12-09d */
    const attached = [];
    rows.forEach(function (r) { (Array.isArray(r.files) ? r.files : []).forEach(function (f) { if (f && f.path) attached.push(f); }); });
    let files = {};
    if (attached.length && typeof store.signFiles === "function") {
      try { files = await store.signFiles(attached); } catch (e) { files = {}; }
    }
    /* 09g: the afternoon reports the morning ones are matched with */
    let prev = [];
    if (body.withPrev && typeof store.pmReports === "function") {
      const pf = new Date(Date.parse(range.from + "T00:00:00Z") - 3 * 86400000).toISOString().slice(0, 10);
      /* 14c: a waiting list spans days, so its mornings meet afternoons already accepted inside it too */
      const pt = body.waiting === true ? range.to : new Date(Date.parse(range.from + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);
      try { prev = await store.pmReports(pf, pt); } catch (e) { prev = []; }
    }
    return json(200, Object.assign({ ok: true, from: range.from, to: range.to, rows: rows, photos: photos, files: files, prev: prev }, body.waiting === true ? { waiting: true } : {}));
  }

  /* 09g: HR changes who is on a waiting report and who is here */
  async function edit(body, who) {
    const id = String(body.id || "");
    if (!/^sr_[0-9a-f]{32}$/.test(id)) return json(400, { code: "bad_request", error: "Which report?" });
    const [row, emps, dead] = await Promise.all([store.getReport(id), store.employees(), store.tombstones()]);
    const byId = {};
    (emps || []).forEach(function (e) {
      if (e && e.id) byId[e.id] = { name: clock.rosterName(e.name), deleted: e.deleted === true || e.deleted === "true" || !!(dead || {})[e.id] };
    });
    const made = sr.editPeople(row, body, { employees: byId }, who, now());
    if (made.status !== 200) return json(made.status, made.error);
    const rows = await store.patchReport(id, made.patch);
    if (!rows.length) return json(409, { code: "changed", error: "The report was accepted or rejected meanwhile. Refresh." });
    return json(200, { ok: true, row: rows[0] });
  }

  /* 2026-12-15b: HR edits one person's overtime time on a waiting morning */
  async function editOt(body, who) {
    const id = String(body.id || "");
    if (!/^sr_[0-9a-f]{32}$/.test(id)) return json(400, { code: "bad_request", error: "Which report?" });
    const row = await store.getReport(id);
    const made = sr.editOtTime(row, body, who, now());
    if (made.status !== 200) return json(made.status, made.error);
    const rows = await store.patchReport(id, made.patch);
    if (!rows.length) return json(409, { code: "changed", error: "The report was accepted or rejected meanwhile. Refresh." });
    return json(200, { ok: true, row: rows[0] });
  }

  async function handled(body) {
    const id = String(body.id || "");
    if (!/^sr_[0-9a-f]{32}$/.test(id)) return json(400, { code: "bad_request", error: "Which report?" });
    const row = await store.getReport(id);
    const made = sr.handledOf(row, body.empIds);
    if (made.status !== 200) return json(made.status, made.error);
    const rows = await store.patchReport(id, made.patch);
    if (!rows.length) return json(409, { code: "changed", error: "The report was accepted or rejected meanwhile. Refresh." });
    return json(200, { ok: true, row: rows[0] });
  }

  async function decide(body, who) {
    const d = sr.decision(body, who, now());
    if (d.error) return json(400, d.error);
    const rows = await store.patchReports(d.ids, d.from, d.patch);
    return json(200, { ok: true, rows: rows, changed: rows.length });
  }

  return async function handler(event) {
    try {
      if (event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
      if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
      const body = JSON.parse(event.body || "{}");
      const action = String(body.action || "").trim();
      if (action === "start") return await start();
      if (action === "crew") return await crew(body);
      if (action === "report") return await report(body, event);
      const who = session(event);
      if (!who) return json(401, { code: "needs_reauth", error: "Sign in to the HR portal first." });
      if (action === "list") return await list(body);
      const actor = hrOperator.actorFrom(event, who, now());
      if (!actor.ok) return json(actor.status || 401, actor.body);
      const signed = hrOperator.forDecision(who, actor);
      if (action === "decide") return await decide(body, signed);
      if (action === "handled") return await handled(body);
      if (action === "edit") return await edit(body, signed);
      if (action === "edit-ot") return await editOt(body, signed);
      return json(400, { code: "bad_request", error: "Unknown action." });
    } catch (err) {
      const code = err && err.statusCode ? err.statusCode : err instanceof SyntaxError ? 400 : 500;
      return json(code, { code: "server_error", error: (err && err.message) || "Something went wrong." });
    }
  };
}

exports.handler = require("../lib/claude-view").guard(makeHandler(), { reads: ["start", "crew", "list"] });
exports.makeHandler = makeHandler;
exports.defaultStore = defaultStore;
