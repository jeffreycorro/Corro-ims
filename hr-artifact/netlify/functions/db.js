"use strict";

const { json, requireSession } = require("../lib/session");
const { canAccessHr } = require("../lib/hr-access");
const { parsePath, assertCollection } = require("../lib/collections");
const {
  acquireLock,
  deleteDoc,
  getDoc,
  listCollection,
  preserveDailySignatures,
  setDoc,
  shedDailySignatureBytes,
} = require("../lib/supabase");
const { formatManilaIso } = require("../lib/manila");
const tombstones = require("../lib/employee-tombstones");
const leaveNumbers = require("../../public/hr-leave-numbers");
const caNumbers = require("../../public/hr-ca-numbers");
const memoNumbers = require("../../public/hr-memo-numbers");
const reminderNumbers = require("../../public/hr-reminder-numbers");
const hrDisburse = require("../../public/hr-disburse");
const { preserveDailyOt, preserveSignedReport } = require("../../public/hr-ot-sync");
const dmLock = require("../../public/hr-dm-lock");
const dailyMerge = require("../../public/hr-daily-merge");
const printLock = require("../../public/hr-print-lock");
const signRequest = require("../lib/sign-request");
const hrOperator = require("../lib/hr-operator");
const committee = require("../lib/committee");
const dailyLog = require("../lib/daily-edit-log");

/* Who a reasoned phone-time edit is filed under (2026-12-09f). */
function sessionName(session) {
  if (!session || typeof session !== "object") return "";
  /* The shared password gate has no person: keep the name the screen typed. */
  if (session.method === "password" || session.sub === "gate") return "";
  return String(session.name || session.fullName || session.email || "").trim();
}

function presentDaily(doc, session) {
  if (!doc || typeof doc !== "object") return doc;
  return printLock.redact(doc, session);
}

function hrDisburseRows(rows) {
  const out = {};
  (rows || []).forEach(function (row) {
    if (!row || !row.id) return;
    const data = row.data && typeof row.data === "object" ? row.data : {};
    out[row.id] = Object.assign({ id: data.id || row.id }, data);
  });
  return out;
}

function storeFromRows(rows) {
  return leaveNumbers.rowsToStore(rows);
}

async function rejectDuplicateLeaveNumber(collection, id, data) {
  if (!data || !data.no) return null;
  if (collection !== "leaves" && collection !== "docreg") return null;
  if (collection === "docreg" && !leaveNumbers.isLvDocreg(data)) return null;
  const [leaveRows, regRows] = await Promise.all([
    listCollection("leaves"),
    listCollection("docreg"),
  ]);
  const stores = {
    leaves: storeFromRows(leaveRows),
    docreg: storeFromRows(regRows),
  };
  return leaveNumbers.conflictForWrite(collection, id, data, stores);
}

async function rejectDuplicateMemoNumber(collection, id, data) {
  if (!data || !data.no) return null;
  const isMemo = collection === "memos";
  const isCmReg = collection === "docreg" && memoNumbers.isCmDoc(data);
  if (!isMemo && !isCmReg) return null;
  const [memoRows, regRows, filedRows, seriesRow] = await Promise.all([
    listCollection("memos"),
    listCollection("docreg"),
    listCollection("filed"),
    getDoc("series", "CM"),
  ]);
  const stores = memoNumbers.storeFromLists({
    memos: memoRows,
    docreg: regRows,
    filed: filedRows,
    series: seriesRow && seriesRow.data ? { CM: seriesRow.data } : {},
  });
  if (isMemo) {
    const parsed = memoNumbers.parseCm(data.no);
    if (parsed) data.no = memoNumbers.formatCm(parsed.year, parsed.seq, stores);
  }
  return memoNumbers.conflictForWrite(collection, id, data, stores);
}

async function rejectDuplicateReminderNumber(collection, id, data) {
  if (!data) return null;
  const isRem = collection === "reminders";
  const isRm = collection === "docreg" && reminderNumbers.isRmDoc(data);
  if (!isRem && !isRm) return null;
  if (isRem && !data.no && !data.paperNo && !reminderNumbers.parseWr(data.subject)) return null;
  if (isRm && !data.no) return null;
  const [remRows, regRows, filedRows, seriesRow] = await Promise.all([
    listCollection("reminders"),
    listCollection("docreg"),
    listCollection("filed"),
    getDoc("series", "RM"),
  ]);
  const stores = reminderNumbers.storeFromLists({
    reminders: remRows,
    docreg: regRows,
    filed: filedRows,
    series: seriesRow && seriesRow.data ? { RM: seriesRow.data } : {},
  });
  if (isRem && data.no) {
    const parsed = reminderNumbers.parseRm(data.no);
    if (parsed) data.no = reminderNumbers.formatRm(parsed.year, parsed.seq, stores);
  }
  if (isRem && data.paperNo) data.paperNo = reminderNumbers.canonicalPaper(data.paperNo);
  return reminderNumbers.conflictForWrite(collection, id, data, stores);
}

async function retireReminderNumber(collection, id) {
  const existing = await getDoc(collection, id);
  const data = existing && existing.data;
  if (!data) return;
  const isRem = collection === "reminders";
  const isRm = collection === "docreg" && reminderNumbers.isRmDoc(data);
  if (!isRem && !isRm) return;
  const seriesRow = await getDoc("series", "RM");
  const next = reminderNumbers.retireSeries(seriesRow && seriesRow.data, data);
  if (next) await setDoc("series", "RM", next);
}

function serverIo(holder) {
  return {
    async lock() {
      try {
        const result = await acquireLock("series", "CA", holder || "ca", 5);
        return !!(result && result.acquired === true);
      } catch (e) {
        return false;
      }
    },
    async load() {
      const [advances, docreg, filed, series] = await Promise.all([
        listCollection("advances"),
        listCollection("docreg"),
        listCollection("filed"),
        getDoc("series", "CA"),
      ]);
      return {
        advances: caNumbers.rowsToMap(advances),
        docreg: caNumbers.rowsToMap(docreg),
        filed: caNumbers.rowsToMap(filed),
        series: {
          CA:
            (series && series.data) || {
              key: "CA",
              prefix: "CAF",
              pad: 4,
              pattern: "{PREFIX}{YYYY}-{NNNN}",
            },
        },
      };
    },
    async readAdvance(id) {
      const row = await getDoc("advances", id);
      return row && row.data ? row.data : null;
    },
    async writeAdvance(rec) {
      const payload = Object.assign({}, rec);
      delete payload._hrCaInternal;
      await setDoc("advances", rec.id, payload);
    },
    async writeDocreg(rec) {
      await setDoc("docreg", rec.id, rec);
    },
    async writeSeries(rec) {
      const row = await getDoc("series", "CA");
      const stored = (row && row.data) || {};
      const merged = caNumbers.mergeSeriesCounter(stored, rec);
      await setDoc("series", "CA", Object.assign({}, stored, merged));
    },
    uid(prefix) {
      return (
        (prefix || "d") +
        Date.now().toString(36) +
        Math.random().toString(36).slice(2, 8)
      );
    },
    year: new Date().getFullYear(),
  };
}

async function loadEmployeeTombstones() {
  try {
    const row = await getDoc("meta", tombstones.TOMBSTONE_DOC_ID);
    const byId = row && row.data && row.data.byId;
    return byId && typeof byId === "object" ? byId : {};
  } catch (e) {
    return null;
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

    function rejectContractWrite(collection) {
      if (collection !== "empcontracts") return null;
      return json(403, {
        error: "Contract files are saved from the upload. They are not edited as a record.",
        code: "not_granted",
      });
    }

    function rejectContractRead(collection) {
      if (collection !== "empcontracts") return null;
      if (canAccessHr(session)) return null;
      return json(403, {
        error: "Only HR and admin can open employee contracts.",
        code: "not_granted",
      });
    }

    const body = JSON.parse(event.body || "{}");
    const op = body.op;
    const tz = { timezone: "Asia/Manila", serverTime: formatManilaIso() };

    if (op === "get") {
      const { collection, id } = parsePath(body.path, body.id);
      const hidden = rejectContractRead(collection);
      if (hidden) return hidden;
      const row = await getDoc(collection, id);
      if (collection === "employees" && row) {
        const byId = await loadEmployeeTombstones();
        if (byId && tombstones.matches(byId, id, row.data)) {
          return json(200, { ...snapshotFromRow(id, null), collection, ...tz });
        }
      }
      const snap = snapshotFromRow(id, row);
      if (collection === "daily" && snap.data) snap.data = presentDaily(snap.data, session);
      return json(200, { ...snap, collection, ...tz });
    }

    if (op === "assignCa") {
      const advance = body.advance || body.data;
      if (!advance || !advance.id) {
        return json(400, { error: "advance id is required" });
      }
      const result = await caNumbers.assignCashAdvance(
        serverIo(body.holder || "assignCa"),
        advance
      );
      return json(200, {
        ...snapshotFromRow(result.advance.id, {
          id: result.advance.id,
          data: result.advance,
        }),
        advance: result.advance,
        docreg: result.docreg || null,
        series: result.series || null,
        kind: result.kind || "",
        ignored: result.ignored || "",
        collection: "advances",
        ...tz,
      });
    }

    if (op === "set") {
      const { collection, id } = parsePath(body.path, body.id);
      const blocked = rejectContractWrite(collection);
      if (blocked) return blocked;
      if (body.data === undefined) {
        return json(400, { error: "data is required" });
      }
      let payload = body.data;
      let dailyConflicts = [];
      if (body.merge) {
        const existing = await getDoc(collection, id);
        payload = {
          ...(existing && existing.data && typeof existing.data === "object"
            ? existing.data
            : {}),
          ...body.data,
        };
      }
      if (collection === "applicants") {
        /* what the hiring committee changed after this screen was opened stays */
        const existing = await getDoc(collection, id);
        payload = committee.keep(existing && existing.data, payload);
      }
      if (collection === "advances") {
        const result = await caNumbers.assignCashAdvance(
          serverIo(body.holder || "set"),
          Object.assign({}, payload, { id: id })
        );
        return json(200, {
          ...snapshotFromRow(id, { id: id, data: result.advance }),
          advance: result.advance,
          docreg: result.docreg || null,
          series: result.series || null,
          kind: result.kind || "",
          ignored: result.ignored || "",
          collection,
          ...tz,
        });
      }
      if (collection === "series" && id === "CA") {
        const existing = await getDoc("series", "CA");
        payload = caNumbers.guardSeriesWrite(
          existing && existing.data,
          payload
        );
      }
      if (collection === "series" && id === "RM") {
        const existing = await getDoc("series", "RM");
        payload = reminderNumbers.guardSeriesWrite(existing && existing.data, payload);
      }
      const conflict = await rejectDuplicateLeaveNumber(collection, id, payload);
      if (conflict) {
        return json(409, {
          error: conflict.message,
          code: leaveNumbers.DUP_CODE,
        });
      }
      const memoConflict = await rejectDuplicateMemoNumber(collection, id, payload);
      if (memoConflict) {
        return json(409, {
          error: memoConflict.message,
          code: memoNumbers.DUP_CODE,
        });
      }
      const reminderConflict = await rejectDuplicateReminderNumber(collection, id, payload);
      if (reminderConflict) {
        return json(409, {
          error: reminderConflict.message,
          code: reminderNumbers.DUP_CODE,
        });
      }
      if (collection === "rfds") {
        const existing = await listCollection("rfds");
        const conflict = hrDisburse.conflictForWrite(id, payload, {
          rfds: hrDisburseRows(existing),
        });
        if (conflict) {
          return json(409, { error: conflict.message, code: conflict.code });
        }
      }
      if (collection === "series" && id === "RFD") {
        const existing = await getDoc("series", "RFD");
        payload = hrDisburse.guardSeriesWrite(existing && existing.data, payload);
      }
      const tracked = collection === "daily" || collection === "periods" || collection === "payruns";
      let actor = null;
      if (tracked) {
        actor = hrOperator.actorFrom(event, session);
        if (!actor.ok) return json(actor.status || 401, actor.body);
      }
      const whoSession = actor && actor.name ? Object.assign({}, session, { name: actor.name }) : session;
      let dailyAudit = null;
      if (collection === "daily") {
        const existing = await getDoc(collection, id);
        const stored = existing && existing.data;
        if (payload && payload._printLock) {
          /* First print of this day. The baseline is the sheet as stored,
             not a copy the browser sent, and a second print does not move it. */
          if (!stored || !stored.rows || typeof stored.rows !== "object") {
            return json(409, {
              error: "Save this day before printing it.",
              code: "print_lock_unsaved",
            });
          }
          const who = printLock.actorIds(whoSession, payload.by);
          const locked = printLock.lockDay(stored, {
            by: who.by,
            at: formatManilaIso(),
            byEmail: who.byEmail,
            bySub: who.bySub,
          });
          payload = locked.doc;
          delete payload._printLock;
          const row = await setDoc(collection, id, payload, { merge: false });
          const saved = { ...snapshotFromRow(id, row), collection, ...tz, printLockCreated: locked.created };
          if (saved.data) saved.data = presentDaily(saved.data, session);
          return json(200, saved);
        }
        if (payload && payload._dailyPatch) {
          /* Merge only the fields this save changed onto the sheet as it
             stands now. A stale screen cannot put its other rows back. */
          if (
            printLock.isLocked(stored) &&
            printLock.patchTouchesRows(payload) &&
            !printLock.reasonOk(printLock.reasonOf(payload))
          ) {
            return json(400, {
              error: "This day was locked when it was first printed. Write a reason of at least 8 characters.",
              code: "print_lock_reason",
            });
          }
          const merged = dailyMerge.mergeDailyPatch(stored, payload);
          dailyConflicts = merged.conflicts || [];
          payload = merged.doc;
          payload = preserveDailySignatures(stored, payload);
          payload = preserveDailyOt(stored, payload);
          payload = dmLock.preserveDailyClock(stored, payload, { by: sessionName(whoSession) });
          payload = printLock.preserve(stored, payload);
          payload = dailyMerge.finalizeDailyLog(stored, payload, merged.logEntry);
          payload = printLock.keepOtSyncLog(stored, payload);
          if (printLock.isLocked(stored)) {
            const who = printLock.actorIds(whoSession, merged.logEntry && merged.logEntry.by);
            payload = printLock.recordEdits(stored, payload, {
              by: who.by,
              at: formatManilaIso(),
              why: printLock.reasonOf({ logEntry: merged.logEntry }),
              byEmail: who.byEmail,
              bySub: who.bySub,
            });
          }
          delete payload._dailyPatch;
          delete payload._logEntry;
        } else {
          payload = preserveDailySignatures(stored, payload);
          payload = preserveDailyOt(stored, payload);
          /* 2026-12-09f: a time from the phone clock changes only with a reason. */
          payload = dmLock.preserveDailyPhoneEdits(stored, payload);
          payload = dmLock.preserveDailyClock(stored, payload, { by: sessionName(whoSession) });
          /* A locked day changes attendance only through a patch that carries
             a reason. Filing the scan and other whole-document saves keep
             the printed rows. */
          payload = printLock.holdAttendance(stored, payload);
          payload = printLock.keepOtSyncLog(stored, payload);
          payload = printLock.preserve(stored, payload);
        }
        dailyAudit = dailyLog.plan(stored, payload, actor);
        payload = dailyLog.stampDoc(payload, stored, actor);
      }
      if (collection === "docreg" && signRequest.applies(payload)) {
        const existing = await getDoc(collection, id);
        payload = signRequest.stamp(existing && existing.data, payload, {
          at: formatManilaIso(),
          by: sessionName(session),
        });
      }
      if (collection === "otreps") {
        const existing = await getDoc(collection, id);
        payload = preserveSignedReport(existing && existing.data, payload);
      }
      if (collection === "meta" && id === tombstones.TOMBSTONE_DOC_ID) {
        const prev = await loadEmployeeTombstones();
        if (prev == null) {
          return json(503, {
            error: "Could not read deleted-employee records. Try the delete again.",
          });
        }
        payload = tombstones.prepareTombstoneDoc(prev, payload && payload.byId);
      }
      if (collection === "employees") {
        const byId = await loadEmployeeTombstones();
        if (byId) {
          const guard = tombstones.prepareEmployeeSet(byId, id, payload);
          if (!guard.ok) {
            return json(409, { error: guard.error, code: guard.code });
          }
        }
      }
      if ((collection === "periods" || collection === "payruns") && actor && actor.ok && payload && typeof payload === "object" && !Array.isArray(payload)) {
        payload.operator = {
          email: actor.email || "",
          empId: actor.shared ? actor.empId || "" : "",
          name: actor.name || "",
        };
        if (actor.name) payload.editorName = actor.name;
      }
      const row = await setDoc(collection, id, payload, {
        merge: Boolean(body.merge),
      });
      if (dailyAudit && dailyAudit.rows && dailyAudit.rows.length) {
        try { await dailyLog.insertRows(dailyAudit.rows); }
        catch (err) {
          console.log(JSON.stringify({ op: "daily_edit_log", error: String(err && err.message || err).slice(0, 200) }));
        }
      }
      const saved = { ...snapshotFromRow(id, row), collection, ...tz };
      if (collection === "daily" && saved.data) saved.data = presentDaily(saved.data, session);
      if (dailyConflicts.length) saved.conflicts = dailyConflicts;
      return json(200, saved);
    }

    if (op === "delete") {
      const { collection, id } = parsePath(body.path, body.id);
      const blocked = rejectContractWrite(collection);
      if (blocked) return blocked;
      if (collection === "reminders" || collection === "docreg") {
        await retireReminderNumber(collection, id);
      }
      if (collection === "advances" || collection === "docreg") {
        const existing = await getDoc(collection, id);
        const data = existing && existing.data;
        const caRow =
          collection === "advances"
            ? data
            : data && caNumbers.isCaDoc(data)
              ? { no: data.no, id: data.refId, empId: data.empId, date: data.date }
              : null;
        if (caRow && caRow.no) {
          await caNumbers.retireNumber(serverIo(body.holder || "delete"), caRow);
        }
      }
      let tombstone = null;
      if (collection === "employees") {
        const existing = await getDoc(collection, id);
        const prev = await loadEmployeeTombstones();
        if (prev == null) {
          return json(503, {
            error: "Could not record the delete. The profile is still on the shared store.",
          });
        }
        const next = tombstones.tombstoneAfterDelete(
          prev,
          id,
          existing && existing.data,
          formatManilaIso()
        );
        await setDoc("meta", tombstones.TOMBSTONE_DOC_ID, { byId: next.byId });
        tombstone = next.record;
      }
      await deleteDoc(collection, id);
      return json(200, { ok: true, collection, id, exists: false, tombstone, ...tz });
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

    if (op === "list") {
      const collection = assertCollection(body.collection || body.name);
      const hidden = rejectContractRead(collection);
      if (hidden) return hidden;
      let rows = await listCollection(collection);
      if (collection === "employees") {
        const byId = await loadEmployeeTombstones();
        if (byId) rows = tombstones.filterEmployeeRows(rows, byId);
      }
      return json(200, {
        collection,
        docs: rows.map((row) => {
          const snap = snapshotFromRow(row.id, row);
          if (collection !== "daily" || !snap.data) return snap;
          return Object.assign({}, snap, { data: presentDaily(shedDailySignatureBytes(snap.data), session) });
        }),
        ...tz,
      });
    }

    return json(400, { error: `Unknown op: ${op}` });
  } catch (err) {
    const pg = err && err.details && err.details.code;
    const constraint = String(
      (err && err.details && (err.details.message || err.details.details)) ||
        (err && err.message) ||
        ""
    );
    if (pg === "23505" && constraint.indexOf("docs_memos_cm_no_uidx") >= 0) {
      return json(409, {
        error:
          "That memo number was just saved on another memorandum. Change the number and save again.",
        code: memoNumbers.DUP_CODE,
      });
    }
    if (pg === "23505" && constraint.indexOf("docs_reminders_rm_no_uidx") >= 0) {
      return json(409, {
        error:
          "That reminder number was just saved on another written reminder. Save again to take the next number.",
        code: reminderNumbers.DUP_CODE,
      });
    }
    const status = err.statusCode || 500;
    return json(status, { error: err.message || "Database error" });
  }
};

exports.handler = require("../lib/claude-view").guard(handler, { keys: ["op"], reads: ["get", "list"] });
