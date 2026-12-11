"use strict";

/**
 * Key-gated create / edit of Motorpool VRFs that are still Requested.
 * Numbering goes through motorpool_issue_record, the same RPC the New VRF
 * form uses. This module does not approve, liquidate, cancel, or print.
 */

const crypto = require("crypto");
const { createLimiter } = require("./rate-limit");
const { formatManilaIso, manilaDate } = require("./manila");
const vrfRequest = require("../../public/vrf-request");

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "Authorization, Content-Type",
  "access-control-max-age": "86400",
};

const RECORD_SELECT = "id,kind,reserve_no,vrf_no,live,year,month,data,updated_at";

function httpError(statusCode, code, message, extra) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (extra) Object.assign(err, extra);
  return err;
}

function headerValue(headers, name) {
  const h = headers || {};
  const want = String(name).toLowerCase();
  for (const key of Object.keys(h)) {
    if (String(key).toLowerCase() === want) return h[key];
  }
  return "";
}

function bearerToken(event) {
  const auth = String(headerValue(event && event.headers, "authorization") || "").trim();
  const match = /^Bearer\s+(\S+)/i.exec(auth);
  return match ? match[1].trim() : "";
}

function sha256Hex(value) {
  return crypto.createHash("sha256").update(String(value), "utf8").digest("hex");
}

function configuredHash(env) {
  const raw = String((env && env.VRF_API_KEY_SHA256) || "")
    .trim()
    .toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(raw)) return "";
  return raw;
}

/** Constant-time compare of two hex digests. A length mismatch still burns a compare. */
function hashesEqual(presentedHex, expectedHex) {
  const left = Buffer.from(String(presentedHex || ""), "utf8");
  const right = Buffer.from(String(expectedHex || ""), "utf8");
  if (left.length !== right.length) {
    if (left.length > 0) crypto.timingSafeEqual(left, left);
    return false;
  }
  if (left.length === 0) return false;
  return crypto.timingSafeEqual(left, right);
}

function authorize(event, env) {
  const expected = configuredHash(env);
  if (!expected) {
    return {
      ok: false,
      status: 503,
      body: {
        error: "VRF API is not configured. Set VRF_API_KEY_SHA256 on Netlify.",
        code: "not_configured",
      },
    };
  }
  const presented = bearerToken(event);
  const digest = sha256Hex(presented);
  const matches = hashesEqual(digest, expected);
  if (!presented || !matches) {
    return { ok: false, status: 401, body: { error: "Unauthorized", code: "unauthorized" } };
  }
  return { ok: true };
}

function defaultLog(entry) {
  const safe = {
    fn: "vrf-api",
    action: entry && entry.action ? entry.action : "",
    vrf: entry && entry.vrf ? entry.vrf : "",
    code: entry && entry.code ? entry.code : "",
    status: entry && entry.status ? entry.status : 0,
  };
  console.log(JSON.stringify(safe));
}

function versionCheck(reserve, updatedAt, body) {
  body = body || {};
  const sentAt = body.updatedAt != null ? body.updatedAt : body.updated_at;
  const sentRev = body.rev != null ? body.rev : body.version;
  const hasAt = sentAt != null && String(sentAt).trim() !== "";
  const hasRev = sentRev != null && String(sentRev).trim() !== "";
  if (!hasAt && !hasRev) {
    return {
      ok: false,
      status: 400,
      code: "version_required",
      message: "Send updatedAt or rev from get or list.",
    };
  }
  if (hasAt && String(sentAt) !== String(updatedAt || "")) {
    return {
      ok: false,
      status: 409,
      code: "conflict",
      message: "This VRF was changed elsewhere. Reload and try again.",
    };
  }
  if (hasRev && Number(sentRev) !== vrfRequest.revOf(reserve && reserve.rev)) {
    return {
      ok: false,
      status: 409,
      code: "conflict",
      message: "This VRF was changed elsewhere. Reload and try again.",
    };
  }
  return { ok: true };
}

function newSubmissionId() {
  return "api-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
}

/** Name on the API call, otherwise the caller's source, otherwise "api". */
function apiCallerName(body) {
  body = body || {};
  const name = String(body.createdBy || body.by || body.caller || "").trim();
  if (name) return name;
  const source = String(body.source || "").trim();
  if (source) return source;
  return "api";
}

function lockRequested(hold) {
  hold.status = "Requested";
  hold.createdVia = "api";
  if (!hold.source) hold.source = "api";
  hold.approvedBy = "";
  hold.approvedAt = "";
  hold.approvedBudget = null;
  hold.decisionNote = "";
  hold.actual = null;
  hold.liquidatedAt = "";
  hold.vrfNo = "";
  hold.no = "";
  hold.vrfs = [];
  delete hold.approvedVia;
  delete hold.approverNote;
  delete hold.printedAt;
  delete hold.printedAs;
  delete hold.mayPrint;
  delete hold.cancelledAt;
  delete hold.cancelledBy;
  delete hold.cancelOutcome;
  return hold;
}

function publicResult(reserve, meta, extra) {
  const view = vrfRequest.editView(reserve, meta || {});
  return Object.assign({ ok: true }, view, extra || {});
}

async function createVrf(store, body) {
  const checked = vrfRequest.validateCreate(body || {});
  if (!checked.ok) throw httpError(checked.statusCode, checked.code, checked.message);
  const submissionId = String((body && body.submissionId) || "").trim() || newSubmissionId();
  if (body && body.submissionId) {
    const prior = await store.findBySubmission(submissionId);
    if (prior && prior.reserve && String(prior.reserve.vrfNo || "").trim()) {
      return publicResult(prior.reserve, { updatedAt: prior.updatedAt }, { already: true, createdVia: prior.reserve.createdVia || "" });
    }
  }
  const date = checked.date || manilaDate();
  const now = formatManilaIso();
  const hold = lockRequested(
    vrfRequest.buildHold({
      date: date,
      veh: checked.veh,
      work: checked.work,
      project: body.project,
      purpose: body.purpose || body.draftPurpose || "",
      odo: body.odo || body.draftOdo || "",
      lines: checked.lines,
      litres: body.litres,
      budget: checked.total,
      requestedBy: checked.requestedBy,
      requestedByEmpNo: body.requestedByEmpNo,
      submissionId: submissionId,
      source: body.source,
      sourceNo: body.sourceNo,
      driver: body.driver,
      gauge: body.gauge,
      receipt: body.receipt,
      jo: body.jo,
      needBy: body.needBy,
      createdVia: "api",
      createdAt: now,
      createdBy: apiCallerName(body),
      submittedAt: now,
    })
  );
  hold.createdAt = now;
  hold.createdBy = apiCallerName(body);
  hold.submittedAt = now;
  const year = String(date).slice(0, 4);
  const issued = await store.issue(
    {
      kind: "issue",
      year: year,
      reserve: hold,
      device: "vrf-api",
      user: hold.requestedBy,
      build: vrfRequest.BUILD,
    },
    vrfRequest.BUILD
  );
  const reserve = (issued && issued.reserve) || null;
  if (!reserve || !String(reserve.vrfNo || issued.vrf || "").trim()) {
    throw httpError(502, "not_confirmed", "The VRF was not numbered. Nothing else was changed.");
  }
  if (String(reserve.status || "") !== "Requested") {
    throw httpError(500, "bad_request", "A new VRF must stay Requested.");
  }
  return publicResult(reserve, { updatedAt: issued.updatedAt, vrf: issued.vrf, reserve: issued.reserveNo }, {
    createdVia: "api",
    already: false,
  });
}

async function updateVrf(store, body) {
  body = body || {};
  const found = await store.findReserve({
    vrf: body.vrf != null ? body.vrf : body.vrfNumber,
    reserve: body.reserve != null ? body.reserve : body.no,
  });
  if (!found || !found.reserve) throw httpError(404, "not_found", "That VRF is not on file.");
  const block = vrfRequest.editBlock(found.reserve);
  if (block) {
    throw httpError(409, "not_editable", block + " VRFs cannot be edited.", { statusName: block });
  }
  const version = versionCheck(found.reserve, found.updatedAt, body);
  if (!version.ok) throw httpError(version.status, version.code, version.message);
  const by = String(body.by || body.editedBy || "").trim();
  const applied = vrfRequest.applyUpdate(found.reserve, body, { at: formatManilaIso(), by: by });
  if (!applied.ok) throw httpError(applied.statusCode || 400, applied.code, applied.message, { statusName: applied.status });
  if (!applied.changed) {
    return publicResult(found.reserve, { updatedAt: found.updatedAt }, { changed: false, ignored: applied.ignored });
  }
  const saved = await store.saveReserve(applied.reserve, found.updatedAt);
  return publicResult(saved.reserve || applied.reserve, { updatedAt: saved.updatedAt }, {
    changed: true,
    ignored: applied.ignored,
  });
}

async function getVrf(store, body) {
  const found = await store.findReserve({
    vrf: body.vrf != null ? body.vrf : body.vrfNumber,
    reserve: body.reserve != null ? body.reserve : body.no,
  });
  if (!found || !found.reserve) throw httpError(404, "not_found", "That VRF is not on file.");
  return publicResult(found.reserve, { updatedAt: found.updatedAt });
}

async function listVrfs(store, body) {
  let limit = parseInt(body && body.limit, 10);
  if (!isFinite(limit) || limit < 1) limit = 50;
  if (limit > 100) limit = 100;
  const rows = await store.listRequested(limit);
  return {
    ok: true,
    vrfs: (rows || []).map(function (row) {
      return vrfRequest.editView(row.reserve, { updatedAt: row.updatedAt });
    }),
  };
}

function createSupabaseStore() {
  const supabase = require("./supabase");

  function rowView(row) {
    if (!row || !row.data) return null;
    return { reserve: row.data, updatedAt: row.updated_at || null, id: row.id };
  }

  async function readRows(query) {
    const rows = await supabase.rest({
      method: "GET",
      path: "/rest/v1/motorpool_records",
      query: query,
    });
    return Array.isArray(rows) ? rows : [];
  }

  return {
    async issue(spec, build) {
      let result;
      try {
        result = await supabase.issueRecord(spec, build);
      } catch (err) {
        if (supabase.isMissingRpc(err)) {
          throw httpError(503, "numbering_unavailable", "VRF numbering is not available. motorpool_issue_record is not installed.");
        }
        throw err;
      }
      const no = String((result && (result.reserveNo || (result.reserve && result.reserve.no))) || "");
      const vrf = String((result && (result.vrfNo || result.vrf || (result.reserve && result.reserve.vrfNo))) || "");
      let reserve = result && result.reserve;
      let updatedAt = null;
      if (no) {
        const rows = await readRows("id=eq." + encodeURIComponent("reserve:" + no) + "&select=" + encodeURIComponent(RECORD_SELECT));
        if (rows[0] && rows[0].data) {
          reserve = rows[0].data;
          updatedAt = rows[0].updated_at || null;
        }
      }
      return { result: result, reserve: reserve, vrf: vrf, reserveNo: no, updatedAt: updatedAt };
    },
    async findReserve(query) {
      const vrf = String(query && query.vrf != null ? query.vrf : "").trim().replace(/^vrf[\s-]*/i, "");
      const reserveNo = String(query && query.reserve != null ? query.reserve : "").trim().replace(/^rsv[\s-]*/i, "");
      if (!vrf && !reserveNo) throw httpError(400, "bad_request", "Send a vrf number or a reserve number.");
      let rows = [];
      if (reserveNo) {
        rows = await readRows(
          "kind=eq.reserve&reserve_no=eq." + encodeURIComponent(reserveNo) + "&select=" + encodeURIComponent(RECORD_SELECT) + "&limit=5"
        );
      } else {
        rows = await readRows(
          "kind=eq.reserve&vrf_no=eq." + encodeURIComponent(vrf) + "&select=" + encodeURIComponent(RECORD_SELECT) + "&limit=5"
        );
      }
      const live = rows.filter(function (row) {
        return row && row.data && row.data.status !== "Archived" && row.data.status !== "Rejected";
      });
      if (live.length > 1) throw httpError(409, "ambiguous", "More than one reserve matches that number.");
      return rowView(live[0] || rows[0]);
    },
    async findBySubmission(submissionId) {
      const id = String(submissionId || "").trim();
      if (!id) return null;
      const rows = await readRows(
        "kind=eq.reserve&data-%3E%3EsubmissionId=eq." +
          encodeURIComponent(id) +
          "&select=" +
          encodeURIComponent(RECORD_SELECT) +
          "&limit=2"
      );
      return rowView(rows[0]);
    },
    async listRequested(limit) {
      const rows = await readRows(
        "kind=eq.reserve&data-%3E%3Estatus=eq.Requested&select=" +
          encodeURIComponent(RECORD_SELECT) +
          "&order=updated_at.desc&limit=" +
          encodeURIComponent(String(limit))
      );
      return rows
        .map(rowView)
        .filter(Boolean)
        .filter(function (row) {
          return vrfRequest.editBlock(row.reserve) == null;
        });
    },
    async saveReserve(reserve, expectUpdatedAt) {
      const id = "reserve:" + reserve.no;
      const year = String(reserve.date || "").slice(0, 4);
      let out;
      try {
        out = await supabase.rest({
          method: "PATCH",
          path: "/rest/v1/motorpool_records",
          query: "id=eq." + encodeURIComponent(id) + "&updated_at=eq." + encodeURIComponent(String(expectUpdatedAt || "")),
          prefer: "return=representation",
          body: {
            data: reserve,
            live: reserve.status !== "Rejected" && reserve.status !== "Archived" && reserve.archived !== true,
            vrf_no: String(reserve.vrfNo || ""),
            reserve_no: String(reserve.no),
            year: year || null,
          },
        });
      } catch (err) {
        if (err && (err.code === "vrf_changed_elsewhere" || err.statusCode === 409)) {
          throw httpError(409, "conflict", "This VRF was changed elsewhere. Reload and try again.");
        }
        throw err;
      }
      if (!Array.isArray(out) || !out.length) {
        throw httpError(409, "conflict", "This VRF was changed elsewhere. Reload and try again.");
      }
      return { reserve: out[0].data, updatedAt: out[0].updated_at || null };
    },
  };
}

function createHandler(deps) {
  deps = deps || {};
  let store = deps.store || null;
  function getStore() {
    if (!store) store = createSupabaseStore();
    return store;
  }
  const env = deps.env || process.env;
  const log = deps.log || defaultLog;
  const limiter =
    deps.limiter ||
    createLimiter({
      windowMs: 60 * 1000,
      max: 60,
      message: "Too many requests. Try again in a moment.",
    });

  function reply(status, body) {
    return {
      statusCode: status,
      headers: Object.assign({ "content-type": "application/json; charset=utf-8" }, CORS),
      body: JSON.stringify(body || {}),
    };
  }

  return async function handler(event) {
    const method = event && event.httpMethod;
    let action = "";
    try {
      if (method === "OPTIONS") return { statusCode: 204, headers: CORS, body: "" };
      if (method !== "POST" && method !== "GET") {
        return reply(405, { error: "Method not allowed", code: "method_not_allowed" });
      }
      try {
        limiter(event);
      } catch (err) {
        return reply(429, { error: (err && err.message) || "Too many requests. Try again in a moment.", code: "rate_limited" });
      }
      const auth = authorize(event, env);
      if (!auth.ok) {
        log({ action: "", code: auth.body.code, status: auth.status });
        return reply(auth.status, auth.body);
      }

      let body = {};
      if (method === "GET") {
        body = Object.assign({}, (event && event.queryStringParameters) || {});
      } else {
        try {
          body = event && event.body ? JSON.parse(event.body) : {};
        } catch (err) {
          return reply(400, { error: "Body must be JSON", code: "bad_request" });
        }
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return reply(400, { error: "Body must be a JSON object", code: "bad_request" });
      }
      action = String(body.action || "").trim().toLowerCase();
      if (method === "GET" && action !== "get" && action !== "list") {
        return reply(405, { error: "Method not allowed", code: "method_not_allowed" });
      }
      if (!action) return reply(400, { error: "action is required", code: "bad_request" });

      let result;
      const db = getStore();
      if (action === "create") result = await createVrf(db, body);
      else if (action === "update") result = await updateVrf(db, body);
      else if (action === "get") result = await getVrf(db, body);
      else if (action === "list") result = await listVrfs(db, body);
      else return reply(400, { error: "Unknown action", code: "bad_request" });

      log({ action: action, vrf: result.vrf || "", code: "ok", status: 200 });
      return reply(200, result);
    } catch (err) {
      const status = err && err.statusCode ? err.statusCode : 500;
      const code = (err && err.code) || "error";
      log({ action: action, vrf: "", code: code, status: status });
      const payload = { error: (err && err.message) || "Request failed", code: code };
      if (err && err.statusName) payload.status = err.statusName;
      return reply(status, payload);
    }
  };
}

module.exports = {
  CORS,
  authorize,
  bearerToken,
  configuredHash,
  createHandler,
  createSupabaseStore,
  createVrf,
  hashesEqual,
  listVrfs,
  sha256Hex,
  updateVrf,
  versionCheck,
};
