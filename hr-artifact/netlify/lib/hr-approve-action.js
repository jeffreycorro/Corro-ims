"use strict";

const crypto = require("crypto");
const { codedError, errorBody } = require("./coded-error");
const { formatManilaDate, formatManilaIso, manilaParts } = require("./manila");
const { json } = require("./session");
const { createLimiter } = require("./rate-limit");
const hrBotApprove = require("../../public/hr-bot-approve");
const hrApprover = require("../../public/hr-approver");
const hrRaise = require("../../public/hr-raise");
const PDFLib = require("pdf-lib");

const APPROVER = hrBotApprove.APPROVER_NAME;
const VIA = hrBotApprove.VIA;
const PDF_TTL = 7 * 24 * 60 * 60;
const PAYRUN_ID = /^(weekly|semi)\|\d{4}-\d{2}-\d{2}(?:\|\d{4}-\d{2}-\d{2})?$/;

const checkLimit = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: 40,
  message: "Too many approval requests. Try again later.",
});

function manilaStamp(date) {
  const p = manilaParts(date || new Date());
  return p.year + "-" + p.month + "-" + p.day + " " + p.hour + ":" + p.minute;
}

function bearer(event) {
  const headers = (event && event.headers) || {};
  const raw = headers.authorization || headers.Authorization || "";
  const match = /^Bearer\s+(\S+)\s*$/i.exec(String(raw).trim());
  return match ? match[1] : "";
}

function sha256(value) {
  return crypto.createHash("sha256").update(String(value), "utf8").digest("hex");
}

function sameHash(presented, stored) {
  const a = Buffer.from(String(presented || "").toLowerCase());
  const b = Buffer.from(String(stored || "").toLowerCase());
  if (!a.length || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function fail(statusCode, message, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

/* The Chromium path itself stops at 20s. This outer race is the backstop
   so hr-approve still answers well under Netlify's ~30s edge cutoff.
   The function timeout of 60 does not move that edge. */
const PDF_RENDER_DEADLINE_MS = 22000;

function pdfTimeout(diagnostic) {
  const err = fail(504, "PDF render timed out", "pdf_timeout");
  if (diagnostic && typeof diagnostic === "object" && !Array.isArray(diagnostic)) err.diagnostic = diagnostic;
  else err.diagnostic = { stage: "render", elapsedMs: { render: PDF_RENDER_DEADLINE_MS }, totalMs: PDF_RENDER_DEADLINE_MS };
  return err;
}

function renderTimedOut(err) {
  if (!err) return false;
  if (err.code === "pdf_timeout") return true;
  return /PDF render timed out/i.test(String(err.message || ""));
}

async function renderWithinDeadline(render, html, deadlineMs) {
  const ms = deadlineMs > 0 ? deadlineMs : PDF_RENDER_DEADLINE_MS;
  let timer = null;
  const pending = Promise.resolve().then(function () { return render(html); });
  pending.catch(function () {});
  try {
    return await Promise.race([
      pending,
      new Promise(function (_, reject) {
        timer = setTimeout(function () {
          reject(pdfTimeout({ stage: "render", elapsedMs: { render: ms }, totalMs: ms }));
        }, ms);
      }),
    ]);
  } catch (err) {
    if (renderTimedOut(err)) throw pdfTimeout(err && err.diagnostic);
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/* Dry runs keep the totals when the PDF cannot be drawn. A real approval
   throws, and the caller has not written the row yet (or rolls it back). */
async function renderForApproval(deps, html, dryRun, failStatus, failMessage, failCode) {
  const render = deps.renderPrintPdf || require("./print-pdf").renderPrintPdf;
  try {
    const bytes = await renderWithinDeadline(function (body) {
      return render(body, { requireChromium: true });
    }, html, deps.pdfDeadlineMs);
    if (!bytes || !Buffer.from(bytes).length) {
      throw fail(failStatus || 500, failMessage || "The PDF could not be rendered.", failCode || "pdf_failed");
    }
    return { ok: true, bytes: Buffer.from(bytes) };
  } catch (err) {
    if (!dryRun) {
      if (renderTimedOut(err)) throw pdfTimeout(err && err.diagnostic);
      throw err;
    }
    const timeout = renderTimedOut(err);
    const wrapped = timeout ? pdfTimeout(err && err.diagnostic) : err;
    return {
      ok: false,
      renderError: String((wrapped && wrapped.message) || "PDF render failed"),
      diagnostic: (wrapped && wrapped.diagnostic) || null,
    };
  }
}

/* The sync edge cuts the HTTP call at about 30s. This deadline is inside
   that window. Chromium is not on this path, so a blocked event loop in
   the PDF extract cannot starve it. */
const REQUEST_DEADLINE_MS = 24000;
const AWAIT_TIMEOUT_MS = 8000;
const QUEUE_TIMEOUT_MS = 3000;

function wantsRender(body) {
  return !!(body && (body.render === true || body.render === "true" || body.render === 1));
}

function pdfStateOf(rec) {
  if (!rec) return "";
  if (rec.pdf === "error" || rec.pdf === "pending" || rec.pdf === "ready") return rec.pdf;
  if (rec.approvedPdfPath || rec.approvedPdfLink) return "ready";
  return "pending";
}

function stageClock() {
  const origin = Date.now();
  let last = origin;
  const elapsed = {};
  return {
    mark: function (name) {
      const now = Date.now();
      elapsed[name] = now - last;
      last = now;
      console.log("HR approve stage " + name + " " + elapsed[name] + "ms");
      return elapsed[name];
    },
    snapshot: function (stage) {
      return {
        stage: stage || "",
        elapsedMs: Object.assign({}, elapsed),
        totalMs: Date.now() - origin,
      };
    },
  };
}

function siteOrigin() {
  return String(process.env.URL || process.env.DEPLOY_PRIME_URL || process.env.DEPLOY_URL || "").replace(/\/$/, "");
}

async function queuePdfRender(deps, job) {
  if (deps && typeof deps.enqueueRender === "function") {
    await deps.enqueueRender(job);
    console.log("HR approve stage queue local");
    return { queued: true };
  }
  const origin = siteOrigin();
  if (!origin) {
    console.log("HR approve stage queue skipped");
    return { queued: false };
  }
  const headers = { "content-type": "application/json" };
  if (deps && deps.authorization) headers.authorization = deps.authorization;
  try {
    const res = await fetch(origin + "/.netlify/functions/hr-approve-render-background", {
      method: "POST",
      headers: headers,
      body: JSON.stringify({ kind: job.kind, id: job.id }),
      signal: AbortSignal.timeout(QUEUE_TIMEOUT_MS),
    });
    console.log("HR approve stage queue " + res.status + "ms-status");
    return { queued: res.status === 202 || res.status === 200 };
  } catch (err) {
    console.log("HR approve stage queue failed " + String(err && err.message || err).slice(0, 180));
    return { queued: false };
  }
}

function rowsToMap(rows) {
  const map = {};
  (rows || []).forEach(function (row) {
    if (!row || !row.id) return;
    const data = row.data && typeof row.data === "object" ? row.data : {};
    map[row.id] = Object.assign({ id: data.id || row.id }, data);
  });
  return map;
}

function projectNames(projects) {
  const out = [];
  Object.keys(projects || {}).forEach(function (key) {
    const row = projects[key];
    if (row && row.name) out.push(row.name);
    else if (typeof row === "string" && row) out.push(row);
  });
  return out;
}

function safeSegment(value) {
  let segment = String(value || "item")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  /* Callers append .pdf. A title that already ends in .pdf must not become
     X-APPROVED.pdf.pdf. */
  segment = segment.replace(/(?:\.pdf)+$/i, "").replace(/^[-.]+|[-.]+$/g, "");
  return segment.slice(0, 80) || "item";
}

function ensurePdfLib() {
  if (!globalThis.PDFLib || !globalThis.PDFLib.PDFDocument) globalThis.PDFLib = PDFLib;
}

function filesFunctionPath(url) {
  const raw = String(url || "").trim();
  if (!raw) return "";
  let search = "";
  if (raw.charAt(0) === "/") {
    const q = raw.indexOf("?");
    const pathname = q < 0 ? raw : raw.slice(0, q);
    if (pathname !== "/.netlify/functions/files") return "";
    search = q < 0 ? "" : raw.slice(q + 1);
  } else {
    let parsed;
    try { parsed = new URL(raw); } catch (e) { return ""; }
    if (!parsed.pathname.endsWith("/.netlify/functions/files")) return "";
    search = parsed.search.replace(/^\?/, "");
  }
  return new URLSearchParams(search).get("path") || "";
}

function dataUrl(bytes, mime) {
  const body = Buffer.from(bytes || []).toString("base64");
  return "data:" + (mime || "application/octet-stream") + ";base64," + body;
}

function isDataUrl(url) {
  return /^data:/i.test(String(url || "").trim());
}

function makeFetchUploadBytes(deps) {
  return async function fetchUploadBytes(url) {
    const raw = String(url || "").trim();
    if (isDataUrl(raw)) {
      const comma = raw.indexOf(",");
      const meta = raw.slice(5, comma);
      if (!/;base64/i.test(meta)) throw new Error("The uploaded file could not be read.");
      const bytes = Buffer.from(raw.slice(comma + 1).replace(/\s/g, ""), "base64");
      if (!bytes.length) throw new Error("The uploaded file is empty.");
      return { bytes: new Uint8Array(bytes), mime: (meta.split(";")[0] || "").trim() };
    }
    const stored = filesFunctionPath(raw);
    if (stored) {
      if (typeof deps.readObject !== "function") {
        throw new Error("The signed file is in portal storage. The bot could not read it, so approval was not saved.");
      }
      return deps.readObject(stored);
    }
    if (/drive\.google\.com/i.test(raw)) {
      const match = raw.match(/\/file\/d\/([^/?#]+)/i) || raw.match(/[?&]id=([^&#]+)/i);
      if (!match || typeof deps.downloadFile !== "function") {
        throw new Error("The signed file is on Google Drive. The portal could not read it, so approval was not saved.");
      }
      const out = await deps.downloadFile({ fileId: decodeURIComponent(match[1]) });
      const payload = (out && out.payload) || {};
      const b64 = payload.base64Content || payload.base64 || "";
      if (!b64) throw new Error("Drive did not return the signed file.");
      return {
        bytes: new Uint8Array(Buffer.from(String(b64).replace(/\s/g, ""), "base64")),
        mime: payload.mimeType || "",
      };
    }
    if (!/^https?:\/\//i.test(raw)) throw new Error("Could not download the signed file.");
    const res = await fetch(raw);
    if (!res || !res.ok) {
      throw new Error("Could not download the signed file" + (res && res.status ? " (" + res.status + ")." : "."));
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    const mime = (res.headers && res.headers.get && res.headers.get("content-type")) || "";
    return { bytes: buf, mime: String(mime).split(";")[0].trim() };
  };
}

async function signatureDataUrl(sig, fetchUploadBytes) {
  const raw = String(sig || "").trim();
  if (!raw) return "";
  if (isDataUrl(raw)) return raw;
  const file = await fetchUploadBytes(raw);
  return dataUrl(file.bytes, file.mime || "image/png");
}

function responseBody(extra) {
  const body = {
    item: extra.item,
    newStatus: extra.newStatus,
    approvedAt: extra.approvedAt || "",
    approvedPdfUrl: extra.approvedPdfUrl || null,
    kind: extra.kind,
    dryRun: !!extra.dryRun,
    steps: extra.steps || [],
    already: !!extra.already,
  };
  if (extra.rendered === true || extra.rendered === false) body.rendered = extra.rendered;
  if (extra.pdf) body.pdf = extra.pdf;
  if (extra.pdfQueued === true || extra.pdfQueued === false) body.pdfQueued = extra.pdfQueued;
  if (extra.renderError) body.renderError = String(extra.renderError);
  if (extra.diagnostic && typeof extra.diagnostic === "object" && !Array.isArray(extra.diagnostic)) {
    body.diagnostic = extra.diagnostic;
  }
  ["people", "acknowledged", "openExceptionCount", "openExceptions"].forEach(function (key) {
    if (extra[key] != null) body[key] = extra[key];
  });
  ["net", "cash", "bdo", "other"].forEach(function (key) {
    if (extra[key] != null && extra[key] !== "") body[key] = extra[key];
  });
  return body;
}

function moneyTotals(linesOrRec) {
  const hrDisburse = require("../../public/hr-disburse");
  if (linesOrRec && !Array.isArray(linesOrRec) && linesOrRec.net != null && (linesOrRec.cash != null || linesOrRec.bdo != null)) {
    return {
      net: Number(linesOrRec.net) || 0,
      cash: Number(linesOrRec.cash) || 0,
      bdo: Number(linesOrRec.bdo) || 0,
      other: Number(linesOrRec.other) || 0,
    };
  }
  return hrDisburse.totals(linesOrRec || []);
}

function rfdMigrationHint() {
  return "Apply hr-artifact/supabase/migrations/20261129000001_hr_rfds.sql in the Supabase SQL editor so a request for disbursement can be saved. This deploy does not apply that migration.";
}

/* Each person's project split (2026-12-18, Jeffrey: "it's always a standing rule that all payroll will be split per project
   assigned"). hr-disburse.js looks for payPersonSplit as a global, which exists in the browser but not in this Node copy of the
   module, so every RFD filed on approval here went out with no projects (RFD2026-001 … 007). The split now comes from the
   payroll engine, the same rule as the "Summary by project" card. */
function personSplit(engine, store, lines) {
  if (!engine || typeof engine.payPersonSplit !== "function") return null;
  if (store && engine.S !== store) engine.S = Object.assign(engine.S || {}, { projects: store.projects || {}, settings: store.settings || {} });
  return engine.payPersonSplit(lines || [], store || {}) || null;
}

/* Who is paid but not charged to a project, or whose parts do not add up to their pay. */
function splitProblems(rfd) {
  const out = [];
  ((rfd && rfd.payees) || []).forEach(function (p) {
    const net = Math.round((Number(p.net) || 0) * 100);
    if (!net) return;
    const parts = Math.round(((p.projects || []).reduce(function (n, x) { return n + (Number(x.net) || 0); }, 0)) * 100);
    if (!(p.projects || []).length) out.push((p.name || p.empNo || "?") + " has no project");
    else if (Math.abs(parts - net) > 5) out.push((p.name || p.empNo || "?") + "'s projects add up to " + (parts / 100).toFixed(2) + ", not " + (net / 100).toFixed(2));
  });
  return out;
}

async function fileDisbursement(store, deps, run, lines, now, engine) {
  const hrDisburse = require("../../public/hr-disburse");
  store.rfds = store.rfds || null;
  if (!store.rfds) {
    try {
      store.rfds = await loadMap(deps, "rfds");
    } catch (err) {
      const missing = /not allowed|does not exist|hr_allowed|PGRST|schema cache|collection/i.test(String(err && err.message));
      if (missing) throw fail(503, rfdMigrationHint(), "not_provisioned");
      throw err;
    }
  }
  store.series = store.series || {};
  if (!store.series.RFD) {
    try {
      const seriesRow = await deps.getDoc("series", "RFD");
      store.series.RFD = (seriesRow && seriesRow.data) || {};
    } catch (err) {
      store.series.RFD = {};
    }
  }
  const plan = hrDisburse.sync(store, run, lines, { mode: "finalize", now: now, split: personSplit(engine, store, lines) });
  if (!plan.ok) throw fail(409, plan.error || "The request for disbursement was not filed.", "not_approved");
  const missing = plan.frozen ? [] : splitProblems(plan.rfd);
  if (missing.length) {
    throw fail(409, "Every payroll is charged to the projects each person worked on. Not approved: " + missing.slice(0, 8).join("; ") +
      (missing.length > 8 ? "; and " + (missing.length - 8) + " more" : "") + ". Check their sites in Daily Manpower.", "no_project_split");
  }
  if (plan.rfd) store.rfds[plan.rfd.id] = plan.rfd;
  if (plan.series) store.series.RFD = plan.series;
  return plan;
}

function migrationHint() {
  return "Apply hr-artifact/supabase/migrations/20261128000001_hr_bot_approve.sql in the Supabase SQL editor, then insert only the SHA-256 hash of the bearer secret. This deploy does not apply that migration.";
}

async function secretRows(deps) {
  let rows;
  try {
    rows = await deps.rest({
      method: "GET",
      path: "/rest/v1/hr_bot_secrets",
      query: "select=id,secret_sha256",
    });
  } catch (err) {
    const missing = /hr_bot_secrets|does not exist|schema cache|PGRST/i.test(String(err && err.message));
    if (missing || (err && (err.statusCode === 404 || err.statusCode === 400))) {
      throw fail(503, migrationHint(), "not_provisioned");
    }
    throw err;
  }
  const keys = (Array.isArray(rows) ? rows : [])
    .map(function (row) {
      return { id: String(row && row.id || ""), hash: String(row && row.secret_sha256 || "").trim().toLowerCase() };
    })
    .filter(function (row) { return row.hash; });
  if (!keys.length) {
    throw fail(503, "No bot secret is stored yet. " + migrationHint(), "not_provisioned");
  }
  return keys;
}

async function authorize(event, deps) {
  const token = bearer(event);
  if (!token) throw fail(401, "Unauthorized.", "unauthorized");
  const keys = await secretRows(deps);
  const digest = sha256(token);
  /* every row is compared; the id of the matching row goes into the audit */
  let keyId = null;
  keys.forEach(function (row) {
    if (sameHash(digest, row.hash) && keyId === null) keyId = row.id;
  });
  if (keyId === null) throw fail(401, "Unauthorized.", "unauthorized");
  return keyId;
}

async function writeAudit(deps, row) {
  try {
    await deps.rest({
      method: "POST",
      path: "/rest/v1/hr_bot_audit",
      prefer: "return=minimal",
      body: {
        at: row.at || formatManilaIso(),
        approver: APPROVER,
        via: VIA,
        item_id: row.itemId,
        kind: row.kind,
        action: row.action || "approve",
        dry_run: !!row.dryRun,
        ok: !!row.ok,
        new_status: row.newStatus || "",
        detail: Object.assign({}, row.detail || {}, deps.auditExtra || {}),
      },
    });
  } catch (err) {
    const missing = /hr_bot_audit|does not exist|schema cache|PGRST/i.test(String(err && err.message));
    if (missing) throw fail(503, migrationHint(), "not_provisioned");
    throw err;
  }
}

async function loadMap(deps, collection) {
  const rows = await deps.listCollection(collection);
  return rowsToMap(rows);
}

async function payrollStore(deps) {
  const settingsRow = await deps.getDoc("meta", "settings");
  const settings = Object.assign(
    {},
    (settingsRow && settingsRow.data) || {},
    { signatory: APPROVER }
  );
  const [employees, daily, advances, projects, payruns, otplans, otreps, leaves] = await Promise.all([
    loadMap(deps, "employees"),
    loadMap(deps, "daily"),
    loadMap(deps, "advances"),
    loadMap(deps, "projects"),
    loadMap(deps, "payruns"),
    loadMap(deps, "otplans"),
    loadMap(deps, "otreps"),
    loadMap(deps, "leaves"),
  ]);
  return {
    employees: employees,
    daily: daily,
    advances: advances,
    projects: projects,
    payruns: payruns,
    otplans: otplans,
    otreps: otreps,
    leaves: leaves,
    settings: settings,
    ui: {},
  };
}

function periodFor(engine, id, run) {
  const parts = String(id).split("|");
  const kind = parts[0];
  const from = (run && run.from) || parts[1];
  let to = (run && run.to) || parts[2] || "";
  if (!to) to = engine.payPeriod(kind, from).to;
  return { kind: kind, from: from, to: to };
}

async function storePdf(deps, objectPath, bytes) {
  await deps.putObject(objectPath, bytes, "application/pdf");
  const signed = await deps.signDownload(objectPath, PDF_TTL);
  return signed.signedUrl;
}

async function approvePayrun(body, deps, dryRun) {
  const id = String(body.id || "").trim();
  if (!PAYRUN_ID.test(id)) {
    throw fail(400, "Payrun id must look like weekly|2026-11-19.", "bad_request");
  }
  const payroll = deps.payroll || require("./payroll-engine");
  const engine = deps.engine || payroll.loadEngine();
  const store = deps.store || await payrollStore(deps);
  const existing = (store.payruns && store.payruns[id]) || null;
  const row = existing || (await deps.getDoc("payruns", id));
  const saved = existing || (row && row.data ? Object.assign({ id: id }, row.data) : null);
  const period = periodFor(engine, id, saved);
  const today = deps.today || formatManilaDate();
  const now = deps.now || manilaStamp();
  const lines = deps.lines || payroll.linesFor(store, period.kind, period.from, period.to, today);
  if (deps.clock) deps.clock.mark("load");
  const currentStatus = saved ? engine.payRunStatusOf(saved) : "draft";
  if (!lines.length && currentStatus !== "approved") {
    throw fail(400, "Nobody has a day recorded in this period.", "bad_request");
  }
  const blocked = deps.printBlocked
    ? deps.printBlocked(store, today)
    : payroll.printBlocked(store, today);
  if (blocked && currentStatus !== "approved") {
    throw fail(409, blocked, "print_blocked");
  }
  const statusOf = engine.payRunStatusOf;
  const current = saved ? statusOf(saved) : "draft";
  if (current === "approved") {
    const pdf = pdfStateOf(saved);
    let url = (saved && (saved.approvedPdfLink || saved.approvedPdfUrl)) || null;
    if (!dryRun && saved && saved.approvedPdfPath && pdf === "ready") {
      const signed = await deps.signDownload(saved.approvedPdfPath, PDF_TTL);
      url = signed.signedUrl;
    }
    let pdfQueued = false;
    if (!dryRun && pdf !== "ready") {
      const queued = await queuePdfRender(deps, { kind: "payrun", id: id });
      pdfQueued = queued.queued;
    }
    return responseBody({
      item: id,
      kind: "payrun",
      newStatus: "approved",
      approvedAt: (saved && saved.approvedAt) || "",
      approvedPdfUrl: dryRun ? null : url,
      dryRun: dryRun,
      steps: [],
      already: true,
      pdf: pdf,
      pdfQueued: pdfQueued,
    });
  }
  if (body.requireSubmitted === true && current === "draft") {
    throw fail(409, "HR has not submitted this payroll yet. It is still a draft in Payroll Maker.", "not_submitted");
  }
  const openNow = engine.hrPaySheet.openExceptions(lines, (saved && saved.exceptionsAck) || {}) || [];
  const exceptionInfo = {
    people: lines.length,
    openExceptionCount: openNow.length,
    openExceptions: openNow.slice(0, 40).map(function (ex) {
      return { name: ex.name || ex.empId || "", text: ex.text || "", date: ex.date || "" };
    }),
  };
  const summary = hrBotApprove.projectSummary(lines, {
    settings: store.settings || {},
    extraProjects: projectNames(store.projects),
    payProjectSummary: engine.payProjectSummary,
    payAliasConfirmedMap: engine.payAliasConfirmedMap,
    lateForRow: engine.hrPaySheet && engine.hrPaySheet.lateForRow,
  });
  const actor = { role: "admin", name: APPROVER };
  const result = hrBotApprove.approveThroughFinalize(saved || {
    id: id,
    kind: period.kind,
    from: period.from,
    to: period.to,
    lines: {},
  }, lines, {
    transition: engine.payTransition,
    statusOf: engine.payRunStatusOf,
    cloneRun: engine.payCloneRun,
    openExceptions: engine.hrPaySheet.openExceptions.bind(engine.hrPaySheet),
    actor: actor,
    approverUnlocked: true,
    now: now,
    today: today,
    who: APPROVER,
    snapshot: hrBotApprove.approvalSnapshot(summary),
  });
  if (!result.ok) throw fail(409, result.error || "The payrun was not approved.", "not_approved");
  if (deps.clock) deps.clock.mark("compute");
  const next = result.run;
  let rfdPlan = null;
  const sums = moneyTotals(lines);
  const htmlFor = function () {
    return deps.printHtml
      ? deps.printHtml(store, period, lines, next, today)
      : payroll.printHtmlFor(store, period.kind, { from: period.from, to: period.to }, lines, next, today);
  };
  if (dryRun) {
    if (!wantsRender(body)) {
      if (deps.clock) deps.clock.mark("render");
      return responseBody(Object.assign({
        item: id,
        kind: "payrun",
        newStatus: "approved",
        approvedAt: next.approvedAt || now,
        approvedPdfUrl: null,
        dryRun: true,
        steps: result.steps,
        already: false,
        rendered: false,
        pdf: "skipped",
        acknowledged: result.acknowledged || 0,
        net: sums.net,
        cash: sums.cash,
        bdo: sums.bdo,
        other: sums.other,
      }, exceptionInfo));
    }
    const rendered = await renderForApproval(deps, htmlFor(), true, 500, "The payroll PDF could not be rendered.", "pdf_failed");
    if (deps.clock) deps.clock.mark("render");
    if (!rendered.ok) {
      return responseBody(Object.assign({
        item: id,
        kind: "payrun",
        newStatus: "approved",
        approvedAt: next.approvedAt || now,
        approvedPdfUrl: null,
        dryRun: true,
        steps: result.steps,
        already: false,
        rendered: false,
        pdf: "error",
        renderError: rendered.renderError,
        diagnostic: rendered.diagnostic,
        acknowledged: result.acknowledged || 0,
        net: sums.net,
        cash: sums.cash,
        bdo: sums.bdo,
        other: sums.other,
      }, exceptionInfo));
    }
    return responseBody(Object.assign({
      item: id,
      kind: "payrun",
      newStatus: "approved",
      approvedAt: next.approvedAt || now,
      approvedPdfUrl: null,
      dryRun: true,
      steps: result.steps,
      already: false,
      rendered: true,
      pdf: "ready",
      acknowledged: result.acknowledged || 0,
      net: sums.net,
      cash: sums.cash,
      bdo: sums.bdo,
      other: sums.other,
    }, exceptionInfo));
  }
  rfdPlan = await fileDisbursement(store, deps, next, lines, now, engine);
  if (deps.clock) deps.clock.mark("rfd");
  if (rfdPlan && rfdPlan.rfd) {
    next.rfdId = rfdPlan.rfd.id;
    next.rfdNo = rfdPlan.rfd.no || "";
  }
  next.pdf = "pending";
  next.approvedBy = APPROVER;
  delete next.pdfError;
  const previous = saved ? JSON.parse(JSON.stringify(saved)) : null;
  await deps.setDoc("payruns", id, next);
  try {
    if (rfdPlan && rfdPlan.rfd && !rfdPlan.frozen) {
      const filed = Object.assign({}, rfdPlan.rfd, { pdf: "pending" });
      await deps.setDoc("rfds", rfdPlan.rfd.id, filed);
    }
    if (rfdPlan && rfdPlan.series) await deps.setDoc("series", "RFD", rfdPlan.series);
    await writeAudit(deps, {
      itemId: id,
      kind: "payrun",
      dryRun: false,
      ok: true,
      newStatus: "approved",
      detail: { steps: result.steps, from: result.from, pdf: "pending" },
    });
  } catch (err) {
    if (previous) await deps.setDoc("payruns", id, previous);
    else await deps.deleteDoc("payruns", id);
    throw err;
  }
  if (deps.clock) deps.clock.mark("write");
  const queued = await queuePdfRender(deps, { kind: "payrun", id: id });
  if (deps.clock) deps.clock.mark("queue");
  return responseBody(Object.assign({
    item: id,
    kind: "payrun",
    newStatus: "approved",
    approvedAt: next.approvedAt || now,
    approvedPdfUrl: null,
    dryRun: false,
    steps: result.steps,
    already: false,
    rendered: false,
    pdf: "pending",
    pdfQueued: queued.queued,
    acknowledged: result.acknowledged || 0,
    net: sums.net,
    cash: sums.cash,
    bdo: sums.bdo,
    other: sums.other,
  }, exceptionInfo));
}

async function leaveStore(deps, rec) {
  if (deps.store) return deps.store;
  const settingsRow = await deps.getDoc("meta", "settings");
  const settings = Object.assign({}, (settingsRow && settingsRow.data) || {}, { signatory: APPROVER });
  const [employees, leaves, advances, daily, payruns] = await Promise.all([
    loadMap(deps, "employees"),
    loadMap(deps, "leaves"),
    loadMap(deps, "advances"),
    loadMap(deps, "daily"),
    loadMap(deps, "payruns"),
  ]);
  if (rec && rec.id) leaves[rec.id] = rec;
  return {
    employees: employees,
    leaves: leaves,
    advances: advances,
    daily: daily,
    payruns: payruns,
    settings: settings,
    ui: {},
  };
}

async function findLeave(deps, id) {
  const direct = await deps.getDoc("leaves", id);
  if (direct && direct.data) return { id: direct.id, data: Object.assign({ id: direct.id }, direct.data) };
  let rows = [];
  try {
    rows = await deps.rest({
      method: "GET",
      path: "/rest/v1/docs",
      query: "collection=eq.leaves&data->>no=eq." + encodeURIComponent(id) + "&select=id,data",
    });
  } catch (err) {
    rows = [];
  }
  if (!Array.isArray(rows) || !rows.length) return null;
  if (rows.length > 1) {
    throw fail(409, "More than one leave uses that number.", "ambiguous");
  }
  const row = rows[0];
  return { id: row.id, data: Object.assign({ id: row.id }, row.data || {}) };
}

function driveMcp(deps) {
  if (deps.drive === false) return null;
  if (!deps.downloadFile && !deps.createFile) return null;
  return {
    async callTool(server, name, args) {
      args = args || {};
      if (name === "download_file") {
        if (!deps.downloadFile) throw new Error("The signed file is on Google Drive. The portal could not read it, so approval was not saved.");
        return deps.downloadFile(args);
      }
      if (name !== "create_file") throw new Error("That Drive tool is not used for approval.");
      if (deps.createFile) {
        try {
          return await deps.createFile(args);
        } catch (err) {
          if (!deps.putObject) throw err;
        }
      }
      const bytes = Buffer.from(String(args.base64Content || ""), "base64");
      const objectPath = "bot-approve/leaves/" + safeSegment(args.title || "leave") + ".pdf";
      const url = await storePdf(deps, objectPath, bytes);
      return { payload: { viewUrl: url, title: args.title || "approved.pdf", id: objectPath } };
    },
  };
}

async function publishDataPdf(deps, rec) {
  const link = String((rec && (rec.approvedPdfLink || rec.signedLink)) || "");
  if (!/^data:application\/pdf;base64,/i.test(link)) return link || null;
  const comma = link.indexOf(",");
  const bytes = Buffer.from(link.slice(comma + 1).replace(/\s/g, ""), "base64");
  const objectPath = "bot-approve/leaves/" + safeSegment(rec.no || rec.id) + ".pdf";
  const url = await storePdf(deps, objectPath, bytes);
  rec.approvedPdfPath = objectPath;
  rec.approvedPdfLink = url;
  rec.signedLink = url;
  return url;
}

async function approveLeave(body, deps, dryRun) {
  const id = String(body.id || "").trim();
  if (!id || id.length > 80) throw fail(400, "A leave id or LRF number is required.", "bad_request");
  const found = deps.leave || await findLeave(deps, id);
  if (!found) throw fail(404, "That leave was not found.", "not_found");
  const rec = found.data;
  const waiting = rec.status === hrApprover.FOR_APPROVAL && !rec.pdfIncludesSignature;
  if (!waiting && rec.status === "Approved" && rec.pdfIncludesSignature) {
    let url = rec.approvedPdfLink || rec.signedLink || null;
    if (!dryRun && rec.approvedPdfPath) {
      const signed = await deps.signDownload(rec.approvedPdfPath, PDF_TTL);
      url = signed.signedUrl;
    }
    return responseBody({
      item: rec.no || found.id,
      kind: "leave",
      newStatus: "Approved",
      approvedAt: rec.approvedAt || "",
      approvedPdfUrl: dryRun ? null : url,
      dryRun: dryRun,
      steps: [],
      already: true,
    });
  }
  if (!waiting) {
    throw fail(409, "That leave is " + (rec.status || "not waiting") + ", not For approval.", "not_waiting");
  }
  const store = await leaveStore(deps, rec);
  let decision = deps.hrDecision;
  if (decision === undefined && deps.loadDecision !== false) {
    try { decision = require("./payroll-engine").loadEngine().hrDecision; } catch (e) { decision = null; }
  }
  const fetchUploadBytes = makeFetchUploadBytes(deps);
  let sig = hrApprover.signatureSrc(store);
  if (!sig) {
    throw fail(409, "Attach Jeffrey's e-signature in Settings → HR e-signatures (filename jeffrey, corro, ceo, or signatory) before approving.", "missing_signature");
  }
  ensurePdfLib();
  try {
    sig = await signatureDataUrl(sig, fetchUploadBytes);
  } catch (err) {
    throw fail(409, (err && err.message) || "Jeffrey's e-signature could not be read.", "missing_signature");
  }
  if (store.settings) {
    store.settings.hrSigs = Object.assign({}, store.settings.hrSigs);
    const prev = store.settings.hrSigs.signatory || {};
    store.settings.hrSigs.signatory = Object.assign({}, prev, { data: sig });
  }
  const uploadUrl = hrApprover.employeeUploadUrl(rec, "leave");
  if (dryRun) {
    const preview = hrApprover.approveRecord(rec, {
      kind: "leave",
      signature: sig,
      by: APPROVER,
      at: deps.nowIso || formatManilaIso(),
      on: deps.today || formatManilaDate(),
    });
    if (!preview.ok) throw fail(409, preview.error || "The leave was not approved.", "not_approved");
    if (uploadUrl) {
      try {
        const stamped = await hrApprover.stampBytes({ fetchUploadBytes: fetchUploadBytes }, {
          url: uploadUrl,
          kind: "leave",
          signature: sig,
          dateText: preview.record.approvedOn || "",
          rec: rec,
        });
        if (!stamped || !stamped.length) throw new Error("The signed upload could not be stamped.");
      } catch (err) {
        throw fail(409, (err && err.message) || "The signed upload could not be stamped.", "not_approved");
      }
    }
    return responseBody({
      item: rec.no || found.id,
      kind: "leave",
      newStatus: "Approved",
      approvedAt: preview.record.approvedAt,
      approvedPdfUrl: null,
      dryRun: true,
      steps: uploadUrl ? ["fetch", "stamp", "approve"] : ["approve"],
      already: false,
    });
  }
  let stampError = "";
  const host = {
    S: store,
    TODAY: deps.today || formatManilaDate(),
    hrDecision: decision || null,
    fetchUploadBytes: fetchUploadBytes,
    toast: function (msg, kind) {
      if (kind === "err" && msg) stampError = String(msg);
    },
    put: async function (coll, docId, next) {
      await deps.setDoc(coll, docId, next);
      store[coll][docId] = next;
    },
  };
  const mcp = driveMcp(deps);
  if (mcp) host.getMcp = async function () { return mcp; };
  const previous = JSON.parse(JSON.stringify(rec));
  process.env.TZ = "Asia/Manila";
  await hrApprover.approveItem(host, "leave", found.id);
  const saved = store.leaves[found.id];
  if (!saved || saved.status !== "Approved" || !saved.pdfIncludesSignature) {
    throw fail(409, stampError || "The leave was not approved. The signed upload could not be stamped.", "not_approved");
  }
  saved.approvedBy = APPROVER;
  let pdfUrl = saved.approvedPdfLink || saved.signedLink || null;
  if (pdfUrl && String(pdfUrl).indexOf("data:") === 0) {
    pdfUrl = await publishDataPdf(deps, saved);
  }
  await deps.setDoc("leaves", found.id, saved);
  try {
    await writeAudit(deps, {
      itemId: rec.no || found.id,
      kind: "leave",
      dryRun: false,
      ok: true,
      newStatus: "Approved",
      detail: { id: found.id, steps: ["approve"] },
    });
  } catch (err) {
    await deps.setDoc("leaves", found.id, previous);
    throw err;
  }
  return responseBody({
    item: rec.no || found.id,
    kind: "leave",
    newStatus: "Approved",
    approvedAt: saved.approvedAt || "",
    approvedPdfUrl: pdfUrl,
    dryRun: false,
    steps: ["approve"],
    already: false,
  });
}

async function findRfd(deps, id) {
  const hrDisburse = require("../../public/hr-disburse");
  const key = String(id || "").trim();
  if (!key) return null;
  if (deps.store && deps.store.rfds && deps.store.rfds[key]) {
    const rec = deps.store.rfds[key];
    return { id: rec.id || key, data: Object.assign({ id: rec.id || key }, rec) };
  }
  const direct = await deps.getDoc("rfds", key);
  if (direct && direct.data) return { id: direct.id, data: Object.assign({ id: direct.id }, direct.data) };
  if (deps.store && deps.store.rfds) {
    const hits = Object.keys(deps.store.rfds)
      .map(function (k) { return deps.store.rfds[k]; })
      .filter(function (row) { return row && hrDisburse.sameNo(row.no, key); });
    if (hits.length > 1) throw fail(409, "More than one request uses that number.", "ambiguous");
    if (hits.length === 1) return { id: hits[0].id, data: Object.assign({ id: hits[0].id }, hits[0]) };
  }
  let rows = [];
  try {
    rows = await deps.rest({
      method: "GET",
      path: "/rest/v1/docs",
      query: "collection=eq.rfds&data->>no=eq." + encodeURIComponent(key) + "&select=id,data",
    });
  } catch (err) {
    rows = [];
  }
  if (!Array.isArray(rows) || !rows.length) return null;
  if (rows.length > 1) throw fail(409, "More than one request uses that number.", "ambiguous");
  const row = rows[0];
  return { id: row.id, data: Object.assign({ id: row.id }, row.data || {}) };
}

/* Same settings load as leaveStore and payrollStore. Jeffrey's e-signature
   lives on meta/settings in docs. An empty stand-in made every RFD approve
   look like the signature was missing. */
async function rfdStore(deps) {
  if (deps.store) return deps.store;
  const settingsRow = await deps.getDoc("meta", "settings");
  const settings = Object.assign({}, (settingsRow && settingsRow.data) || {}, { signatory: APPROVER });
  const employees = await loadMap(deps, "employees");
  return {
    rfds: {},
    settings: settings,
    employees: employees,
    leaves: {},
    advances: {},
    ui: {},
  };
}

async function approveRfd(body, deps, dryRun) {
  const hrDisburse = require("../../public/hr-disburse");
  const id = String(body.id || "").trim();
  if (!id || id.length > 80) throw fail(400, "An RFD id, payrun id, or control number is required.", "bad_request");
  const found = deps.rfd || await findRfd(deps, id);
  if (!found) throw fail(404, "That request for disbursement was not found.", "not_found");
  const rec = found.data;
  const waiting = rec.status === hrApprover.FOR_APPROVAL && !rec.pdfIncludesSignature;
  if (!waiting && rec.status === "Approved" && rec.pdfIncludesSignature) {
    let url = rec.approvedPdfLink || rec.signedLink || null;
    if (!dryRun && rec.approvedPdfPath) {
      const signed = await deps.signDownload(rec.approvedPdfPath, PDF_TTL);
      url = signed.signedUrl;
    }
    return responseBody({
      item: rec.no || found.id,
      kind: "rfd",
      newStatus: "Approved",
      approvedAt: rec.approvedAt || "",
      approvedPdfUrl: dryRun ? null : url,
      dryRun: dryRun,
      steps: [],
      already: true,
    });
  }
  if (!waiting) {
    throw fail(409, "That request is " + (rec.status || "not waiting") + ", not For approval.", "not_waiting");
  }
  const store = await rfdStore(deps);
  store.rfds = Object.assign({}, store.rfds);
  store.rfds[found.id] = rec;
  store.settings = store.settings || {};
  store.employees = store.employees || {};
  let sig = hrApprover.signatureSrc(store);
  if (!sig) {
    throw fail(409, "Attach Jeffrey's e-signature in Settings → HR e-signatures (filename jeffrey, corro, ceo, or signatory) before approving.", "missing_signature");
  }
  ensurePdfLib();
  const fetchUploadBytes = makeFetchUploadBytes(deps);
  try {
    sig = await signatureDataUrl(sig, fetchUploadBytes);
  } catch (err) {
    throw fail(409, (err && err.message) || "Jeffrey's e-signature could not be read.", "missing_signature");
  }
  store.settings.hrSigs = Object.assign({}, store.settings.hrSigs);
  const prevSig = store.settings.hrSigs.signatory || {};
  store.settings.hrSigs.signatory = Object.assign({}, prevSig, { data: sig });
  if (dryRun) {
    const preview = hrApprover.approveRecord(rec, {
      kind: "rfd",
      signature: sig,
      by: APPROVER,
      at: deps.nowIso || formatManilaIso(),
      on: deps.today || formatManilaDate(),
    });
    if (!preview.ok) throw fail(409, preview.error || "The request was not approved.", "not_approved");
    const sums = moneyTotals(preview.record);
    if (!wantsRender(body)) {
      return responseBody({
        item: rec.no || found.id,
        kind: "rfd",
        newStatus: "Approved",
        approvedAt: preview.record.approvedAt,
        approvedPdfUrl: null,
        dryRun: true,
        steps: ["approve"],
        already: false,
        rendered: false,
        pdf: "skipped",
        net: sums.net,
        cash: sums.cash,
        bdo: sums.bdo,
        other: sums.other,
      });
    }
    const html = hrDisburse.printHtml(preview.record, { signature: sig });
    const rendered = await renderForApproval(deps, html, true, 409, "The disbursement form could not be built.", "not_approved");
    if (!rendered.ok) {
      return responseBody({
        item: rec.no || found.id,
        kind: "rfd",
        newStatus: "Approved",
        approvedAt: preview.record.approvedAt,
        approvedPdfUrl: null,
        dryRun: true,
        steps: ["approve"],
        already: false,
        rendered: false,
        pdf: "error",
        renderError: rendered.renderError,
        diagnostic: rendered.diagnostic,
        net: sums.net,
        cash: sums.cash,
        bdo: sums.bdo,
        other: sums.other,
      });
    }
    return responseBody({
      item: rec.no || found.id,
      kind: "rfd",
      newStatus: "Approved",
      approvedAt: preview.record.approvedAt,
      approvedPdfUrl: null,
      dryRun: true,
      steps: ["approve"],
      already: false,
      rendered: true,
      pdf: "ready",
      net: sums.net,
      cash: sums.cash,
      bdo: sums.bdo,
      other: sums.other,
    });
  }
  let stampError = "";
  const host = {
    S: store,
    TODAY: deps.today || formatManilaDate(),
    toast: function (msg, kind) {
      if (kind === "err" && msg) stampError = String(msg);
    },
    put: async function (coll, docId, next) {
      await deps.setDoc(coll, docId, next);
      store[coll] = store[coll] || {};
      store[coll][docId] = next;
    },
  };
  const previous = JSON.parse(JSON.stringify(rec));
  await hrApprover.approveItem(host, "rfd", found.id);
  const saved = store.rfds[found.id];
  if (!saved || saved.status !== "Approved" || !saved.pdfIncludesSignature) {
    throw fail(409, stampError || "The request was not approved.", "not_approved");
  }
  saved.approvedBy = APPROVER;
  saved.pdf = "pending";
  delete saved.pdfError;
  await deps.setDoc("rfds", found.id, saved);
  try {
    await writeAudit(deps, {
      itemId: rec.no || found.id,
      kind: "rfd",
      dryRun: false,
      ok: true,
      newStatus: "Approved",
      detail: { id: found.id, payrunId: rec.payrunId || found.id, steps: ["approve"], pdf: "pending" },
    });
  } catch (err) {
    await deps.setDoc("rfds", found.id, previous);
    throw err;
  }
  const queued = await queuePdfRender(deps, { kind: "rfd", id: found.id });
  const filed = moneyTotals(saved);
  return responseBody({
    item: rec.no || found.id,
    kind: "rfd",
    newStatus: "Approved",
    approvedAt: saved.approvedAt || "",
    approvedPdfUrl: null,
    dryRun: false,
    steps: ["approve"],
    already: false,
    rendered: false,
    pdf: "pending",
    pdfQueued: queued.queued,
    net: filed.net,
    cash: filed.cash,
    bdo: filed.bdo,
    other: filed.other,
  });
}

async function regenerateRfd(body, deps, dryRun) {
  const hrDisburse = require("../../public/hr-disburse");
  const id = String(body.id || "").trim();
  if (!id || id.length > 80) throw fail(400, "An RFD id, payrun id, or control number is required.", "bad_request");
  const found = deps.rfd || await findRfd(deps, id);
  if (!found) throw fail(404, "That request for disbursement was not found.", "not_found");
  const rec = found.data;
  if (strStatus(rec) !== "Approved") {
    throw fail(409, "That request is not approved, so its PDF was not regenerated.", "not_approved");
  }
  const store = await rfdStore(deps);
  store.settings = store.settings || {};
  let sig = String(rec.signatureStamp || "").trim() || hrApprover.signatureSrc(store);
  if (!sig) {
    throw fail(409, "Attach Jeffrey's e-signature in Settings → HR e-signatures (filename jeffrey, corro, ceo, or signatory) before approving.", "missing_signature");
  }
  const fetchUploadBytes = makeFetchUploadBytes(deps);
  try {
    sig = await signatureDataUrl(sig, fetchUploadBytes);
  } catch (err) {
    throw fail(409, (err && err.message) || "Jeffrey's e-signature could not be read.", "missing_signature");
  }
  const sums = moneyTotals(rec);
  if (dryRun && !wantsRender(body)) {
    return responseBody({
      item: rec.no || found.id,
      kind: "rfd-regenerate",
      newStatus: "Approved",
      approvedAt: rec.approvedAt || "",
      approvedPdfUrl: null,
      dryRun: true,
      steps: ["render"],
      already: false,
      rendered: false,
      pdf: "skipped",
      net: sums.net,
      cash: sums.cash,
      bdo: sums.bdo,
      other: sums.other,
    });
  }
  if (dryRun) {
    const html = hrDisburse.printHtml(rec, { signature: sig });
    const renderedPdf = await renderForApproval(deps, html, true, 409, "The disbursement form could not be built.", "not_approved");
    if (!renderedPdf.ok) {
      return responseBody({
        item: rec.no || found.id,
        kind: "rfd-regenerate",
        newStatus: "Approved",
        approvedAt: rec.approvedAt || "",
        approvedPdfUrl: null,
        dryRun: true,
        steps: ["render"],
        already: false,
        rendered: false,
        pdf: "error",
        renderError: renderedPdf.renderError,
        diagnostic: renderedPdf.diagnostic,
        net: sums.net,
        cash: sums.cash,
        bdo: sums.bdo,
        other: sums.other,
      });
    }
    return responseBody({
      item: rec.no || found.id,
      kind: "rfd-regenerate",
      newStatus: "Approved",
      approvedAt: rec.approvedAt || "",
      approvedPdfUrl: null,
      dryRun: true,
      steps: ["render"],
      already: false,
      rendered: true,
      pdf: "ready",
      net: sums.net,
      cash: sums.cash,
      bdo: sums.bdo,
      other: sums.other,
    });
  }
  const next = Object.assign({}, rec, { pdf: "pending" });
  delete next.pdfError;
  await deps.setDoc("rfds", found.id, next);
  await writeAudit(deps, {
    itemId: rec.no || found.id,
    kind: "rfd-regenerate",
    dryRun: false,
    ok: true,
    newStatus: "Approved",
    action: "regenerate",
    detail: { id: found.id, steps: ["queue"], pdf: "pending" },
  });
  const queued = await queuePdfRender(deps, { kind: "rfd", id: found.id });
  return responseBody({
    item: rec.no || found.id,
    kind: "rfd-regenerate",
    newStatus: "Approved",
    approvedAt: rec.approvedAt || "",
    approvedPdfUrl: null,
    dryRun: false,
    steps: ["queue"],
    already: false,
    rendered: false,
    pdf: "pending",
    pdfQueued: queued.queued,
    net: sums.net,
    cash: sums.cash,
    bdo: sums.bdo,
    other: sums.other,
  });
}

function strStatus(rec) {
  return String((rec && rec.status) || "").trim();
}

/* ------------------------------------------------------------------
   What waits for Jeffrey (kind "list"), for the Corro connector.
   Payruns HR has submitted (Finalize / Approve is Jeffrey's), and the
   Approver tab's own queue: leaves, cash advances, contracts and requests
   for disbursement. Read-only; nothing is written and nothing is audited.
   This bot approves payrun, leave, rfd and (2026-12-08a) doc — a COE,
   notice, memo or contract; a cash advance is listed with botCanApprove
   false.
   ------------------------------------------------------------------ */
const PAYRUN_HEADS = "id,status:data->>status,kind:data->>kind,from:data->>from,to:data->>to," +
  "submittedBy:data->>submittedBy,submittedAt:data->>submittedAt,rfdNo:data->>rfdNo,pdf:data->>pdf";

/* payRunStatusOf (hr-project-pay.js) without loading the payroll engine */
function payrunSubmitted(status) {
  const s = String(status || "").trim().toLowerCase();
  return s === "submitted" || s === "submitted for approval";
}

function payLabel(kind, from, to) {
  /* 2026-12-15c: the 13th month pay is filed as its own request */
  if (kind === "13th") return ("13th month pay " + [from, to].filter(Boolean).join(" to ")).trim();
  const name = kind === "semi" ? "Semi-monthly" : kind === "weekly" ? "Weekly" : String(kind || "");
  return (name + " payroll " + [from, to].filter(Boolean).join(" to ")).trim();
}

function moneyOf(rec) {
  const out = {};
  if (!rec) return out;
  ["gross", "ded", "net", "cash", "bdo", "other"].forEach(function (key) {
    if (rec[key] != null && rec[key] !== "" && isFinite(Number(rec[key]))) out[key] = Number(rec[key]);
  });
  if (Array.isArray(rec.payees)) out.people = rec.payees.length;
  return out;
}

/* a link the phone can open; the files function and data URLs need the HR sign-in */
function openableLink(url) {
  const u = String(url || "").trim();
  return /^https:\/\//i.test(u) && u.indexOf("/.netlify/functions/files") < 0 ? u : "";
}

async function listWaiting(deps) {
  const settingsRow = await deps.getDoc("meta", "settings");
  const settings = (settingsRow && settingsRow.data) || {};
  const [employees, leaves, advances, rfds, docreg, heads] = await Promise.all([
    loadMap(deps, "employees"),
    loadMap(deps, "leaves"),
    loadMap(deps, "advances"),
    loadMap(deps, "rfds"),
    loadMap(deps, "docreg"),
    deps.rest({
      method: "GET",
      path: "/rest/v1/docs",
      query: "collection=eq.payruns&select=" + PAYRUN_HEADS + "&order=id.asc",
    }),
  ]);
  const items = [];
  (Array.isArray(heads) ? heads : []).forEach(function (h) {
    if (!h || !h.id || !payrunSubmitted(h.status)) return;
    const rfd = rfds[h.id] || null;
    items.push(Object.assign({
      kind: "payrun",
      id: h.id,
      label: payLabel(h.kind, h.from, h.to),
      payKind: h.kind || "",
      from: h.from || "",
      to: h.to || "",
      status: "Submitted",
      submittedBy: h.submittedBy || "",
      submittedAt: h.submittedAt || "",
      rfdNo: (rfd && rfd.no) || h.rfdNo || "",
      when: h.submittedAt || h.from || "",
      botCanApprove: true,
    }, moneyOf(rfd)));
  });
  const S = { employees: employees, leaves: leaves, advances: advances, rfds: rfds, docreg: docreg, settings: settings, ui: {} };
  hrApprover.queueItems(S).forEach(function (row) {
    const item = {
      kind: row.kind,
      id: row.id,
      no: row.no || "",
      employee: row.employee || "",
      detail: row.detail || "",
      evaluator: row.evaluator || "",
      when: row.when || "",
      botCanApprove: row.kind === "leave" || row.kind === "rfd" || row.kind === "doc" ||
        (row.kind === "contract" && !scanToStamp(docreg[row.id])),
    };
    if (row.kind === "rfd") {
      const r = rfds[row.id] || {};
      Object.assign(item, { label: "Request for Disbursement " + (r.no || "") + " · " + payLabel(r.payKind, r.from, r.to), payrunId: r.payrunId || r.id || "" }, moneyOf(r));
    }
    if (row.kind === "leave") {
      const l = leaves[row.id] || {};
      if (l.reason) item.reason = String(l.reason).slice(0, 300);
    }
    const link = openableLink(row.pdf);
    if (link) item.pdf = link;
    if (row.kind === "doc" || row.kind === "contract") {
      item.series = row.series || "";
      const up = (docreg[row.id] || {}).raise;
      if (up) { item.effective = up.from; item.lines = up.lines.map(hrRaise.lineText); }
      item.approveAs = "doc";
    }
    if (!item.botCanApprove) item.note = "Approve this one in the HR portal, Approver tab.";
    items.push(item);
  });
  const counts = {};
  items.forEach(function (it) { counts[it.kind] = (counts[it.kind] || 0) + 1; });
  const pendingPdfs = [];
  (Array.isArray(heads) ? heads : []).forEach(function (h) {
    if (!h || !h.id) return;
    if (h.pdf !== "pending" && h.pdf !== "error") return;
    pendingPdfs.push({
      kind: "payrun",
      id: h.id,
      pdf: h.pdf,
      label: payLabel(h.kind, h.from, h.to),
      retry: "render",
    });
  });
  Object.keys(rfds || {}).forEach(function (key) {
    const row = rfds[key];
    if (!row || (row.pdf !== "pending" && row.pdf !== "error")) return;
    if (String(row.status || "") !== "Approved") return;
    pendingPdfs.push({
      kind: "rfd",
      id: row.id || key,
      no: row.no || "",
      pdf: row.pdf,
      pdfError: row.pdfError || "",
      retry: "render",
    });
  });
  return { kind: "list", at: formatManilaIso(), counts: counts, items: items, pendingPdfs: pendingPdfs };
}

/* ------------------------------------------------------------------
   A COE, Notice to Explain, Disciplinary or Company Memo, or a contract
   (kind "doc", 2026-12-08a): the Approver tab's Approve, as Jeffrey.
   hrApprover.approveRecord puts Jeffrey's e-signature and the
   Administrative Head's (Marian) on the register entry; the portal draws
   them on the form from then on. Nothing is rendered here.
   ------------------------------------------------------------------ */
async function findDoc(deps, id) {
  const key = String(id || "").trim();
  if (!key) return null;
  const direct = await deps.getDoc("docreg", key);
  if (direct && direct.data) return { id: direct.id, data: Object.assign({ id: direct.id }, direct.data) };
  const all = await loadMap(deps, "docreg");
  const hits = Object.keys(all)
    .map(function (k) { return all[k]; })
    .filter(function (d) { return d && d.status !== "Void" && hrDisburseSameNo(d.no, key); });
  if (hits.length > 1) throw fail(409, "More than one document uses that number.", "ambiguous");
  if (!hits.length) return null;
  return { id: hits[0].id, data: hits[0] };
}

/* A contract the employee signed on paper and HR uploaded: the portal's Approve
   stamps Jeffrey onto that scan. This door cannot, so it leaves those to the portal. */
function scanToStamp(rec) {
  return !!(rec && hrApprover.isEmploymentContract(rec) && hrApprover.employeeUploadUrl(rec, "contract"));
}

/* "COE2026 - 05" and "coe2026-5" are one number (same rule as the page). */
function hrDisburseSameNo(a, b) {
  return require("../../public/hr-doc-approval").sameNo(a, b);
}

/* A salary increase: the approved rates go on the 201 files. If this stops
   halfway, the HR portal finishes it the next time it opens; a line already
   saved is never added twice. */
async function applyRaises(deps, id, rec) {
  const today = deps.today || formatManilaDate();
  for (const l of rec.raise.lines || []) {
    const row = await deps.getDoc("employees", l.empId);
    const next = row && row.data ? hrRaise.applyRaise(row.data, rec, today) : null;
    if (next) await deps.setDoc("employees", l.empId, next);
  }
  await deps.setDoc("docreg", id, Object.assign({}, rec, { raise: Object.assign({}, rec.raise, { appliedOn: today }) }));
}

async function approveDoc(body, deps, dryRun) {
  const id = String(body.id || "").trim();
  if (!id || id.length > 80) throw fail(400, "A document id or number is required.", "bad_request");
  const found = await findDoc(deps, id);
  if (!found) throw fail(404, "That document was not found.", "not_found");
  const rec = found.data;
  if (!hrApprover.isApprovalDoc(rec)) {
    throw fail(409, "That document does not go through approval.", "not_waiting");
  }
  if (rec.approverStatus === "Approved" && rec.pdfIncludesSignature) {
    return responseBody({
      item: rec.no || found.id,
      kind: "doc",
      newStatus: "Approved",
      approvedAt: rec.approvedAt || "",
      dryRun: dryRun,
      steps: [],
      already: true,
    });
  }
  if (rec.approverStatus !== hrApprover.FOR_APPROVAL) {
    throw fail(409, "That document is " + (rec.approverStatus || rec.status || "not waiting") + ", not For approval.", "not_waiting");
  }
  if (scanToStamp(rec)) {
    throw fail(409, "This contract has a signed scan to stamp. Approve it in the HR portal, Approver tab.", "needs_portal");
  }
  const settingsRow = await deps.getDoc("meta", "settings");
  const S = { settings: Object.assign({}, (settingsRow && settingsRow.data) || {}), employees: {} };
  /* what the paper is drawn from, so a later change of wording shows */
  const source = { CM: "memos", NTE: "nte", DM: "discipline" }[rec.seriesKey];
  if (source && !rec.body) S[source] = await loadMap(deps, source);
  const signature = hrApprover.signatureSrc(S);
  const adminSignature = hrApprover.adminSignatureSrc(S);
  if (!signature) throw fail(409, "Jeffrey's e-signature is not in Settings → HR e-signatures.", "missing_signature");
  if (!adminSignature) throw fail(409, "Marian's e-signature (Administrative Head) is not in Settings → HR e-signatures.", "missing_signature");
  const now = deps.now || manilaStamp();
  const result = hrApprover.approveRecord(rec, {
    kind: hrApprover.isEmploymentContract(rec) ? "contract" : "doc",
    signature: signature,
    adminSignature: adminSignature,
    adminBy: S.settings.adminHead || "Marian U. Corro",
    by: APPROVER,
    at: formatManilaIso(),
    on: deps.today || formatManilaDate(),
  });
  if (!result.ok) throw fail(409, result.error || "The document was not approved.", "not_approved");
  const dated = hrApprover.noticeDates(S, rec, result.record.approvedOn);
  if (dated) {
    S.nte[dated.id] = dated;
    result.record.date = dated.issued;
  }
  if (rec.seriesKey === "COE" && !rec.body && rec.empId) {
    const person = await deps.getDoc("employees", rec.empId);
    if (person && person.data) S.employees[rec.empId] = person.data;
  }
  const key = hrApprover.paperKey(S, result.record);
  if (key) result.record.paperKey = key;
  if (!dryRun) {
    /* the register row keeps its own id: the portal opens and queues by it */
    const next = Object.assign({}, result.record, { id: found.id });
    if (dated) await deps.setDoc("nte", dated.id, dated);
    await deps.setDoc("docreg", found.id, next);
    if (next.raise) await applyRaises(deps, found.id, next);
    await writeAudit(deps, {
      itemId: rec.no || found.id,
      kind: "doc",
      dryRun: false,
      ok: true,
      newStatus: "Approved",
      detail: { series: rec.seriesKey || "", docId: found.id },
    });
  }
  return responseBody({
    item: rec.no || found.id,
    kind: "doc",
    newStatus: "Approved",
    approvedAt: dryRun ? "" : now,
    dryRun: dryRun,
    steps: ["approve"],
    already: false,
  });
}

function parseBody(event) {
  if (!event || event.body == null || event.body === "") return {};
  try {
    const value = typeof event.body === "string" ? JSON.parse(event.body) : event.body;
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw fail(400, "Send a JSON object.", "bad_request");
    }
    return value;
  } catch (err) {
    if (err && err.statusCode) throw err;
    throw fail(400, "That body is not JSON.", "bad_request");
  }
}

function renderKindOf(body) {
  const kind = String((body && body.kind) || "").trim().toLowerCase();
  if (kind === "payrun") return "payrun";
  if (kind === "rfd" || kind === "rfd-regenerate") return "rfd";
  const hinted = String((body && (body.for || body.target)) || "").trim().toLowerCase();
  if (hinted === "payrun" || hinted === "rfd") return hinted;
  if (PAYRUN_ID.test(String((body && body.id) || ""))) return "payrun";
  return "rfd";
}

async function rememberPdfFailure(deps, collection, id, saved, err) {
  const next = Object.assign({}, saved, {
    pdf: "error",
    pdfError: String((err && err.message) || "PDF render failed").slice(0, 300),
    pdfDiagnostic: (err && err.diagnostic) || null,
  });
  try { await deps.setDoc(collection, id, next); } catch (e2) {}
  try {
    await writeAudit(deps, {
      itemId: (saved && (saved.no || saved.id)) || id,
      kind: collection === "payruns" ? "payrun" : "rfd",
      dryRun: false,
      ok: false,
      newStatus: (saved && saved.status) || "",
      action: "render",
      detail: {
        pdf: "error",
        error: next.pdfError,
        code: err && err.code,
        diagnostic: next.pdfDiagnostic,
      },
    });
  } catch (e3) {}
  return next;
}

async function renderPayrunFile(deps, rawId) {
  const id = String(rawId || "").trim();
  if (!PAYRUN_ID.test(id)) throw fail(400, "Payrun id must look like weekly|2026-11-19.", "bad_request");
  const payroll = deps.payroll || require("./payroll-engine");
  const engine = deps.engine || payroll.loadEngine();
  const store = deps.store || await payrollStore(deps);
  if (deps.clock) deps.clock.mark("load");
  const existing = (store.payruns && store.payruns[id]) || null;
  const row = existing || (await deps.getDoc("payruns", id));
  const saved = existing || (row && row.data ? Object.assign({ id: id }, row.data) : null);
  if (!saved || engine.payRunStatusOf(saved) !== "approved") {
    throw fail(409, "That payrun is not approved, so its PDF was not drawn.", "not_approved");
  }
  const period = periodFor(engine, id, saved);
  const today = deps.today || formatManilaDate();
  const lines = deps.lines || payroll.linesFor(store, period.kind, period.from, period.to, today);
  if (deps.clock) deps.clock.mark("compute");
  const html = deps.printHtml
    ? deps.printHtml(store, period, lines, saved, today)
    : payroll.printHtmlFor(store, period.kind, { from: period.from, to: period.to }, lines, saved, today);
  const render = deps.renderPrintPdf || require("./print-pdf").renderPrintPdf;
  const sums = moneyTotals(lines);
  try {
    const bytes = await render(html, { requireChromium: true });
    if (!bytes || !Buffer.from(bytes).length) throw fail(500, "The payroll PDF could not be rendered.", "pdf_failed");
    if (deps.clock) deps.clock.mark("render");
    const objectPath = "bot-approve/payruns/" + safeSegment(id) + ".pdf";
    const pdfUrl = await storePdf(deps, objectPath, bytes);
    const next = Object.assign({}, saved, {
      pdf: "ready",
      approvedPdfPath: objectPath,
      approvedPdfLink: pdfUrl,
    });
    delete next.pdfError;
    delete next.pdfDiagnostic;
    await deps.setDoc("payruns", id, next);
    await writeAudit(deps, {
      itemId: id,
      kind: "payrun",
      dryRun: false,
      ok: true,
      newStatus: "approved",
      action: "render",
      detail: { pdf: "ready", steps: ["render"] },
    });
    if (deps.clock) deps.clock.mark("store");
    return responseBody(Object.assign({
      item: id,
      kind: "payrun",
      newStatus: "approved",
      approvedAt: saved.approvedAt || "",
      approvedPdfUrl: pdfUrl,
      dryRun: false,
      steps: ["render"],
      already: false,
      rendered: true,
      pdf: "ready",
    }, { net: sums.net, cash: sums.cash, bdo: sums.bdo, other: sums.other }));
  } catch (err) {
    const failed = await rememberPdfFailure(deps, "payruns", id, saved, err);
    return responseBody({
      item: id,
      kind: "payrun",
      newStatus: saved.status || "approved",
      approvedAt: saved.approvedAt || "",
      approvedPdfUrl: null,
      dryRun: false,
      steps: ["render"],
      already: false,
      rendered: false,
      pdf: "error",
      renderError: failed.pdfError,
      diagnostic: failed.pdfDiagnostic,
    });
  }
}

async function renderRfdFile(deps, rawId) {
  const hrDisburse = require("../../public/hr-disburse");
  const found = deps.rfd || await findRfd(deps, rawId);
  if (!found) throw fail(404, "That request for disbursement was not found.", "not_found");
  const rec = found.data;
  if (strStatus(rec) !== "Approved") {
    throw fail(409, "That request is not approved, so its PDF was not drawn.", "not_approved");
  }
  if (deps.clock) deps.clock.mark("load");
  const store = await rfdStore(deps);
  store.settings = store.settings || {};
  let sig = String(rec.signatureStamp || "").trim() || hrApprover.signatureSrc(store);
  if (!sig) {
    throw fail(409, "Attach Jeffrey's e-signature in Settings → HR e-signatures (filename jeffrey, corro, ceo, or signatory) before approving.", "missing_signature");
  }
  const fetchUploadBytes = makeFetchUploadBytes(deps);
  sig = await signatureDataUrl(sig, fetchUploadBytes);
  const html = hrDisburse.printHtml(rec, { signature: sig });
  const render = deps.renderPrintPdf || require("./print-pdf").renderPrintPdf;
  const sums = moneyTotals(rec);
  if (deps.clock) deps.clock.mark("compute");
  try {
    const bytes = await render(html, { requireChromium: true });
    if (!bytes || !Buffer.from(bytes).length) throw fail(500, "The disbursement PDF could not be rendered.", "pdf_failed");
    if (deps.clock) deps.clock.mark("render");
    const objectPath = "bot-approve/rfds/" + safeSegment(rec.no || found.id) + ".pdf";
    const pdfUrl = await storePdf(deps, objectPath, bytes);
    const next = Object.assign({}, rec, {
      pdf: "ready",
      approvedPdfPath: objectPath,
      approvedPdfLink: pdfUrl,
      signedLink: pdfUrl,
    });
    delete next.pdfError;
    delete next.pdfDiagnostic;
    await deps.setDoc("rfds", found.id, next);
    await writeAudit(deps, {
      itemId: rec.no || found.id,
      kind: "rfd",
      dryRun: false,
      ok: true,
      newStatus: "Approved",
      action: "render",
      detail: { pdf: "ready", steps: ["render"], id: found.id },
    });
    if (deps.clock) deps.clock.mark("store");
    return responseBody({
      item: rec.no || found.id,
      kind: "rfd",
      newStatus: "Approved",
      approvedAt: rec.approvedAt || "",
      approvedPdfUrl: pdfUrl,
      dryRun: false,
      steps: ["render"],
      already: false,
      rendered: true,
      pdf: "ready",
      net: sums.net,
      cash: sums.cash,
      bdo: sums.bdo,
      other: sums.other,
    });
  } catch (err) {
    const failed = await rememberPdfFailure(deps, "rfds", found.id, rec, err);
    return responseBody({
      item: rec.no || found.id,
      kind: "rfd",
      newStatus: "Approved",
      approvedAt: rec.approvedAt || "",
      approvedPdfUrl: null,
      dryRun: false,
      steps: ["render"],
      already: false,
      rendered: false,
      pdf: "error",
      renderError: failed.pdfError,
      diagnostic: failed.pdfDiagnostic,
      net: sums.net,
      cash: sums.cash,
      bdo: sums.bdo,
      other: sums.other,
    });
  }
}

async function performRender(event, deps) {
  checkLimit(event);
  const keyId = await authorize(event, deps);
  if (deps.clock) deps.clock.mark("auth");
  const body = parseBody(event);
  const kind = renderKindOf(body);
  deps = Object.assign({}, deps, { auditExtra: keyId ? { key: keyId } : {} });
  const result = kind === "payrun"
    ? await renderPayrunFile(deps, body.id)
    : await renderRfdFile(deps, body.id);
  return json(200, result);
}

async function perform(event, deps) {
  checkLimit(event);
  const keyId = await authorize(event, deps);
  if (deps.clock) deps.clock.mark("auth");
  const body = parseBody(event);
  const kind = String(body.kind || "").trim().toLowerCase();
  const dryRun = body.dryRun === true || body.dryRun === "true" || body.dryRun === 1;
  if (kind === "list") return json(200, await listWaiting(deps));
  if (kind === "render") {
    const target = renderKindOf(body);
    const id = String(body.id || "").trim();
    if (!id) throw fail(400, "An id is required.", "bad_request");
    const queued = await queuePdfRender(deps, { kind: target, id: id });
    if (deps.clock) deps.clock.mark("queue");
    return json(200, responseBody({
      item: id,
      kind: "render",
      newStatus: "",
      approvedPdfUrl: null,
      dryRun: false,
      steps: ["queue"],
      already: false,
      rendered: false,
      pdf: "pending",
      pdfQueued: queued.queued,
    }));
  }
  if (kind !== "payrun" && kind !== "leave" && kind !== "rfd" && kind !== "rfd-regenerate" && kind !== "doc") {
    throw fail(400, "kind must be list, payrun, leave, rfd, rfd-regenerate, render, or doc.", "bad_request");
  }
  /* which key and which caller, for the audit row (never the secret) */
  const client = String(body.client || "").replace(/[^\w .()@:-]/g, "").slice(0, 60);
  deps = Object.assign({}, deps, { auditExtra: Object.assign(keyId ? { key: keyId } : {}, client ? { client: client } : {}) });
  try {
    const result = kind === "payrun"
      ? await approvePayrun(body, deps, dryRun)
      : kind === "rfd"
        ? await approveRfd(body, deps, dryRun)
        : kind === "rfd-regenerate"
          ? await regenerateRfd(body, deps, dryRun)
          : kind === "doc"
            ? await approveDoc(body, deps, dryRun)
            : await approveLeave(body, deps, dryRun);
    if (dryRun) {
      const detail = { steps: result.steps, already: result.already };
      if (result.rendered === false) {
        detail.rendered = false;
        if (result.renderError) detail.renderError = result.renderError;
        if (result.diagnostic) detail.diagnostic = result.diagnostic;
      }
      await writeAudit(deps, {
        itemId: result.item,
        kind: kind,
        dryRun: true,
        ok: true,
        newStatus: result.newStatus,
        action: "dry-run",
        detail: detail,
      });
    }
    if (deps.clock) console.log("HR approve stage timings " + JSON.stringify(deps.clock.snapshot("done")));
    return json(200, result);
  } catch (err) {
    const item = String((body && body.id) || "");
    if (item && err && err.code !== "not_provisioned") {
      try {
        const detail = { error: String(err.message || "failed").slice(0, 300) };
        if (err && err.code) detail.code = err.code;
        if (err && err.diagnostic && typeof err.diagnostic === "object" && !Array.isArray(err.diagnostic)) {
          detail.diagnostic = err.diagnostic;
        }
        await writeAudit(deps, {
          itemId: item,
          kind: kind || "",
          dryRun: dryRun,
          ok: false,
          newStatus: "",
          action: "error",
          detail: detail,
        });
      } catch (auditErr) {
        if (auditErr && auditErr.code === "not_provisioned") throw auditErr;
      }
    }
    throw err;
  }
}

function createHandler(overrides) {
  const supabase = require("./supabase");
  const storage = require("./supabase-storage");
  const given = overrides || {};
  const deps = Object.assign({
    rest: supabase.rest,
    getDoc: supabase.getDoc,
    setDoc: supabase.setDoc,
    deleteDoc: supabase.deleteDoc,
    listCollection: supabase.listCollection,
    putObject: storage.putObject,
    readObject: storage.readObject,
    signDownload: storage.signDownload,
    renderPrintPdf: require("./print-pdf").renderPrintPdf,
    today: null,
    now: null,
  }, given);
  if (!given.createFile && given.drive !== false) {
    const drive = require("./google-drive");
    if (!deps.downloadFile) deps.downloadFile = drive.downloadFile;
    if (!deps.createFile) deps.createFile = drive.createFile;
  }
  return async function handler(event) {
    if (!event || event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
    if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
    const deadlineMs = given.requestDeadlineMs > 0 ? given.requestDeadlineMs : REQUEST_DEADLINE_MS;
    const awaitMs = given.awaitTimeoutMs > 0 ? given.awaitTimeoutMs : AWAIT_TIMEOUT_MS;
    const clock = stageClock();
    const headers = (event && event.headers) || {};
    const authorization = headers.authorization || headers.Authorization || "";
    let timer = null;
    let signal = null;
    try { signal = AbortSignal.timeout(deadlineMs); } catch (e) { signal = null; }
    supabase.bindOutbound({ signal: signal, timeoutMs: awaitMs });
    const depsNow = Object.assign({}, deps, { clock: clock, authorization: authorization });
    const work = perform(event, depsNow);
    work.catch(function () {});
    try {
      return await Promise.race([
        work,
        new Promise(function (_, reject) {
          timer = setTimeout(function () {
            const err = fail(504, "The approval request timed out", "request_timeout");
            err.diagnostic = clock.snapshot("request");
            console.log("HR approve stage timings " + JSON.stringify(err.diagnostic));
            reject(err);
          }, deadlineMs);
        }),
      ]);
    } catch (err) {
      const status = err.statusCode || 500;
      return json(status, errorBody(err));
    } finally {
      if (timer) clearTimeout(timer);
      supabase.bindOutbound(null);
    }
  };
}

function createRenderHandler(overrides) {
  const supabase = require("./supabase");
  const deps = buildDeps(overrides);
  return async function handler(event) {
    if (!event || event.httpMethod === "OPTIONS") return { statusCode: 204, body: "" };
    if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed" });
    const clock = stageClock();
    let signal = null;
    try { signal = AbortSignal.timeout(12 * 60 * 1000); } catch (e) { signal = null; }
    supabase.bindOutbound({ signal: signal, timeoutMs: 60000 });
    try {
      return await performRender(event, Object.assign({}, deps, { clock: clock }));
    } catch (err) {
      const status = err.statusCode || 500;
      return json(status, errorBody(err));
    } finally {
      console.log("HR approve stage timings " + JSON.stringify(clock.snapshot("render")));
      supabase.bindOutbound(null);
    }
  };
}

function buildDeps(overrides) {
  const supabase = require("./supabase");
  const storage = require("./supabase-storage");
  const given = overrides || {};
  const deps = Object.assign({
    rest: supabase.rest,
    getDoc: supabase.getDoc,
    setDoc: supabase.setDoc,
    deleteDoc: supabase.deleteDoc,
    listCollection: supabase.listCollection,
    putObject: storage.putObject,
    readObject: storage.readObject,
    signDownload: storage.signDownload,
    renderPrintPdf: require("./print-pdf").renderPrintPdf,
    today: null,
    now: null,
  }, given);
  if (!given.createFile && given.drive !== false) {
    const drive = require("./google-drive");
    if (!deps.downloadFile) deps.downloadFile = drive.downloadFile;
    if (!deps.createFile) deps.createFile = drive.createFile;
  }
  return deps;
}

module.exports = {
  APPROVER: APPROVER,
  VIA: VIA,
  authorize: authorize,
  createHandler: createHandler,
  createRenderHandler: createRenderHandler,
  manilaStamp: manilaStamp,
  perform: perform,
  sha256: sha256,
  safeSegment: safeSegment,
  personSplit: personSplit,
  splitProblems: splitProblems,
};
