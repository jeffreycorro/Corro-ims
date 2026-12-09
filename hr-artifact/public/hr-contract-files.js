/**
 * Uploaded employee contracts for the CorConDev HR portal.
 * One row in the empcontracts collection per file. The bytes live in the
 * private hr-uploads bucket under contracts/ and are opened through the
 * files function (a short-lived signed link). HR and admin only.
 *
 * Two kinds, listed apart: an employment contract, and a salary increase.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.hrContractFiles = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var COLLECTION = "empcontracts";
  var FILE_LIMIT = 20 * 1024 * 1024;
  var ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.gif,.heic,.heif,application/pdf,image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif";
  var KINDS = {
    employment: "Employment Contract",
    increase: "Salary Increase Contract",
  };
  var SECTIONS = {
    employment: "Contracts",
    increase: "Salary Increase Contracts",
  };
  var MIME_EXT = {
    "application/pdf": [".pdf"],
    "image/jpeg": [".jpg", ".jpeg"],
    "image/png": [".png"],
    "image/webp": [".webp"],
    "image/gif": [".gif"],
    "image/heic": [".heic"],
    "image/heif": [".heif"],
  };
  var EXT_MIME = {};
  Object.keys(MIME_EXT).forEach(function (mime) {
    MIME_EXT[mime].forEach(function (ext) { EXT_MIME[ext] = mime; });
  });

  function str(value) {
    return value == null ? "" : String(value).trim();
  }

  function kindOf(value) {
    var s = str(value).toLowerCase();
    if (s === "employment" || s === "employment contract") return "employment";
    if (s === "increase" || s === "salary" || s === "salary increase" || s === "salary increase contract") return "increase";
    return "";
  }

  function kindLabel(kind) {
    return KINDS[kindOf(kind)] || "Contract";
  }

  function sectionTitle(kind) {
    return SECTIONS[kindOf(kind)] || "Contracts";
  }

  function extensionOf(name) {
    var match = /\.([A-Za-z0-9]{1,8})$/.exec(str(name));
    return match ? "." + match[1].toLowerCase() : "";
  }

  function canonicalMime(mime) {
    var s = str(mime).toLowerCase().split(";")[0].trim();
    if (s === "image/jpg" || s === "image/pjpeg") return "image/jpeg";
    return s;
  }

  function resolveMime(mime, filename) {
    var declared = canonicalMime(mime);
    var ext = extensionOf(filename);
    var fromExt = ext ? EXT_MIME[ext] || "" : "";
    if (declared && MIME_EXT[declared]) {
      if (fromExt && fromExt !== declared) return { mime: "", error: "The file type does not match its name." };
      return { mime: declared, error: "" };
    }
    if (fromExt && (!declared || declared === "application/octet-stream")) return { mime: fromExt, error: "" };
    return { mime: "", error: "Upload a PDF or a photo of the contract (JPG, PNG, WEBP, GIF, or HEIC)." };
  }

  function parseDate(value, label, required) {
    var s = str(value);
    if (!s) {
      if (required) return { ok: false, error: "Enter the date this contract takes effect." };
      return { ok: true, date: "" };
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return { ok: false, error: label + " needs a real date." };
    var t = new Date(s + "T00:00:00Z");
    if (isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== s) {
      return { ok: false, error: label + " needs a real date." };
    }
    return { ok: true, date: s };
  }

  function parseRate(value) {
    var raw = str(value);
    if (!raw) return { ok: true, rate: null };
    var n = Number(raw.replace(/[,₱\s]/g, ""));
    if (!isFinite(n) || n < 0) return { ok: false, error: "The new rate has to be a number, or left blank." };
    if (n > 10000000) return { ok: false, error: "That rate is too large." };
    return { ok: true, rate: Math.round(n * 100) / 100 };
  }

  function safeTitle(title) {
    var base = str(title).split(/[/\\]/).pop() || "contract";
    var cleaned = base
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^[-.]+|[-.]+$/g, "")
      .slice(0, 80);
    return cleaned || "contract";
  }

  function displayTitle(title) {
    var base = str(title).split(/[/\\]/).pop() || "Contract";
    return base.replace(/[\u0000-\u001f]/g, "").slice(0, 180) || "Contract";
  }

  function validateMeta(body) {
    body = body || {};
    var empId = str(body.empId);
    if (!empId || !/^[A-Za-z0-9_-]{1,80}$/.test(empId)) {
      return { ok: false, error: "Choose the employee this contract belongs to." };
    }
    var kind = kindOf(body.kind);
    if (!kind) return { ok: false, error: "Choose Employment Contract or Salary Increase Contract." };
    var effective = parseDate(body.effective, "The effective date", true);
    if (!effective.ok) return { ok: false, error: effective.error };
    var end = parseDate(body.end, "The end date", false);
    if (!end.ok) return { ok: false, error: end.error };
    if (end.date && end.date < effective.date) {
      return { ok: false, error: "The end date falls before the effective date." };
    }
    var rate = parseRate(body.rate);
    if (!rate.ok) return { ok: false, error: rate.error };
    var rateType = str(body.rateType);
    if (rateType !== "Daily" && rateType !== "Monthly") rateType = "";
    if (rate.rate == null) rateType = "";
    var title = displayTitle(body.title);
    var resolved = resolveMime(body.mime, body.title || title);
    if (!resolved.mime) return { ok: false, error: resolved.error };
    var size = Number(body.size);
    if (!isFinite(size) || size <= 0) return { ok: false, error: "Choose the PDF or photo to upload." };
    if (size > FILE_LIMIT) return { ok: false, error: "That file is over 20 MB." };
    return {
      ok: true,
      doc: {
        empId: empId,
        kind: kind,
        effective: effective.date,
        end: end.date,
        rate: rate.rate,
        rateType: rateType,
        title: title,
        mime: resolved.mime,
        size: Math.round(size),
      },
    };
  }

  function buildObjectPath(opts) {
    opts = opts || {};
    var month = str(opts.month);
    if (!/^\d{4}-\d{2}$/.test(month)) month = "0000-00";
    return "contracts/" + str(opts.empId) + "/" + month + "/" + str(opts.id) + "-" + safeTitle(opts.title);
  }

  function pathMatches(path, empId, id) {
    var value = str(path);
    empId = str(empId);
    id = str(id);
    if (!empId || !/^ec-[0-9a-f-]{36}$/i.test(id)) return false;
    if (!value || value.length > 512 || value.indexOf("..") >= 0 || value.indexOf("\\") >= 0) return false;
    var prefix = "contracts/" + empId + "/";
    if (value.indexOf(prefix) !== 0) return false;
    if (!/^\d{4}-\d{2}\//.test(value.slice(prefix.length))) return false;
    var file = value.slice(value.lastIndexOf("/") + 1);
    if (file.indexOf(id + "-") !== 0) return false;
    return /^[A-Za-z0-9._/-]+$/.test(value);
  }

  function fileHref(path, download) {
    var clean = str(path);
    if (!clean || clean.indexOf("..") >= 0) return "";
    var href = "/.netlify/functions/files?path=" + encodeURIComponent(clean);
    if (download) href += "&download=1";
    return href;
  }

  function listRows(map, opts) {
    opts = opts || {};
    var wantRemoved = !!opts.removed;
    var out = [];
    var src = map && typeof map === "object" ? map : {};
    Object.keys(src).forEach(function (key) {
      var row = src[key];
      if (!row || typeof row !== "object") return;
      if (!!row.removed !== wantRemoved) return;
      if (opts.kind && row.kind !== opts.kind) return;
      if (opts.empId && row.empId !== opts.empId) return;
      out.push(Object.assign({ id: row.id || key }, row));
    });
    out.sort(function (a, b) {
      var byDate = String(b.effective || "").localeCompare(String(a.effective || ""));
      if (byDate) return byDate;
      return String(b.uploadedAt || "").localeCompare(String(a.uploadedAt || ""));
    });
    return out;
  }

  return {
    COLLECTION: COLLECTION,
    FILE_LIMIT: FILE_LIMIT,
    ACCEPT: ACCEPT,
    KINDS: KINDS,
    SECTIONS: SECTIONS,
    kindOf: kindOf,
    kindLabel: kindLabel,
    sectionTitle: sectionTitle,
    resolveMime: resolveMime,
    validateMeta: validateMeta,
    safeTitle: safeTitle,
    buildObjectPath: buildObjectPath,
    pathMatches: pathMatches,
    fileHref: fileHref,
    listRows: listRows,
  };
});
