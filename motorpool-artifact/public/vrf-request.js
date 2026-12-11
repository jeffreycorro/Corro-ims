/**
 * Shared New VRF hold shape and the edit rules for a VRF that is still
 * Requested. The portal form (sendForApproval) and the key-gated vrf-api
 * both build the reserve through buildHold, then the server assigns the
 * number (motorpool_issue_record). This file does not mint VRF numbers.
 *
 * Works in the browser (window.VrfRequest) and under node.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.VrfRequest = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var BUILD = "2026-12-11 a";
  var SOURCE_CHOICES = { "motor pool": "Motor Pool", motorpool: "Motor Pool", psrf: "PSRF", lrf: "LRF" };

  /* Keys an edit must never apply. The API strips these even if a caller sends them. */
  var FORBIDDEN = {
    status: 1,
    approvedBy: 1,
    approvedAt: 1,
    approvedBudget: 1,
    approvedVia: 1,
    approvedSig: 1,
    approvedSigName: 1,
    approverNote: 1,
    decisionNote: 1,
    via: 1,
    liquidatedAt: 1,
    liquidatedBy: 1,
    liquidation: 1,
    actual: 1,
    liq: 1,
    printedAt: 1,
    printed: 1,
    printedAs: 1,
    mayPrint: 1,
    printFlag: 1,
    printFlags: 1,
    cancelledAt: 1,
    cancelledBy: 1,
    cancelOutcome: 1,
    cancelRequest: 1,
    archived: 1,
    archivedAt: 1,
    archivedReason: 1,
    no: 1,
    vrfNo: 1,
    vrfs: 1,
    rev: 1,
    audit: 1,
    createdVia: 1,
    submissionId: 1,
  };

  var EDITABLE_STATUS = {
    "": 1,
    requested: 1,
    draft: 1,
    pending: 1,
    "for approval": 1,
    "sent for approval": 1,
    held: 1,
    "on hold": 1,
  };

  var EDIT_KEYS = [
    "no",
    "vrfNo",
    "status",
    "date",
    "createdAt",
    "createdBy",
    "submittedAt",
    "veh",
    "project",
    "work",
    "kind",
    "requestedBy",
    "requestedByEmpNo",
    "budget",
    "draftPurpose",
    "scope",
    "draftOdo",
    "odoAtRequest",
    "draftLines",
    "source",
    "sourceNo",
    "createdVia",
    "driver",
    "gauge",
    "receipt",
    "receiptNo",
    "litres",
    "submissionId",
    "jo",
    "needBy",
    "audit",
  ];

  function clone(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }

  function moneyNum(v) {
    if (v == null || v === "") return 0;
    if (typeof v === "number") return isFinite(v) ? v : 0;
    var n = parseFloat(String(v).replace(/[₱,\s]/g, "").trim());
    return isFinite(n) ? n : 0;
  }

  function lineMoney(l) {
    if (!l) return 0;
    var q = moneyNum(l.qty);
    var p = moneyNum(l.price);
    if (q || p) return q * p;
    return moneyNum(l.total);
  }

  function isFuel(c) {
    return /^\s*fuel\s*[—–-]/i.test(String(c || ""));
  }

  function fuelLitersMissing(v) {
    if (v == null || v === "") return true;
    var n = parseFloat(String(v).replace(/,/g, ""));
    return !isFinite(n) || n <= 0;
  }

  function fuelQtyNum(v) {
    if (v == null || v === "") return 0;
    var n = parseFloat(String(v).replace(/,/g, ""));
    return isFinite(n) && n > 0 ? n : 0;
  }

  function normalizeFuelLine(line) {
    if (!line || typeof line !== "object" || !isFuel(line.cat)) return line;
    var qty = fuelQtyNum(line.qty);
    var needUnit = String(line.unit == null ? "" : line.unit).trim() !== "liters";
    var needLiters = fuelLitersMissing(line.liters) && qty > 0;
    if (!needUnit && !needLiters) return line;
    line.unit = "liters";
    if (needLiters) line.liters = qty;
    return line;
  }

  function fuelLitresOf(r) {
    if (!r) return 0;
    var raw = r.liters != null && r.liters !== "" ? r.liters : r.litres != null && r.litres !== "" ? r.litres : "";
    var L = parseFloat(raw);
    if (isFinite(L) && L > 0) return L;
    var unit = String(r.unit || "")
      .trim()
      .toLowerCase();
    if (unit === "l" || unit === "lt" || unit === "ltr" || unit === "liter" || unit === "litre" || unit === "liters" || unit === "litres") {
      var q = parseFloat(r.qty);
      if (isFinite(q) && q > 0) return q;
    }
    return 0;
  }

  function isFuelReserveSupplier(s) {
    return String(s == null ? "" : s).trim().toUpperCase() === "FUEL RESERVE";
  }

  function fuelSpendKind(draft) {
    draft = draft || {};
    var work = String(draft.work || "").toUpperCase();
    var lines = draft.lines || [];
    var hasFuel = false;
    var fromReserve = work === "FUEL-RES";
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i] || {};
      if (isFuel(l.cat)) hasFuel = true;
      if (isFuelReserveSupplier(l.supplier)) fromReserve = true;
    }
    if (work === "FUEL-BULK") return "fuel-bulk";
    if (fromReserve && work !== "FUEL-STN") return "fuel-issue";
    if (hasFuel || work === "FUEL-STN") return "fuel-bulk";
    return "job";
  }

  function fillReserveFuelLitres(reserve) {
    if (!reserve || typeof reserve !== "object") return reserve;
    (reserve.draftLines || []).forEach(normalizeFuelLine);
    var sum = 0;
    var any = false;
    (reserve.draftLines || []).forEach(function (l) {
      if (!l || !isFuel(l.cat)) return;
      any = true;
      sum += fuelLitresOf(l);
    });
    if (!any || !(sum > 0) || !fuelLitersMissing(reserve.litres)) return reserve;
    reserve.litres = sum;
    return reserve;
  }

  function parseOdo(v) {
    if (v == null || String(v).trim() === "") return null;
    var n = parseFloat(String(v).replace(/,/g, "").trim());
    return isFinite(n) ? n : null;
  }

  function canonVrfSource(v) {
    var key = String(v == null ? "" : v)
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
    return SOURCE_CHOICES[key] || "";
  }

  function sourceNoText(v) {
    return String(v == null ? "" : v).trim();
  }

  function copyVrfSourceFields(target, from) {
    if (!target || !from) return target;
    var src = canonVrfSource(from.source);
    var no = sourceNoText(from.sourceNo);
    if (src) target.source = src;
    if (no) target.sourceNo = no;
    return target;
  }

  function spendTotal(lines) {
    return (lines || [])
      .filter(function (l) {
        return l && l.cat && (moneyNum(l.qty) || moneyNum(l.price));
      })
      .reduce(function (a, l) {
        return a + lineMoney(l);
      }, 0);
  }

  function lineSummary(lines) {
    return (lines || [])
      .map(function (l) {
        return (l.item || l.cat) + " ×" + (l.qty || 1);
      })
      .join(", ");
  }

  function mapDraftLine(l, work) {
    return {
      cat: l.cat,
      item: l.item,
      supplier: l.supplier,
      qty: l.qty,
      unit: l.unit,
      price: l.price,
      liters: l.liters,
      work: l.work || work,
    };
  }

  function keptLines(lines) {
    return (lines || [])
      .filter(function (l) {
        return l && l.cat && (moneyNum(l.qty) || moneyNum(l.price));
      })
      .map(function (l) {
        return normalizeFuelLine(Object.assign({}, l));
      });
  }

  function fail(code, message, statusCode) {
    return { ok: false, code: code, statusCode: statusCode || 400, message: message };
  }

  function oneRequester(value) {
    var text = String(value == null ? "" : value);
    var parts = text
      .split(/[;|\n]/)
      .map(function (s) {
        return s.replace(/\s+/g, " ").trim();
      })
      .filter(Boolean);
    if (parts.length > 1) return fail("one_requester", "Pick exactly one requester.");
    var name = text.replace(/\s+/g, " ").trim();
    if (!name || name.toUpperCase() === "MOTORPOOL DEPT.") {
      return fail("requester_required", "Pick who requested this VRF.");
    }
    return { ok: true, requestedBy: name };
  }

  function validateCreate(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return fail("bad_request", "Body must be a JSON object.");
    }
    var veh = String(payload.veh || payload.vehicle || "").trim();
    if (!veh) return fail("bad_request", "Pick a unit first.");
    var work = String(payload.work || "").trim();
    if (!work) return fail("bad_request", "Pick the type of job — the approver decides on that.");
    var who = oneRequester(payload.requestedBy);
    if (!who.ok) return who;
    var lines = keptLines(payload.lines || payload.draftLines);
    if (!lines.length) return fail("bad_request", "Add at least one line so there is a figure to approve.");
    var total = spendTotal(lines);
    if (!(total > 0)) return fail("bad_request", "Put the estimated amounts on the lines — that is what is being approved.");
    var date = String(payload.date || "").trim();
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail("bad_request", "Date must be YYYY-MM-DD.");
    return { ok: true, veh: veh, work: work, requestedBy: who.requestedBy, lines: lines, total: total, date: date };
  }

  /**
   * The reserve object sendForApproval stores before the server numbers it.
   * Status is always Requested. A client-supplied vrfNo or no is dropped.
   */
  function buildHold(input) {
    input = input || {};
    var rows = keptLines(input.lines || input.draftLines);
    var work = input.work;
    var purpose = String(input.purpose == null ? input.draftPurpose || "" : input.purpose);
    var summary = input.summary != null ? String(input.summary) : lineSummary(rows);
    var fuelish = rows.some(function (l) {
      return isFuel(l.cat);
    });
    var litres = null;
    if (fuelish) {
      litres = input.litres != null && input.litres !== "" ? input.litres : 0;
      if (fuelLitersMissing(litres)) {
        litres = rows.reduce(function (a, l) {
          return a + (isFuel(l.cat) ? fuelLitresOf(l) : 0);
        }, 0);
      }
    }
    var budget = input.budget != null && isFinite(Number(input.budget)) ? Number(input.budget) : spendTotal(rows);
    var hold = {
      no: "",
      vrfNo: "",
      date: input.date || "",
      kind: input.kind || fuelSpendKind({ work: work, lines: rows }),
      veh: input.veh || input.vehicle || "",
      work: work,
      litres: fuelish ? litres : null,
      project: input.project || "",
      budget: budget,
      needBy: input.needBy || "",
      scope: (purpose ? purpose + " — " : "") + summary,
      requestedBy: input.requestedBy,
      requestedByEmpNo: input.requestedByEmpNo == null || input.requestedByEmpNo === "" ? null : input.requestedByEmpNo,
      status: "Requested",
      approvedBudget: null,
      approvedBy: "",
      approvedAt: "",
      decisionNote: "",
      vrfs: [],
      jo: input.jo || "",
      actual: null,
      liquidatedAt: "",
      draftLines: rows.map(function (l) {
        return mapDraftLine(l, work);
      }),
      draftOdo: input.odo || input.draftOdo || "",
      odoAtRequest: parseOdo(input.odo != null ? input.odo : input.draftOdo),
      draftPurpose: purpose,
      preparedSig: input.preparedSig || "",
      preparedSigName: input.preparedSigName || "",
      justification: "",
      justifiedBy: "",
      varianceBy: "",
      varianceAt: "",
      varianceNote: "",
      submissionId: input.submissionId || "",
    };
    if (input.createdVia) hold.createdVia = String(input.createdVia);
    if (fuelish) fillReserveFuelLitres(hold);
    if (fuelish && (input.driver != null || input.gauge != null || input.receipt != null || input.fuelPhotos)) {
      hold.driver = String(input.driver || "").trim();
      hold.gauge = input.gauge || "";
      hold.receipt = String(input.receipt || "").trim();
      hold.receiptNo = hold.receipt;
      if (input.fuelPhotos) hold.fuelPhotos = input.fuelPhotos;
      if (input.odoOverride) hold.odoOverride = input.odoOverride;
      if (input.encoderChecklist) hold.encoderChecklist = input.encoderChecklist;
    }
    copyVrfSourceFields(hold, input);
    if (input.site) hold.site = input.site;
    if (input.createdAt) hold.createdAt = String(input.createdAt);
    if (input.createdBy) hold.createdBy = String(input.createdBy);
    if (input.submittedAt) hold.submittedAt = String(input.submittedAt);
    return hold;
  }

  function normStatus(value) {
    return String(value == null ? "" : value)
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
  }

  function revOf(v) {
    var n = Number(v);
    return isFinite(n) && n > 0 ? n : 0;
  }

  /**
   * null when a Requested (or equivalent pre-approval) reserve may be edited.
   * Otherwise a short label: Approved, Liquidated, Cancelled, Not bought, …
   */
  function editBlock(reserve) {
    if (!reserve || typeof reserve !== "object") return "missing";
    var st = normStatus(reserve.status);
    if (reserve.liquidatedAt || st === "liquidated" || st.indexOf("liquidat") === 0) return "Liquidated";
    if (st === "not bought" || st === "not-bought" || normStatus(reserve.cancelOutcome) === "not-bought") return "Not bought";
    if (st === "cancelled" || st === "canceled" || reserve.cancelledAt) return "Cancelled";
    if (st === "approved" || String(reserve.approvedAt || "").trim() || String(reserve.approvedBy || "").trim()) return "Approved";
    if (
      EDITABLE_STATUS[st] ||
      st.indexOf("requested") === 0 ||
      st.indexOf("draft") === 0 ||
      st.indexOf("for approval") >= 0 ||
      st.indexOf("pending") === 0
    ) {
      return null;
    }
    if (!st) return null;
    return String(reserve.status || "locked");
  }

  function pushNote(notes, field, from, to, at, by, note) {
    var a = from == null || from === "" ? "—" : String(from);
    var b = to == null || to === "" ? "—" : String(to);
    if (a === b) return;
    notes.push({ at: at, by: by, field: field, from: a, to: b, note: note || "", via: "api" });
  }

  function sameLines(a, b) {
    return JSON.stringify(a || []) === JSON.stringify(b || []);
  }

  /**
   * Apply an edit onto a Requested reserve. Forbidden keys are ignored.
   * Status, approval, liquidation, print, and identity fields stay as stored.
   */
  function applyUpdate(reserve, patch, opts) {
    opts = opts || {};
    patch = patch && typeof patch === "object" && !Array.isArray(patch) ? patch : {};
    var at = opts.at || "";
    var by = String(opts.by || "").trim();
    if (!by) return fail("requester_required", "Put your name on the change.");
    var block = editBlock(reserve);
    if (block) {
      return {
        ok: false,
        code: "not_editable",
        statusCode: 409,
        message: block + " VRFs cannot be edited.",
        status: block,
      };
    }
    var ignored = [];
    Object.keys(patch).forEach(function (key) {
      if (FORBIDDEN[key]) ignored.push(key);
    });
    ["kind", "scope", "litres"].forEach(function (key) {
      if (Object.prototype.hasOwnProperty.call(patch, key) && ignored.indexOf(key) < 0) ignored.push(key);
    });
    if (Object.prototype.hasOwnProperty.call(patch, "budget") && !Object.prototype.hasOwnProperty.call(patch, "lines") && !Object.prototype.hasOwnProperty.call(patch, "draftLines")) {
      ignored.push("budget");
    }
    var next = clone(reserve);
    var notes = [];

    function sent(key) {
      return Object.prototype.hasOwnProperty.call(patch, key);
    }

    if (sent("veh") || sent("vehicle")) {
      var veh = String(sent("veh") ? patch.veh : patch.vehicle).trim();
      if (!veh) return fail("bad_request", "Pick a unit first.");
      pushNote(notes, "veh", next.veh, veh, at, by, "API edit");
      next.veh = veh;
    }
    if (sent("work")) {
      var work = String(patch.work || "").trim();
      if (!work) return fail("bad_request", "Pick the type of job — the approver decides on that.");
      pushNote(notes, "work", next.work, work, at, by, "API edit");
      next.work = work;
    }
    if (sent("project")) {
      var project = String(patch.project == null ? "" : patch.project).trim();
      pushNote(notes, "project", next.project, project, at, by, "API edit");
      next.project = project;
    }
    if (sent("date")) {
      var date = String(patch.date || "").trim();
      if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail("bad_request", "Date must be YYYY-MM-DD.");
      pushNote(notes, "date", next.date, date, at, by, "API edit");
      next.date = date;
    }
    if (sent("requestedBy")) {
      var who = oneRequester(patch.requestedBy);
      if (!who.ok) return who;
      pushNote(notes, "requestedBy", next.requestedBy, who.requestedBy, at, by, "API edit");
      next.requestedBy = who.requestedBy;
    }
    if (sent("requestedByEmpNo")) {
      var emp = patch.requestedByEmpNo == null || patch.requestedByEmpNo === "" ? null : String(patch.requestedByEmpNo).trim();
      pushNote(notes, "requestedByEmpNo", next.requestedByEmpNo, emp, at, by, "API edit");
      next.requestedByEmpNo = emp;
    }
    if (sent("odo") || sent("draftOdo")) {
      var odo = String(sent("odo") ? patch.odo : patch.draftOdo);
      pushNote(notes, "draftOdo", next.draftOdo, odo, at, by, "API edit");
      next.draftOdo = odo;
      next.odoAtRequest = parseOdo(odo);
    }
    if (sent("purpose") || sent("draftPurpose")) {
      var purpose = String(sent("purpose") ? patch.purpose || "" : patch.draftPurpose || "");
      pushNote(notes, "purpose", next.draftPurpose, purpose, at, by, "API edit");
      next.draftPurpose = purpose;
    }
    if (sent("driver")) {
      var driver = String(patch.driver || "").trim();
      pushNote(notes, "driver", next.driver, driver, at, by, "API edit");
      next.driver = driver;
    }
    if (sent("gauge")) {
      pushNote(notes, "gauge", next.gauge, patch.gauge || "", at, by, "API edit");
      next.gauge = patch.gauge || "";
    }
    if (sent("receipt")) {
      var receipt = String(patch.receipt || "").trim();
      pushNote(notes, "receipt", next.receipt, receipt, at, by, "API edit");
      next.receipt = receipt;
      next.receiptNo = receipt;
    }
    if (sent("jo")) {
      pushNote(notes, "jo", next.jo, patch.jo || "", at, by, "API edit");
      next.jo = patch.jo || "";
    }
    if (sent("needBy")) {
      pushNote(notes, "needBy", next.needBy, patch.needBy || "", at, by, "API edit");
      next.needBy = patch.needBy || "";
    }
    if (sent("source") || sent("sourceNo")) {
      var prevSource = next.source || "";
      var prevNo = next.sourceNo || "";
      var srcIn = sent("source") ? patch.source : next.source;
      var noIn = sent("sourceNo") ? patch.sourceNo : next.sourceNo;
      var src = canonVrfSource(srcIn);
      var srcNo = sourceNoText(noIn);
      if (sent("source") && String(srcIn || "").trim() && !src) {
        ignored.push("source");
      } else if (src) next.source = src;
      else delete next.source;
      if (srcNo) next.sourceNo = srcNo;
      else delete next.sourceNo;
      pushNote(notes, "source", prevSource, next.source || "", at, by, "API edit");
      pushNote(notes, "source no", prevNo, next.sourceNo || "", at, by, "API edit");
    }
    if (sent("lines") || sent("draftLines")) {
      var lines = keptLines(sent("lines") ? patch.lines : patch.draftLines);
      if (!lines.length) return fail("bad_request", "Add at least one line so there is a figure to approve.");
      var mapped = lines.map(function (l) {
        return mapDraftLine(l, next.work);
      });
      if (!sameLines(next.draftLines, mapped)) {
        pushNote(notes, "draftLines", lineSummary(next.draftLines), lineSummary(mapped), at, by, "API edit");
        var prevBudget = next.budget;
        next.draftLines = mapped;
        next.budget = spendTotal(mapped);
        pushNote(notes, "amount", prevBudget, next.budget, at, by, "VRF total");
        next.kind = fuelSpendKind({ work: next.work, lines: mapped });
        var fuelish = mapped.some(function (l) {
          return isFuel(l.cat);
        });
        if (fuelish) {
          next.litres = null;
          fillReserveFuelLitres(next);
        } else {
          next.litres = null;
        }
      }
    }
    if (sent("purpose") || sent("draftPurpose") || sent("lines") || sent("draftLines")) {
      var purposeNow = String(next.draftPurpose || "");
      var summary = lineSummary(next.draftLines);
      next.scope = (purposeNow ? purposeNow + " — " : "") + summary;
    }

    next.audit = (Array.isArray(reserve.audit) ? reserve.audit.slice() : []).concat(notes);
    next.status = reserve.status || "Requested";
    next.no = reserve.no;
    next.vrfNo = reserve.vrfNo;
    next.vrfs = clone(reserve.vrfs) || [];
    next.submissionId = reserve.submissionId;
    if (reserve.createdVia) next.createdVia = reserve.createdVia;
    else delete next.createdVia;
    next.approvedBy = reserve.approvedBy == null ? "" : reserve.approvedBy;
    next.approvedAt = reserve.approvedAt == null ? "" : reserve.approvedAt;
    next.approvedBudget = reserve.approvedBudget == null ? null : reserve.approvedBudget;
    next.decisionNote = reserve.decisionNote == null ? "" : reserve.decisionNote;
    next.liquidatedAt = reserve.liquidatedAt == null ? "" : reserve.liquidatedAt;
    next.actual = reserve.actual == null ? null : reserve.actual;
    ["approvedVia", "approverNote", "printedAt", "printedAs", "mayPrint", "cancelledAt", "cancelledBy", "cancelOutcome", "archived", "archivedAt"].forEach(
      function (key) {
        if (reserve[key] === undefined) delete next[key];
        else next[key] = reserve[key];
      }
    );
    if (notes.length) next.rev = revOf(reserve.rev) + 1;
    return { ok: true, reserve: next, ignored: ignored, changed: notes.length > 0, notes: notes };
  }

  function editView(reserve, meta) {
    meta = meta || {};
    var out = {};
    if (reserve) {
      EDIT_KEYS.forEach(function (key) {
        if (reserve[key] !== undefined) out[key] = reserve[key];
      });
    }
    var block = editBlock(reserve);
    return {
      vrf: String((reserve && reserve.vrfNo) || meta.vrf || ""),
      reserve: String((reserve && reserve.no) || meta.reserve || ""),
      status: (reserve && reserve.status) || "",
      updatedAt: meta.updatedAt || null,
      rev: revOf(reserve && reserve.rev),
      editable: !block,
      record: out,
    };
  }

  return {
    BUILD: BUILD,
    FORBIDDEN: FORBIDDEN,
    EDIT_KEYS: EDIT_KEYS,
    applyUpdate: applyUpdate,
    buildHold: buildHold,
    canonVrfSource: canonVrfSource,
    editBlock: editBlock,
    editView: editView,
    fail: fail,
    fuelSpendKind: fuelSpendKind,
    isFuel: isFuel,
    keptLines: keptLines,
    moneyNum: moneyNum,
    oneRequester: oneRequester,
    revOf: revOf,
    spendTotal: spendTotal,
    validateCreate: validateCreate,
  };
});
