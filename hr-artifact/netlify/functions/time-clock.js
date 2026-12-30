"use strict";

/**
 * POST /.netlify/functions/time-clock
 *
 * Employee (no login, corcondev-hr.netlify.app/clock):
 *   roster  {}                                        → {now, people:[{id, name}]}
 *   punch   {clientId, empId, kind: in|out|ot_in|ot_out (15h), photo, [empNo: old pages only],
 *            sentAt, clock:{synced, sameSession, perfElapsed, phoneElapsed},
 *            lat, lng, accuracy, gpsError,
 *            takenAt, phoneTime}                      → {at, clock, date, name}
 * HR (signed in):
 *   list    {from, to, [photos: false]}               → {rows, photos:{path: url}}
 *   decide  {ids, status, note, applied}              → {rows}
 *
 * Punches live in public.hr_time_punches
 * (supabase/migrations/20261208000002_hr_time_punches.sql), photos in the
 * private Storage bucket hr-time-punches. Both are written only here, with
 * the service role. Nothing here touches Daily Manpower or payroll: HR's
 * Accept in the portal does that (public/hr-timeclock.js).
 */

const { json, readSession } = require("../lib/session");
const supabase = require("../lib/supabase");
const clock = require("../lib/time-clock");
const hrOperator = require("../lib/hr-operator");
const selfieBackup = require("../lib/selfie-backup");

const TABLE = "/rest/v1/hr_time_punches";
const BUCKET = "hr-time-punches";
const PHOTO_URL_SECONDS = 3600;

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
    async putPhoto(path, bytes) {
      let res = await storageCall("POST", "/object/" + BUCKET + "/" + path, bytes, "image/jpeg");
      if (!res.ok && (res.status === 404 || /bucket not found/i.test(JSON.stringify(res.json || "")))) {
        /* the migration makes the bucket; this covers a site where it was not run yet */
        await storageCall("POST", "/bucket", { id: BUCKET, name: BUCKET, public: false, file_size_limit: 1048576, allowed_mime_types: ["image/jpeg"] });
        res = await storageCall("POST", "/object/" + BUCKET + "/" + path, bytes, "image/jpeg");
      }
      if (!res.ok) {
        const err = new Error("The picture did not save. Try again.");
        err.statusCode = 502;
        throw err;
      }
      return true;
    },
    async signPhotos(paths) {
      if (!paths.length) return {};
      const res = await storageCall("POST", "/object/sign/" + BUCKET, { expiresIn: PHOTO_URL_SECONDS, paths: paths });
      const out = {};
      if (!res.ok || !Array.isArray(res.json)) return out;
      const base = supabase.supabaseUrl() + "/storage/v1";
      res.json.forEach(function (r) {
        const u = r && (r.signedURL || r.signedUrl);
        if (r && r.path && u) out[r.path] = /^https?:/i.test(u) ? u : base + (u.charAt(0) === "/" ? "" : "/") + u;
      });
      return out;
    },
    async getPunch(id) {
      const rows = await supabase.rest({ method: "GET", path: TABLE, query: "id=eq." + enc(id) + "&select=*" });
      return Array.isArray(rows) && rows[0] ? rows[0] : null;
    },
    /* 15h: the OT ins an OT out may be closing. Not rejected, newest first. */
    async lastOtIns(empId) {
      const rows = await supabase.rest({
        method: "GET",
        path: TABLE,
        query: "emp_id=eq." + enc(empId) + "&kind=eq.ot_in&status=neq.Rejected&order=punched_at.desc&limit=10&select=work_date,punched_at,counted_at",
      });
      return Array.isArray(rows) ? rows : [];
    },
    async insertPunch(row) {
      const post = function (body) {
        return supabase.rest({ method: "POST", path: TABLE, query: "on_conflict=id", prefer: "resolution=ignore-duplicates,return=representation", body: body });
      };
      let rows;
      try {
        rows = await post(row);
      } catch (err) {
        /* the 08j columns are not on the table yet: save the punch without them */
        if (!clock.missingColumn(err)) throw err;
        rows = await post(clock.withoutOfflineColumns(row));
      }
      return Array.isArray(rows) ? rows[0] || null : rows;
    },
    async listPunches(from, to) {
      const get = function (cols) {
        const query = "select=" + cols.join(",") + "&work_date=gte." + enc(from) + "&work_date=lte." + enc(to)
          + "&order=work_date.desc,punched_at.asc&limit=5000";
        return supabase.rest({ method: "GET", path: TABLE, query: query });
      };
      let rows;
      const withOp = clock.LIST_COLUMNS.concat(hrOperator.DECISION_COLUMNS);
      try { rows = await get(withOp); } catch (err) {
        if (!clock.missingColumn(err)) throw err;
        const aboutOperator = /login_email|operator_emp_id|operator_name/.test(JSON.stringify(err.details || err.message || ""));
        if (!aboutOperator) {
          rows = await get(clock.BASE_LIST_COLUMNS);
        } else {
          try { rows = await get(clock.LIST_COLUMNS); } catch (err2) {
            if (!clock.missingColumn(err2)) throw err2;
            rows = await get(clock.BASE_LIST_COLUMNS);
          }
        }
      }
      return Array.isArray(rows) ? rows : [];
    },
    async patchPunches(ids, fromStatus, patch) {
      const go = function (cols, body) {
        const query = "id=in.(" + ids.map(enc).join(",") + ")&status=eq." + enc(fromStatus) + "&select=" + cols.join(",");
        return supabase.rest({ method: "PATCH", path: TABLE, query: query, prefer: "return=representation", body: body });
      };
      const withOp = clock.LIST_COLUMNS.concat(hrOperator.DECISION_COLUMNS);
      let rows;
      try { rows = await go(withOp, patch); } catch (err) {
        if (!clock.missingColumn(err)) throw err;
        const slim = hrOperator.stripDecisionColumns(patch);
        try { rows = await go(clock.LIST_COLUMNS, slim); } catch (err2) {
          if (!clock.missingColumn(err2)) throw err2;
          rows = await go(clock.BASE_LIST_COLUMNS, slim);
        }
      }
      return Array.isArray(rows) ? rows : [];
    },
  };
}

/* Wrong employee numbers: at most 8 per phone and per name in 15 minutes. */
function makeThrottle(max, windowMs) {
  const hits = new Map();
  return {
    blocked(key, nowMs) {
      const rec = hits.get(key);
      if (!rec || nowMs - rec.start > windowMs) return false;
      return rec.n >= max;
    },
    miss(key, nowMs) {
      let rec = hits.get(key);
      if (!rec || nowMs - rec.start > windowMs) rec = { n: 0, start: nowMs };
      rec.n += 1;
      hits.set(key, rec);
      if (hits.size > 5000) hits.clear();
    },
  };
}

/* Signs the public ids. Same derivation as the session secret: no new key. */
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
  const throttle = deps.throttle || makeThrottle(8, 15 * 60 * 1000);

  const secretOf = function () { return deps.secret !== undefined ? deps.secret : defaultSecret(); };

  async function liveRoster(at) {
    const [emps, dead] = await Promise.all([store.employees(), store.tombstones()]);
    const list = clock.rosterOf(emps, { tombstones: dead, sepRoster: sepRoster(), today: clock.manilaDate(at), secret: secretOf(), also: clock.PHONE_ONLY_IDS });
    const byId = {};
    emps.forEach(function (e) { if (e && e.id) byId[e.id] = e; });
    return { list: list, byId: byId };
  }

  async function roster() {
    const at = now();
    const today = clock.manilaDate(at);
    const [r, projects, day] = await Promise.all([
      liveRoster(at),
      store.projects(),
      typeof store.latestDay === "function" ? store.latestDay(today).catch(function () { return null; }) : null,
    ]);
    const rows = (day && day.rows) || {};
    /* 08n: each person's site and the pinned sites, so the phone can warn a
       worker far from their site, with or without signal. No numbers, rates
       or 201 ids: the site report already shows who works where. */
    const people = r.list.map(function (p) { return { id: p.id, name: p.name, site: clock.siteFor(r.byId[p.empId], rows[p.empId]) }; });
    return json(200, { ok: true, now: at.toISOString(), today: today, people: people, sites: clock.rosterSites(clock.pinnedSites(projects)) });
  }

  async function punch(body, event) {
    const at = now();
    const ip = clock.clientIp(event.headers) || "unknown";
    const pid = String(body.empId || "").trim().slice(0, 40);
    const t = at.getTime();
    if (throttle.blocked("ip:" + ip, t) || (pid && throttle.blocked("emp:" + pid, t))) {
      return json(429, { code: "rate_limited", error: "Too many wrong employee numbers. Wait 15 minutes or ask HR." });
    }
    const id = clock.punchId(body.clientId);
    if (id) {
      /* the phone retrying a punch the server already has */
      const had = await store.getPunch(id);
      if (had) return json(200, Object.assign(clock.receipt(had), { repeat: true, now: at.toISOString() }));
    }
    /* the opaque id from the list → the active 201 file it stands for */
    const r = pid ? await liveRoster(at) : { list: [], byId: {} };
    const hit = r.list.filter(function (p) { return p.id === pid; })[0];
    const live = hit ? r.byId[hit.empId] || null : null;
    const sites = clock.pinnedSites(await store.projects());
    let otIns = [];
    if (live && String(body.kind || "").toLowerCase() === "ot_out" && typeof store.lastOtIns === "function") {
      try { otIns = await store.lastOtIns(live.id); } catch (e) { otIns = []; /* the time of day decides the date */ }
    }
    const made = clock.punchRow(body, live, {
      ip: ip,
      userAgent: (event.headers && (event.headers["user-agent"] || event.headers["User-Agent"])) || "",
    }, at, sites, otIns);
    if (made.status !== 200) {
      if (made.error.code === "wrong_emp_no") {
        throttle.miss("ip:" + ip, t);
        throttle.miss("emp:" + pid, t);
      }
      return json(made.status, made.error);
    }
    await store.putPhoto(made.row.photo_path, made.photo);
    let saved;
    try {
      saved = await store.insertPunch(made.row);
    } catch (err) {
      if (!clock.isOtKind(made.row.kind) || !clock.kindNotReady(err)) throw err;
      return json(503, { code: "ot_not_ready", error: "OT in and OT out are not open yet. Tell HR. Wala pa maablihi ang OT in ug OT out. Sultihi ang HR." });
    }
    if (!saved) {
      const had = await store.getPunch(made.row.id);
      return json(200, Object.assign(clock.receipt(had || made.row), { repeat: true, now: at.toISOString() }));
    }
    /* the row as built: a table without the 08j columns returns it without counted_at */
    return json(200, Object.assign(clock.receipt(Object.assign({}, made.row, saved)), { now: at.toISOString() }));
  }

  async function list(body) {
    const range = clock.rangeOf(body, now());
    if (range.error) return json(400, range.error);
    const rows = await store.listPunches(range.from, range.to);
    const paths = rows.map(function (r) { return r.photo_path; }).filter(Boolean);
    let photos = {};
    if (body.photos !== false) {
      try { photos = await store.signPhotos(paths); } catch (e) { photos = {}; }
    }
    return json(200, { ok: true, from: range.from, to: range.to, rows: rows, photos: photos });
  }

  async function decide(body, who, event) {
    const actor = hrOperator.actorFrom(event, who, now());
    if (!actor.ok) return json(actor.status || 401, actor.body);
    const d = clock.decision(body, hrOperator.forDecision(who, actor), now());
    if (d.error) return json(400, d.error);
    const rows = await store.patchPunches(d.ids, d.from, d.patch);
    return json(200, { ok: true, rows: rows, changed: rows.length });
  }

  return async function handler(event) {
    try {
      if (event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
      if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
      const body = JSON.parse(event.body || "{}");
      const action = String(body.action || "").trim();
      if (action === "roster") return await roster();
      if (action === "punch") return await punch(body, event);
      const who = session(event);
      if (!who) return json(401, { code: "needs_reauth", error: "Sign in to the HR portal first." });
      if (action === "list") return await list(body);
      if (action === "backup-status") {
        const status = await selfieBackup.readStatus();
        return json(200, status);
      }
      if (action === "decide") return await decide(body, who, event);
      return json(400, { code: "bad_request", error: "Unknown action." });
    } catch (err) {
      const code = err && err.statusCode ? err.statusCode : err instanceof SyntaxError ? 400 : 500;
      return json(code, { code: "server_error", error: (err && err.message) || "Something went wrong." });
    }
  };
}

exports.handler = require("../lib/claude-view").guard(makeHandler(), { reads: ["roster", "list", "backup-status"] });
exports.makeHandler = makeHandler;
exports.defaultStore = defaultStore; /* tests: the fallback for a table without the 08j columns */
