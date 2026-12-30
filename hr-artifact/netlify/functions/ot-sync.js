"use strict";

const { json, requireSession } = require("../lib/session");
const sync = require("../../public/hr-ot-sync");
const runner = require("../lib/ot-sync-run");
const hrOperator = require("../lib/hr-operator");

function parseRange(body) {
  const from = sync.dayOf(body.from || body.date || "");
  const to = sync.dayOf(body.to || body.date || from);
  if (!sync.isoOk(from) || !sync.isoOk(to)) {
    return { error: "from and to must be YYYY-MM-DD" };
  }
  const dates = sync.eachDate(from, to, 120);
  if (!dates.length) return { error: "from and to must be YYYY-MM-DD" };
  const end = to < from ? from : to;
  const start = to < from ? to : from;
  if (dates[dates.length - 1] !== end) {
    return { error: "Date range is limited to 120 days." };
  }
  return { dates: dates, from: start, to: end };
}

function createHandler(deps) {
  const sessionLib = (deps && deps.session) || { requireSession: requireSession, json: json };
  const run = (deps && deps.run) || runner;

  return async function handler(event) {
    try {
      if (event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
      if (event.httpMethod !== "POST") return sessionLib.json(405, { error: "Method not allowed" });
      const session = sessionLib.requireSession(event);
      const body = JSON.parse(event.body || "{}");
      const op = String(body.op || "").trim();
      /* 2026-12-15h: on the shared HR login the name is the person who entered
         their PIN, not the mailbox. */
      const actor = hrOperator.actorFrom(event, session);
      const by = actor.ok && actor.shared
        ? actor.name + " <" + actor.email + ">"
        : run.actorLabel(session);
      const io = (deps && deps.io) || run.defaultIo();

      if (op === "dry-run" || op === "sync") {
        const range = parseRange(body);
        if (range.error) return sessionLib.json(400, { error: range.error });
        const result = await run.runDates({
          dates: range.dates,
          dryRun: op === "dry-run",
          by: by,
          io: io,
        });
        return sessionLib.json(200, {
          op: op,
          dryRun: op === "dry-run",
          from: range.from,
          to: range.to,
          rows: result.rows,
          backups: result.backups,
          missing: result.missing,
          backupCollection: "otbak",
        });
      }

      if (op === "override" || op === "clear-override") {
        const date = sync.dayOf(body.date);
        if (!sync.isoOk(date)) return sessionLib.json(400, { error: "date must be YYYY-MM-DD" });
        const empId = String(body.empId || "").trim();
        if (!empId) return sessionLib.json(400, { error: "empId is required" });
        const fn = op === "override" ? run.runOverride : run.runClear;
        const result = await fn({
          date: date,
          empId: empId,
          hours: body.hours,
          reason: body.reason,
          by: by,
          io: io,
        });
        if (result.error) return sessionLib.json(result.status || 400, { error: result.error });
        return sessionLib.json(200, {
          op: op,
          changed: !!result.changed,
          date: result.date,
          empId: result.empId,
          row: result.row,
          backup: result.backup || null,
          backupCollection: "otbak",
        });
      }

      if (op === "edit-report") {
        const reportId = String(body.reportId || "").trim();
        if (!reportId) return sessionLib.json(400, { error: "reportId is required" });
        const empId = String(body.empId || "").trim();
        if (!empId) return sessionLib.json(400, { error: "empId is required" });
        const spec = {
          reportId: reportId,
          empId: empId,
          reason: body.reason,
          by: by,
          io: io,
        };
        if (Object.prototype.hasOwnProperty.call(body, "timeFrom")) spec.timeFrom = body.timeFrom;
        if (Object.prototype.hasOwnProperty.call(body, "timeTo")) spec.timeTo = body.timeTo;
        if (Object.prototype.hasOwnProperty.call(body, "hours")) spec.hours = body.hours;
        const result = await run.runReportEdit(spec);
        if (result.error) return sessionLib.json(result.status || 400, { error: result.error });
        return sessionLib.json(200, {
          op: op,
          changed: !!result.changed,
          reportId: result.reportId,
          empId: result.empId,
          date: result.date,
          row: result.row || null,
          entry: result.entry || null,
          backup: result.backup || null,
          backupCollection: "otbak",
          manpower: result.manpower || [],
          syncError: result.syncError || "",
        });
      }

      if (op === "add-person") {
        if (!actor.ok) return sessionLib.json(actor.status || 401, actor.body);
        const result = await run.runReportAdd({
          reportId: body.reportId,
          empId: body.empId,
          timeFrom: body.timeFrom,
          timeTo: body.timeTo,
          hours: body.hours,
          description: body.description,
          reason: body.reason,
          phone: body.phone,
          by: by,
          io: io,
        });
        if (result.error) return sessionLib.json(result.status || 400, { error: result.error, code: result.code || "" });
        return sessionLib.json(200, Object.assign({ op: op }, result));
      }

      if (op === "list") {
        const range = parseRange(body);
        if (range.error) return sessionLib.json(400, { error: range.error });
        const listed = await run.listRange({ dates: range.dates, io: io });
        return sessionLib.json(200, listed);
      }

      return sessionLib.json(400, { error: "Unknown op: " + op });
    } catch (err) {
      const status = err.statusCode || 500;
      return sessionLib.json(status, { error: err.message || "OT sync failed" });
    }
  };
}

exports.handler = require("../lib/claude-view").guard(createHandler(), { keys: ["op"], reads: [] });
exports.createHandler = createHandler;
