"use strict";

const { json, requireSession } = require("../lib/session");
const cancelGuard = require("../lib/cancel-guard");
const { parsePath, assertCollection, requiresFullWrite, normalizeListFilters } = require("../lib/collections");
const {
  acquireLock,
  deleteDoc,
  getDoc,
  isMissingRpc,
  isReloadPage,
  issueRecord,
  listCollection,
  listIds,
  listPhotoMeta,
  listPhotoData,
  putReserveRecord,
  readBootPack,
  readRecord,
  recordsAvailable,
  rest,
  saveLedgerVrf,
  setDoc,
  setDocIfUpdatedAt,
  allocWsNo,
  allocSlipNo,
  slipPriors,
} = require("../lib/supabase");
const { listStaff } = require("../lib/staff-list");
const { zipped } = require("../lib/boot-pack");
const { applyClientMerge } = require("../lib/doc-merge");
const { normalizeIssueSpec, normalizeProjectWrite } = require("../lib/project-name");
const { gateWrite, mergeAppConfig, screenClientSet } = require("../lib/vrf-issue");
const { formatManilaIso } = require("../lib/manila");
const { financeLiquidationForVrf } = require("../lib/finance-link");
const { assignSlipOnSpec } = require("../lib/ws-number");
const { approvalCandidate, finishApproval } = require("../lib/approval-heal");
const { approvePendingVrf, createSupabaseStore } = require("../lib/approve-from-hold");

/* A save that turned a Requested reserve into Approved without posting its
   lines (Grok, 12 and 14 Dec 2026) is finished here: lines posted, fuel WS
   numbered, audit line added. A failure is reported and never fails the save. */
async function postMissedApproval(reserveNo, before) {
  if (!reserveNo || !before) return null;
  try {
    const out = await finishApproval(reserveNo, before, {
      readRecord,
      approve: (body) => approvePendingVrf(createSupabaseStore(), body),
    });
    if (out && out.posted) {
      console.log("[db] approval posted after save", JSON.stringify(out));
      return out;
    }
    return null;
  } catch (err) {
    console.warn("[db] approval saved but its lines were not posted", reserveNo, err && err.message);
    return { posted: false, reserve: String(reserveNo), error: (err && err.message) || "post failed" };
  }
}

function snapshotFromRow(id, row) {
  if (!row) {
    return { id, exists: false, data: null, updated_at: null };
  }
  return {
    id: row.id || id,
    exists: true,
    data: row.data,
    updated_at: row.updated_at || null,
  };
}

const handler = async (event) => {
  try {
    if (event.httpMethod === "OPTIONS") {
      return { statusCode: 204, body: "" };
    }
    if (event.httpMethod !== "POST") {
      return json(405, { error: "Method not allowed" });
    }

    const session = requireSession(event);

    const body = JSON.parse(event.body || "{}");
    const op = body.op;
    const tz = { timezone: "Asia/Manila", serverTime: formatManilaIso() };

    if (op === "get") {
      const { collection, id } = parsePath(body.path, body.id);
      const row = await getDoc(collection, id);
      return json(200, { ...snapshotFromRow(id, row), collection, ...tz });
    }

    if (op === "set") {
      const { collection, id } = parsePath(body.path, body.id);
      if (body.data === undefined) {
        return json(400, { error: "data is required" });
      }
      if (requiresFullWrite(collection, id) && body.merge) {
        return json(400, { error: "config/app requires a full-field write" });
      }
      const gated = gateWrite({ op: "set", collection, build: body.build });
      if (gated) return json(gated.statusCode, { error: gated.error, code: gated.code });
      const screened = screenClientSet(collection, id);
      if (screened) return json(screened.statusCode, { error: screened.error, code: screened.code });
      if (collection === "config" && id === "app" && body.data && typeof body.data === "object") {
        const existing = await getDoc(collection, id);
        body.data = mergeAppConfig(existing && existing.data, body.data);
      }
      body.data = normalizeProjectWrite(collection, id, body.data);
      const row = await setDoc(collection, id, body.data, {
        merge: Boolean(body.merge),
      });
      return json(200, { ...snapshotFromRow(id, row), collection, ...tz });
    }

    if (op === "delete") {
      const { collection, id } = parsePath(body.path, body.id);
      const gated = gateWrite({ op: "delete", collection, build: body.build });
      if (gated) return json(gated.statusCode, { error: gated.error, code: gated.code });
      await deleteDoc(collection, id);
      return json(200, { ok: true, collection, id, exists: false, ...tz });
    }

    if (op === "acquire") {
      const { collection, id } = parsePath(body.path, body.id);
      const holder =
        (body.holder && String(body.holder).trim()) ||
        (body.options && body.options.holder && String(body.options.holder).trim()) ||
        "";
      if (!holder) {
        return json(400, { error: "holder is required", acquired: false });
      }
      const result = await acquireLock(collection, id, holder, body.ttlSeconds);
      const acquired = result && result.acquired === true;
      return json(200, {
        acquired,
        holder: result ? result.holder : holder,
        expires_at: result ? result.expires_at : null,
        collection,
        id,
        ...tz,
      });
    }

    if (op === "merge") {
      const spec = body.spec;
      if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
        return json(400, { error: "spec is required", code: "bad_request" });
      }
      /* Cancellation approvals: the Office passcode rides beside the spec and
         is never stored. lib/cancel-guard.js checks it inside writeRecord. */
      const approverPass = spec.approverPass;
      delete spec.approverPass;
      let cfgPass = "";
      if (approverPass) {
        const cfg = await getDoc("config", "app").catch(() => null);
        cfgPass = (cfg && cfg.data && cfg.data.pass) || "";
      }
      const cancelCtx = {
        approver: cancelGuard.isApprover(session, { pass: approverPass, cfgPass }),
        by: session.name || session.full_name || session.email || "",
      };
      /* await: a throw inside this callback (liquidation proof, stale save)
         must be caught below. Returning the promise lets it escape the try,
         and Netlify then answers 502 with no error field. */
      return await cancelGuard.runWithContext(cancelCtx, async () => {
      if (!spec.user) {
        spec.user = session.name || session.full_name || session.email || session.sub || "";
      }
      if (!spec.at) spec.at = formatManilaIso();
      const gated = gateWrite({ op: "merge", build: body.build });
      if (gated) return json(gated.statusCode, { error: gated.error, code: gated.code });
      /* The browser sends the build beside the spec. Numbering checks spec.build,
         so an empty spec.build must not reach that check after the gate passed. */
      if (body.build) spec.build = String(body.build);
      const normalized = normalizeIssueSpec(spec);
      if (normalized !== spec) {
        Object.keys(spec).forEach((key) => {
          delete spec[key];
        });
        Object.assign(spec, normalized);
      }
      if (await recordsAvailable()) {
        const approvingNo = approvalCandidate(spec);
        let approvalBefore = null;
        if (approvingNo) {
          try {
            approvalBefore = await readRecord("reserve:" + approvingNo);
          } catch (readErr) {
            approvalBefore = null;
          }
        }
        /* The live issue function numbers a new reserve and patches an existing
           one. It has no ledger branch: a kind "ledger" call falls through and
           inserts another reserve. Reserve patches also drop fields the SQL
           allow-list does not name (audit, printedAt, duplicateOf). Those two
           kinds are written one record at a time here, and still work when
           motorpool_approve_vrf is not installed. */
        const slipIo = {
          allocWsRpc: allocWsNo,
          allocSlipRpc: allocSlipNo,
          slipPriors: slipPriors,
          async getRecord(collection, id) {
            const row = await getDoc(collection, id);
            if (!row || row.data == null) return { data: null, updated_at: null };
            return { data: row.data, updated_at: row.updated_at || null };
          },
          async cas(collection, id, data, updatedAt) {
            return setDocIfUpdatedAt(collection, id, data, updatedAt);
          },
          async set(collection, id, data) {
            return setDoc(collection, id, data);
          },
        };
        if (spec.kind === "receipt") {
          const result = await applyClientMerge(spec, slipIo);
          return json(200, Object.assign({ ok: true }, result || {}, tz));
        }
        const wsNo = await assignSlipOnSpec(spec, slipIo);
        const slipFields = {
          wsNo: wsNo || "",
          iwsNo: (spec.reserve && spec.reserve.iwsNo) || "",
          rsNo: (spec.reserve && spec.reserve.rsNo) || "",
          frsNo: (spec.reserve && spec.reserve.frsNo) || "",
        };
        if (spec.kind === "ledger") {
          const result = await saveLedgerVrf(spec);
          return json(200, Object.assign({ ok: true }, slipFields, result || {}, tz));
        }
        if (spec.kind === "reserve") {
          const result = await putReserveRecord(spec);
          if (!result || result.reserveNo == null || String(result.reserveNo) === "") {
            return json(409, { error: "Reserve number is required", code: "vrf_mismatch" });
          }
          const approvalPosted = await postMissedApproval(approvingNo, approvalBefore);
          return json(200, Object.assign({ ok: true }, slipFields, result, approvalPosted ? { approvalPosted } : {}, tz));
        }
        try {
          const result = await issueRecord(spec, spec.build || body.build || "");
          /* motorpool_issue_record's allow-list does not copy slip numbers onto
             the reserve. The ledger rows already carry them. Put them on the
             reserve without touching the other fields. */
          if (spec.reserve && spec.reserve.no != null && String(spec.reserve.no) !== "" &&
              (slipFields.wsNo || slipFields.iwsNo || slipFields.rsNo || slipFields.frsNo)) {
            const patch = { no: spec.reserve.no };
            if (slipFields.wsNo) patch.wsNo = slipFields.wsNo;
            if (slipFields.iwsNo) patch.iwsNo = slipFields.iwsNo;
            if (slipFields.rsNo) patch.rsNo = slipFields.rsNo;
            if (slipFields.frsNo) patch.frsNo = slipFields.frsNo;
            try {
              await putReserveRecord({ reserve: patch, year: spec.year });
            } catch (stampErr) {
              /* The numbers are on the ledger rows and in this response. */
            }
          }
          const approvalPosted = await postMissedApproval(approvingNo, approvalBefore);
          return json(200, Object.assign({ ok: true }, slipFields, result || {}, approvalPosted ? { approvalPosted } : {}, tz));
        } catch (err) {
          if (isReloadPage(err)) {
            return json(409, { error: "Reload the page", code: "stale_client" });
          }
          if (!isMissingRpc(err)) throw err;
        }
      }
      const io = {
        async getRecord(collection, id) {
          const row = await getDoc(collection, id);
          if (!row || row.data == null) return { data: null, updated_at: null };
          return { data: row.data, updated_at: row.updated_at || null };
        },
        async cas(collection, id, data, updatedAt) {
          return setDocIfUpdatedAt(collection, id, data, updatedAt);
        },
        async set(collection, id, data) {
          const row = await setDoc(collection, id, data);
          return row;
        },
        async listIds(collection) {
          return listIds(collection);
        },
        async acquire(collection, id, holder) {
          return acquireLock(collection, id, holder, 15);
        },
        allocWsRpc: allocWsNo,
        allocSlipRpc: allocSlipNo,
        slipPriors: slipPriors,
      };
      const result = await applyClientMerge(spec, io);
      return json(200, Object.assign({ ok: true }, result, tz));
      });
    }

    if (op === "boot") {
      /* The first load in one trip. HR's names go only to a person signed in by name, as in staff.js. */
      const named = session && (session.method === "supabase" || session.method === "view");
      const pack = await readBootPack(named ? () => listStaff({ rest, today: tz.serverTime.slice(0, 10) }) : null);
      if (!pack) return json(200, { pack: null, ...tz });
      return json(200, { pack, ...tz });
    }

    if (op === "listIds") {
      const collection = assertCollection(body.collection || body.name);
      const ids = await listIds(collection);
      return json(200, { collection, ids, ...tz });
    }

    if (op === "photoMeta") {
      const owner = String(body.owner || "").trim();
      if (!owner) return json(400, { error: "owner is required" });
      const docs = await listPhotoMeta(owner);
      return json(200, { owner, docs, ...tz });
    }

    if (op === "photoData") {
      /* One VRF's pictures in one read. fit=thumb for the open sheet,
         fit=print for the form. The original stays on the row for a tap. */
      const ids = Array.isArray(body.ids) ? body.ids : [];
      const fit = body.fit === "print" ? "print" : "thumb";
      const docs = await listPhotoData(ids, fit);
      return json(200, { docs, fit, ...tz });
    }

    if (op === "financeLiq") {
      /* Read-only: Finance liquidation receipts linked to one VRF. */
      const result = await financeLiquidationForVrf(body.vrf, body.refs);
      return json(200, { ...result, ...tz });
    }

    if (op === "list") {
      const collection = assertCollection(body.collection || body.name);
      const filters = normalizeListFilters(body.filters || body.where);
      const rows = await listCollection(collection, filters);
      return json(200, {
        collection,
        docs: rows.map((row) => snapshotFromRow(row.id, row)),
        filters,
        ...tz,
      });
    }

    return json(400, { error: `Unknown op: ${op}` });
  } catch (err) {
    const status = err.statusCode || 500;
    const payload = { error: err.message || "Database error" };
    if (err && err.code) payload.code = err.code;
    return json(status, payload);
  }
};

exports.handler = zipped(require("../lib/claude-view").guard(handler, { key: "op", reads: ["boot", "get", "list", "listIds", "photoMeta", "photoData", "financeLiq"] }));
