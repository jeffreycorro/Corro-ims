/**
 * HR Approver queue for Jeffrey's final signature.
 * Loaded by claude-shim.js. Does not replace the evaluator step
 * (Catherine A. Largo / payrollBy on Leave and Cash Advance, HR issue on
 * employment contracts). After that step, the item is Evaluated — for
 * approval. Approve stamps the existing HR e-signature store (signatory /
 * president / Jeffrey) onto the employee-signed upload when one is on file,
 * and onto the portal form only when there is no upload.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.hrApprover = api;
  if (typeof window !== "undefined" && window) window.hrApprover = api;
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", function () {
        api.attach(typeof window !== "undefined" ? window : root);
      });
    } else {
      api.attach(typeof window !== "undefined" ? window : root);
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var FOR_APPROVAL = "For approval";
  var LABEL_WAITING = "Evaluated — for approval";
  var SIGNATORY_KEYS = ["signatory", "president", "ceo", "final", "management"];
  /* Fixed password for this tab. Motorpool's office gate compares a stored
     hash and keeps the unlock on the page object (S.office). A reload clears
     it. Motorpool has no separate lock-again control. */
  var APPROVER_PASSWORD = "032589";
  var unlocked = false;

  function isApproverUnlocked() {
    return unlocked;
  }

  function resetApproverLock() {
    unlocked = false;
  }

  function tryApproverPassword(value) {
    var val = str(value).trim();
    if (!val) return { ok: false, message: "Type a password first." };
    if (val !== APPROVER_PASSWORD) return { ok: false, message: "That password does not match. Try again." };
    unlocked = true;
    return { ok: true, message: "" };
  }

  function gateHtml() {
    return (
      '<div class="hr-appr-gate" style="max-width:440px;margin:28px auto">' +
      '<div class="card"><div class="card-b">' +
      '<h2 style="font-size:18px;margin:0 0 8px">Approver</h2>' +
      '<p style="color:var(--ink2);margin:0">Final approval sits behind this password so the rest of the HR screens stay open.</p>' +
      '<div class="f" style="margin-top:14px">' +
      '<label for="hr-appr-pass">Password</label>' +
      '<input id="hr-appr-pass" type="password" autocomplete="off" enterkeyhint="go">' +
      "</div>" +
      '<div id="hr-appr-pass-err" class="hint" style="color:var(--crit);margin-top:6px;min-height:1.2em"></div>' +
      '<button type="button" class="btn pri" id="hr-appr-unlock" data-hr-appr-unlock="1" style="margin-top:14px">Unlock</button>' +
      '<p class="hint" style="margin-top:16px">This keeps final approval off the other HR screens. It is not a security boundary — anyone you share the artifact link with can open the page, so share the link itself deliberately.</p>' +
      "</div></div></div>"
    );
  }

  function focusPass(host) {
    setTimeout(function () {
      try {
        var input = host.document && host.document.getElementById && host.document.getElementById("hr-appr-pass");
        if (input && input.focus) input.focus();
      } catch (e) {}
    }, 30);
  }

  function showPassError(host, message) {
    var err = host.document && host.document.getElementById && host.document.getElementById("hr-appr-pass-err");
    if (err) err.textContent = message || "";
  }

  function applyUnlock(host) {
    var input = host.document && host.document.getElementById && host.document.getElementById("hr-appr-pass");
    var result = tryApproverPassword(input ? input.value : "");
    if (!result.ok) {
      showPassError(host, result.message);
      return;
    }
    if (typeof host.render === "function") host.render();
  }

  function str(v) {
    return v == null ? "" : String(v);
  }

  function values(map) {
    if (!map || typeof map !== "object") return [];
    if (Array.isArray(map)) return map.filter(Boolean);
    return Object.keys(map)
      .map(function (k) {
        return map[k];
      })
      .filter(Boolean);
  }

  function esc(s) {
    return str(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function isoNow(d) {
    d = d || new Date();
    var p = function (n) {
      return String(n).padStart(2, "0");
    };
    return (
      d.getFullYear() +
      "-" +
      p(d.getMonth() + 1) +
      "-" +
      p(d.getDate()) +
      "T" +
      p(d.getHours()) +
      ":" +
      p(d.getMinutes()) +
      ":" +
      p(d.getSeconds())
    );
  }

  function isoDay(d) {
    return isoNow(d).slice(0, 10);
  }

  function bindStore(host) {
    host = host || (typeof window !== "undefined" ? window : null);
    if (!host) return {};
    if (host.S && (host.S.leaves || host.S.advances || host.S.docreg || host.S.employees || host.S.settings)) {
      return host.S;
    }
    if (host.__hrS) return host.__hrS;
    try {
      if (typeof document !== "undefined" && document.createElement) {
        var s = document.createElement("script");
        s.textContent = "window.__hrS=S;";
        (document.documentElement || document.head || document.body).appendChild(s);
        if (s.parentNode) s.parentNode.removeChild(s);
      }
    } catch (e) {}
    return host.__hrS || host.S || {};
  }

  function isLegacyImport(obj) {
    if (!obj) return false;
    if (obj.fromDrive || obj.imported) return true;
    return /import/i.test(str(obj.notes));
  }

  function wasAlreadyFinal(coll, prev) {
    if (!prev) return false;
    if (prev.pdfIncludesSignature) return true;
    if (prev.approverStatus === "Approved") return true;
    if (coll === "leaves") return prev.status === "Approved" || prev.status === "Availed";
    if (coll === "advances") {
      return (
        prev.status === "Approved" ||
        prev.status === "Released" ||
        prev.status === "Partially liquidated" ||
        prev.status === "Liquidated" ||
        prev.status === "Recovered from pay"
      );
    }
    return false;
  }

  function isEmploymentContract(doc) {
    if (!doc || typeof doc !== "object") return false;
    if (doc.seriesKey === "CON") return true;
    if (doc.kind === "contract" && doc.seriesKey && doc.seriesKey !== "CON") return false;
    var name = str(doc.title || doc.name || "");
    if (/quitclaim|clearance|certificate of employment|job offer/i.test(name)) return false;
    return doc.kind === "contract" && (doc.seriesKey === "CON" || /employment contract|project-based contract/i.test(name));
  }

  /* Documents that wait for Jeffrey (7 Dec 2026, Jeffrey: "once i approve it
     adds marian and my signature", "same goes with the notices"). Issuing one
     sends it to this queue; his Approve puts the Administrative Head's and his
     own e-signature on it. Contracts (CON) already worked this way. Documents
     issued before this build keep printing as they always did. */
  /* Only forms with an Administrative Head and a CEO / President line that can
     carry a picture. Written Reminders have none and stay as they are. */
  var APPROVAL_SERIES = { CON: "Contract", COE: "COE", NTE: "Notice to Explain", DM: "Disciplinary Memo", CM: "Company Memo", NOD: "Notice of Decision", WW: "Written Warning", SIR: "Salary increase" };

  /* Jeffrey, 2 Jan 2027: "Goal is i should sign online before letting them
     print". These do not print, save or download until he has signed
     (hr-sign-first.js). Later that day: "This includes contracts also right ?",
     "Also recommendations , CA ,leaves etc". SIR is the salary increase
     recommendation. Leaves and cash advances are not register papers:
     requestLocked() below. */
  var SIGN_FIRST = { COE: 1, NTE: 1, DM: 1, CM: 1, NOD: 1, WW: 1, CON: 1, SIR: 1 };
  /* a contract filed as already signed keeps the rules it had */
  function gateAlso(series) { return signsFirst(series) && str(series) !== "CON"; }

  /* A leave or cash advance nobody has decided, or that was refused. */
  function requestLocked(rec) {
    return !!rec && !rec.pdfIncludesSignature && /^(|Filed|Requested|Draft|For signature|For approval|Disapproved|Cancelled)$/.test(str(rec.status));
  }

  function signsFirst(series) {
    return Object.prototype.hasOwnProperty.call(SIGN_FIRST, str(series));
  }

  /* The record a paper is drawn from: the memo, the case, the memorandum or,
     for a certificate on the company form, the person. A paper written in the
     composer carries its own wording in rec.body. */
  function sameDocNo(a, b) {
    var n = function (x) { return str(x).toUpperCase().replace(/[\s.\u2013]/g, "").replace(/-0*(\d)/g, "-$1"); };
    return !!str(a) && n(a) === n(b);
  }
  function sourceOf(S, rec) {
    var coll = { CM: "memos", NTE: "nte", DM: "discipline" }[rec && rec.seriesKey];
    if (!S || !rec) return null;
    if (rec.seriesKey === "COE") return (S.employees && S.employees[rec.empId]) || null;
    if (!coll || !S[coll]) return null;
    return (rec.refId && S[coll][rec.refId]) || values(S[coll]).find(function (x) { return sameDocNo(x.no, rec.no); }) || null;
  }
  var PAPER_FIELDS = {
    CM: ["subject", "body", "date", "audience", "audienceDetail"],
    NTE: ["empId", "cat", "rule", "acts", "incident", "incidentTo", "incidentDays", "issued", "due"],
    DM: ["empId", "date", "action", "offense", "details", "incidentDate", "rule", "nteNo", "ncrNo", "days", "from", "to", "effective"],
    COE: ["name", "position", "dateHired", "separatedOn", "sex"],
  };
  /* A short key of what the paper says. Kept at Approve: if the wording is
     changed after that, the signature is not put on the new wording. "" when
     the source is not loaded here. */
  function paperKey(S, rec, from) {
    if (!rec || !signsFirst(rec.seriesKey)) return "";
    var parts;
    if (str(rec.body)) parts = [str(rec.body)];
    else {
      var src = PAPER_FIELDS[rec.seriesKey] && (from || sourceOf(S, rec));
      if (!src) return "";
      parts = PAPER_FIELDS[rec.seriesKey].map(function (f) {
        var v = src[f];
        return Array.isArray(v) ? v.join(",") : str(v).replace(/\r/g, "").trim();
      });
    }
    var text = parts.join("\u0001");
    var a = 5381, b = 52711;
    for (var i = 0; i < text.length; i++) {
      a = ((a * 33) ^ text.charCodeAt(i)) >>> 0;
      b = ((b * 31) + text.charCodeAt(i)) >>> 0;
    }
    return "p" + text.length.toString(36) + "-" + a.toString(36) + "-" + b.toString(36);
  }
  function paperChanged(S, rec, from) {
    if (!rec || !rec.paperKey) return false;
    var now = paperKey(S, rec, from);
    return !!now && now !== rec.paperKey;
  }

  /* A notice signed after the day it was written is issued on the day it was
     signed, and the days to answer run from there. Returns the notice to save,
     or null. */
  function noticeDates(S, rec, on) {
    if (!rec || rec.seriesKey !== "NTE" || !/^\d{4}-\d\d-\d\d/.test(str(on))) return null;
    var n = sourceOf(S, rec);
    var day = str(on).slice(0, 10);
    if (!n || !n.issued || n.issued >= day || n.explainedOn || n.explanation) return null;
    var span = Math.round((Date.parse(n.due) - Date.parse(n.issued)) / 86400000);
    if (!(span > 0)) span = Number(S.settings && S.settings.explainDays) || 5;
    var due = new Date(Date.parse(day) + span * 86400000).toISOString().slice(0, 10);
    return Object.assign({}, n, { issued: day, due: due });
  }

  /* "2027-01-02T07:19:05+08:00" as it reads on a Philippine clock */
  function whenText(iso) {
    var m = str(iso).match(/^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?/);
    if (!m) return "";
    var mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+m[2] - 1];
    var t = m[1] && m[4] ? ", " + (+m[4] % 12 || 12) + ":" + m[5] + (+m[4] < 12 ? " AM" : " PM") : "";
    return +m[3] + " " + mon + " " + m[1] + t;
  }

  function isApprovalDoc(doc) {
    if (!doc || typeof doc !== "object") return false;
    if (isEmploymentContract(doc)) return true;
    return !!(doc.seriesKey && Object.prototype.hasOwnProperty.call(APPROVAL_SERIES, doc.seriesKey) && doc.seriesKey !== "CON");
  }

  function docKind(doc) {
    return isEmploymentContract(doc) ? "contract" : "doc";
  }

  /* Marian's specimen: Settings → HR e-signatures, slot "admin" (Administrative Head). */
  function adminSignatureSrc(S, rec) {
    if (rec && rec.adminStamp) return str(rec.adminStamp);
    var st = (S && S.settings) || {};
    var map = st.hrSigs || {};
    if (map.admin && (map.admin.data || map.admin.link)) return str(map.admin.data || map.admin.link);
    var keys = Object.keys(map);
    for (var i = 0; i < keys.length; i++) {
      var p = map[keys[i]];
      if (!p || !(p.data || p.link)) continue;
      var blob = (keys[i] + " " + str(p.name) + " " + str(p.title) + " " + str(p.slot)).toLowerCase();
      if (/marian|admin(istrative)? head|corp\.? ?sec/.test(blob)) return str(p.data || p.link);
    }
    return "";
  }

  function adminName(S) {
    var st = (S && S.settings) || {};
    return str(st.adminHead || "Marian U. Corro");
  }

  function evaluatorName(S, coll) {
    var st = (S && S.settings) || {};
    if (coll === "docreg") return str(st.hrHead || "");
    return str(st.payrollBy || "Catherine A. Largo");
  }

  function signatoryName(S) {
    var st = (S && S.settings) || {};
    return str(st.signatory || st.president || "Jeffrey James M. Corro");
  }

  function markEvaluated(obj, S, coll) {
    if (!obj.evaluatedBy) obj.evaluatedBy = evaluatorName(S, coll);
    if (!obj.evaluatedAt) obj.evaluatedAt = isoNow();
    obj.approvalLabel = LABEL_WAITING;
    return obj;
  }

  /**
   * Leave / CA: a signed copy, or an attempt to mark Approved, means the
   * evaluator step is finished. That is For approval, not Approved, until
   * Jeffrey stamps. Records created already Approved (Drive/paste import) and
   * records that were already Approved stay Approved.
   * Employment contracts (CON) enter the queue when they are first issued.
   */
  function applyEvaluatorGate(coll, obj, prev, S) {
    if (!obj || typeof obj !== "object") return obj;
    var next = Object.assign({}, obj);
    if (prev) {
      if (!next.originalSignedLink && prev.originalSignedLink) next.originalSignedLink = prev.originalSignedLink;
      if (!next.approvedPdfLink && prev.approvedPdfLink) next.approvedPdfLink = prev.approvedPdfLink;
      if (!next.officialPrint && prev.officialPrint) next.officialPrint = prev.officialPrint;
      if (!next.originalLink && prev.originalLink) next.originalLink = prev.originalLink;
    }
    if (next._fromApprover) {
      delete next._fromApprover;
      return next;
    }
    if (next.pdfIncludesSignature) return next;

    if (coll === "leaves" || coll === "advances") {
      if (!prev && isLegacyImport(next)) return next;
      if (wasAlreadyFinal(coll, prev) && next.status === prev.status) return next;

      var claim =
        next.status === "Approved" ||
        next.status === "Availed" ||
        (coll === "advances" && next.status === "Released" && prev && !wasAlreadyFinal(coll, prev));
      var early =
        coll === "leaves"
          ? next.status === "Filed" || next.status === "For signature"
          : next.status === "Requested" || next.status === "For signature";
      var signed = !!str(next.signedLink || (prev && prev.signedLink));

      if (!wasAlreadyFinal(coll, prev) && claim) {
        if (signed || str(next.signedLink)) {
          next.signedLink = next.signedLink || (prev && prev.signedLink) || "";
          next.status = FOR_APPROVAL;
          return markEvaluated(next, S, coll);
        }
        next.status = (prev && prev.status && prev.status !== "Approved" && prev.status !== "Availed")
          ? prev.status
          : coll === "leaves"
            ? "Filed"
            : "Requested";
        return next;
      }
      if (early && signed && !wasAlreadyFinal(coll, prev)) {
        next.status = FOR_APPROVAL;
        return markEvaluated(next, S, coll);
      }
      if (next.status === FOR_APPROVAL) return markEvaluated(next, S, coll);
      return next;
    }

    if (coll === "docreg" && isApprovalDoc(next)) {
      if (next.approverStatus === "Approved" || next.approverStatus === "Rejected") return next;
      if (prev && prev.pdfIncludesSignature && !next.pdfIncludesSignature) {
        next.pdfIncludesSignature = true;
        next.signatureStamp = next.signatureStamp || prev.signatureStamp;
        next.approvedAt = next.approvedAt || prev.approvedAt;
        next.approvedOn = next.approvedOn || prev.approvedOn;
        next.approvedBy = next.approvedBy || prev.approvedBy;
        next.adminStamp = next.adminStamp || prev.adminStamp;
        next.adminBy = next.adminBy || prev.adminBy;
        next.approverStatus = prev.approverStatus || "Approved";
        return next;
      }
      if (prev && prev.approverStatus === FOR_APPROVAL && next.approverStatus !== "Rejected") {
        next.approverStatus = FOR_APPROVAL;
        if (!next.evaluatedBy) next.evaluatedBy = prev.evaluatedBy;
        if (!next.evaluatedAt) next.evaluatedAt = prev.evaluatedAt;
        return markEvaluated(next, S, "docreg");
      }
      var firstIssue =
        (next.status === "Issued" || (next.status === "Acknowledged" && gateAlso(next.seriesKey))) &&
        (!prev || prev.status === "Draft" || !prev.status || prev.approverStatus === "Draft");
      /* a memo scanned from Drive was signed on paper */
      var scan = gateAlso(next.seriesKey) && ((next.tags || []).indexOf("filed") >= 0 || /read from drive/i.test(str(next.notes)));
      if (firstIssue && !scan && next.approverStatus !== "Rejected") {
        next.approverStatus = FOR_APPROVAL;
        return markEvaluated(next, S, "docreg");
      }
      if (next.approverStatus === FOR_APPROVAL) return markEvaluated(next, S, "docreg");
    }
    return next;
  }

  function signatureSrc(S, rec) {
    if (rec && rec.signatureStamp) return str(rec.signatureStamp);
    var st = (S && S.settings) || {};
    var map = st.hrSigs || {};
    var i;
    for (i = 0; i < SIGNATORY_KEYS.length; i++) {
      var pack = map[SIGNATORY_KEYS[i]];
      if (pack && (pack.data || pack.link)) return str(pack.data || pack.link);
    }
    var keys = Object.keys(map);
    for (i = 0; i < keys.length; i++) {
      var p = map[keys[i]];
      if (!p || !(p.data || p.link)) continue;
      var blob = (keys[i] + " " + str(p.name) + " " + str(p.title) + " " + str(p.slot)).toLowerCase();
      /* Marian (Administrative Head) shares the surname: her specimen is never Jeffrey's */
      if (keys[i] === "admin" || /\bmarian\b|admin(istrative)? head/.test(blob)) continue;
      if (/jeffrey|corro|signatory|president|\bceo\b|final approval/.test(blob)) return str(p.data || p.link);
    }
    if (st.signatorySig) return str(st.signatorySig);
    if (st.presidentSig) return str(st.presidentSig);
    var emps = values(S && S.employees);
    for (i = 0; i < emps.length; i++) {
      var e = emps[i];
      if (!e || !(e.sigData || e.sigLink)) continue;
      var n = str(e.name).toLowerCase();
      if (n.indexOf("jeffrey") >= 0 && n.indexOf("corro") >= 0) return str(e.sigData || e.sigLink);
      if (n.indexOf("jeffrey") >= 0 || (/\bcorro\b/.test(n) && n.indexOf("jeffrey") >= 0)) return str(e.sigData || e.sigLink);
    }
    for (i = 0; i < emps.length; i++) {
      var emp = emps[i];
      if (!emp || !(emp.sigData || emp.sigLink)) continue;
      if (str(emp.name).toLowerCase().indexOf("jeffrey") >= 0) return str(emp.sigData || emp.sigLink);
    }
    return "";
  }

  function columnOf(c) {
    if (Array.isArray(c)) return { who: "", name: str(c[0]), role: str(c[1]) };
    c = c || {};
    return { who: str(c.who), name: str(c.name), role: str(c.role) };
  }

  function leaveStampTest(col) {
    return /final approval/i.test(col.who || "");
  }

  function caStampTest(col) {
    return /^approved by$/i.test(str(col.who).trim());
  }

  function contractStampTest(col, signatory) {
    var blob = (col.who + " " + col.name + " " + col.role).toLowerCase();
    if (/\bwitness\b|\bnotary\b/.test(blob) && !/president|\bceo\b/.test(blob)) return false;
    if (/president|\bceo\b|signatory|final approval/.test(blob)) return true;
    /* Project-based company form: "{{PRESIDENT}}|For CORRO CONST. …" */
    if (/for corro|for the company|corporate president/.test(blob)) return true;
    var sig = str(signatory).toLowerCase().trim();
    if (sig && str(col.name).toLowerCase().trim() === sig) return true;
    return false;
  }

  function stampColumnIndex(cols, testFn) {
    var list = cols || [];
    var i;
    for (i = 0; i < list.length; i++) {
      if (testFn(columnOf(list[i]))) return i;
    }
    return -1;
  }

  function stampSignHtml(html, index, src, dateText) {
    if (!html || index < 0 || !src) return str(html);
    var n = -1;
    var out = str(html).replace(/<td class="ink"[^>]*>[\s\S]*?<\/td>/gi, function (m) {
      n += 1;
      if (n !== index) return m;
      var open = m.slice(0, m.indexOf(">") + 1);
      return (
        open +
        '<img src="' +
        esc(src) +
        '" alt="Signature" style="max-height:48px;max-width:168px;display:block;margin:0 auto 2px">' +
        "</td>"
      );
    });
    if (dateText) {
      var d = -1;
      out = out.replace(/Date:\s*_{3,}/g, function (m) {
        d += 1;
        if (d !== index) return m;
        return "Date: " + dateText;
      });
    }
    return out;
  }

  function forApprovalBanner() {
    return (
      '<div style="text-align:center;font-weight:800;letter-spacing:.22em;color:#9c3131;' +
      'border:2px solid #9c3131;padding:3px 6px;margin:6px 0 8px;font-size:12px">FOR APPROVAL</div>'
    );
  }

  /**
   * Where Jeffrey's e-signature sits on a scanned CCD form.
   * PDF origin is the bottom-left. Fractions are of that page.
   *
   * Leave and Cash Advance scans match the portal forms: a portrait page
   * whose approval band is four columns along the bottom.
   *   Leave: Immediate Supervisor | Evaluated by | HR Department | Final Approval
   *   Cash advance: Department Head | Evaluated by | Finance | Approved by
   * The approver is the rightmost column. The image is centered in that
   * column, about 15.5% up the page, above the printed name and clear of
   * the form-number footer. Side margins are 7%; the four columns share
   * the middle 86%. The employee signature (left, above the approval band)
   * is never drawn on.
   *
   * A contract scan, when one is attached, uses a two-party sign-off.
   * The company / president block is the right half, about 20% up the page.
   * Multi-page files are stamped on the last page only.
   */
  function stampBox(kind, pageWidth, pageHeight) {
    var w = Number(pageWidth) || 595;
    var h = Number(pageHeight) || 842;
    var contract = kind === "contract";
    var marginX = w * 0.07;
    var cols = contract ? 2 : 4;
    var colW = (w - marginX * 2) / cols;
    var col = cols - 1;
    var sigW = Math.min(colW * 0.72, w * 0.22);
    var sigH = Math.min(h * 0.055, 48);
    var x = marginX + col * colW + (colW - sigW) / 2;
    var y = h * (contract ? 0.2 : 0.155);
    return { x: x, y: y, width: sigW, height: sigH };
  }

  function fitBox(img, box) {
    var iw = img.width || box.width;
    var ih = img.height || box.height;
    var scale = Math.min(box.width / iw, box.height / ih);
    if (!isFinite(scale) || scale <= 0) scale = 1;
    var dw = iw * scale;
    var dh = ih * scale;
    return {
      x: box.x + (box.width - dw) / 2,
      y: box.y + (box.height - dh) / 2,
      width: dw,
      height: dh,
    };
  }

  function globalFn(name) {
    var g = typeof globalThis !== "undefined" ? globalThis : null;
    if (g && typeof g[name] === "function") return g[name];
    return null;
  }

  function bytesToBase64(bytes) {
    var arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if (typeof Buffer !== "undefined" && Buffer.from) return Buffer.from(arr).toString("base64");
    var bin = "";
    var step = 0x8000;
    for (var i = 0; i < arr.length; i += step) {
      bin += String.fromCharCode.apply(null, arr.subarray(i, i + step));
    }
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    var clean = String(b64 || "").replace(/\s/g, "");
    if (typeof Buffer !== "undefined" && Buffer.from) return new Uint8Array(Buffer.from(clean, "base64"));
    var bin = atob(clean);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) & 255;
    return out;
  }

  function parseDataUrl(url) {
    var s = str(url).trim();
    var comma = s.indexOf(",");
    if (s.slice(0, 5).toLowerCase() !== "data:" || comma < 0) return null;
    var meta = s.slice(5, comma);
    var body = s.slice(comma + 1);
    if (!/;base64/i.test(meta)) return null;
    var mime = (meta.split(";")[0] || "").trim();
    return { bytes: base64ToBytes(body), mime: mime };
  }

  function isPdfBytes(bytes, mime) {
    if (bytes && bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return true;
    return /pdf/i.test(mime || "");
  }

  function isPngBytes(bytes, mime) {
    if (bytes && bytes.length > 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return true;
    return /^image\/png/i.test(mime || "");
  }

  function isJpegBytes(bytes, mime) {
    if (bytes && bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return true;
    return /^image\/jpe?g/i.test(mime || "");
  }

  function looksLikeUpload(url) {
    url = str(url).trim();
    if (!url) return false;
    if (/^data:(application\/pdf|image\/(png|jpeg|jpg|webp))/i.test(url)) return true;
    if (/^blob:/i.test(url)) return true;
    if (/drive\.google\.com\/file\/d\//i.test(url)) return true;
    if (/^https?:\/\//i.test(url) && /\.(pdf|png|jpe?g)(\?|#|$)/i.test(url)) return true;
    return false;
  }

  function employeeUploadUrl(rec, kind) {
    rec = rec || {};
    if (rec.officialPrint === "stamped-upload") return "";
    var signed = str(rec.signedLink).trim();
    if (kind === "leave" || kind === "ca") return signed;
    var link = str(rec.link).trim();
    if (looksLikeUpload(signed)) return signed;
    if (looksLikeUpload(link)) return link;
    if (signed) return signed;
    return "";
  }

  function driveFileId(url) {
    var s = str(url);
    if (!/drive\.google\.com/i.test(s)) return "";
    var m = s.match(/\/file\/d\/([^/?#]+)/i) || s.match(/[?&]id=([^&#]+)/i);
    if (!m) return "";
    try {
      return decodeURIComponent(m[1]);
    } catch (e) {
      return m[1];
    }
  }

  function loadPdfLib() {
    var g = typeof globalThis !== "undefined" ? globalThis : {};
    if (g.PDFLib && g.PDFLib.PDFDocument) return Promise.resolve(g.PDFLib);
    var nodeRequire = null;
    try {
      nodeRequire = typeof require === "function" ? require : null;
    } catch (e) {
      nodeRequire = null;
    }
    if (nodeRequire) {
      try {
        var lib = nodeRequire("pdf-lib");
        if (lib && lib.PDFDocument) return Promise.resolve(lib);
      } catch (e2) {}
    }
    return new Promise(function (resolve, reject) {
      var doc = g.document;
      if (!doc || !doc.createElement) {
        reject(new Error("PDF tools are not loaded in this browser."));
        return;
      }
      function done() {
        if (g.PDFLib && g.PDFLib.PDFDocument) resolve(g.PDFLib);
        else reject(new Error("PDF tools did not start."));
      }
      var existing = doc.querySelector && doc.querySelector("script[data-pdf-lib='1']");
      if (existing) {
        if (g.PDFLib && g.PDFLib.PDFDocument) done();
        else if (existing.addEventListener) existing.addEventListener("load", done);
        else reject(new Error("PDF tools did not start."));
        return;
      }
      var s = doc.createElement("script");
      s.src = "/pdf-lib.min.js";
      s.async = true;
      if (s.setAttribute) s.setAttribute("data-pdf-lib", "1");
      s.onload = done;
      s.onerror = function () {
        reject(new Error("Could not load the PDF stamp tool."));
      };
      (doc.head || doc.documentElement).appendChild(s);
    });
  }

  async function embedRaster(pdf, bytes, mime) {
    if (isPngBytes(bytes, mime)) return pdf.embedPng(bytes);
    if (isJpegBytes(bytes, mime)) return pdf.embedJpg(bytes);
    throw new Error("That image has to be a PNG or JPEG.");
  }

  async function drawApproverStamp(file, opts) {
    var lib = await loadPdfLib();
    var bytes = file && file.bytes;
    var mime = (file && file.mime) || "";
    var sig = parseDataUrl(opts.signature);
    if (!sig || !sig.bytes || !sig.bytes.length) {
      throw new Error("Jeffrey's e-signature image could not be read. Check Settings → HR e-signatures.");
    }
    var pdf;
    if (isPdfBytes(bytes, mime)) {
      pdf = await lib.PDFDocument.load(bytes, { ignoreEncryption: true });
    } else if (isPngBytes(bytes, mime) || isJpegBytes(bytes, mime)) {
      pdf = await lib.PDFDocument.create();
      var scan = await embedRaster(pdf, bytes, mime);
      var page0 = pdf.addPage([scan.width, scan.height]);
      page0.drawImage(scan, { x: 0, y: 0, width: scan.width, height: scan.height });
    } else {
      throw new Error("The uploaded file is not a PDF or JPEG/PNG image, so it cannot be stamped.");
    }
    var pages = pdf.getPages();
    if (!pages.length) throw new Error("The uploaded PDF has no pages.");
    var page = pages[pages.length - 1];
    var size = page.getSize();
    /* A form the portal drew itself (hr-asks.js) says where its last signature
       line is. It counts only for that same file, not for a scan put in later. */
    var own = opts.rec && opts.rec.signBox && opts.rec.signBox.link && opts.rec.signBox.link === opts.url ? opts.rec.signBox : null;
    var box = own
      ? { x: own.ink.x * size.width + 6, y: own.ink.y * size.height + 2, width: own.ink.w * size.width - 12, height: own.ink.h * size.height - 4 }
      : stampBox(opts.kind, size.width, size.height);
    var sigImg;
    try {
      sigImg = await embedRaster(pdf, sig.bytes, sig.mime);
    } catch (e) {
      throw new Error("Jeffrey's e-signature has to be a PNG or JPEG. Check Settings → HR e-signatures.");
    }
    var placed = fitBox(sigImg, box);
    page.drawImage(sigImg, placed);
    if (opts.dateText && lib.StandardFonts) {
      try {
        var font = await pdf.embedFont(lib.StandardFonts.Helvetica);
        var dateY = placed.y - 11;
        if (dateY < 8) dateY = placed.y + placed.height + 2;
        page.drawText(String(opts.dateText), own
          ? { x: own.date.x * size.width + 26, y: own.date.y * size.height + 4, size: 7, font: font }
          : { x: placed.x, y: dateY, size: 8, font: font });
      } catch (e2) {}
    }
    return pdf.save();
  }

  async function downloadDriveFile(host, fileId) {
    var getMcpFn = host && typeof host.getMcp === "function" ? host.getMcp : globalFn("getMcp");
    var mcp = null;
    if (getMcpFn) {
      try {
        mcp = await getMcpFn();
      } catch (e) {
        mcp = null;
      }
    }
    if (!mcp || typeof mcp.callTool !== "function") {
      throw new Error("The signed file is on Google Drive. The portal could not read it, so approval was not saved.");
    }
    var g = typeof globalThis !== "undefined" ? globalThis : null;
    var server = (g && typeof g.DRIVE_SERVER === "string" && g.DRIVE_SERVER) || "Google Drive";
    var out;
    try {
      out = await mcp.callTool(server, "download_file", { fileId: fileId });
    } catch (e2) {
      throw new Error((e2 && e2.message) || "Could not download the signed file from Drive.");
    }
    var payload = (out && out.payload) || out || {};
    var b64 = payload.base64Content || payload.base64 || "";
    if (!b64) throw new Error("Drive did not return the signed file.");
    return { bytes: base64ToBytes(b64), mime: payload.mimeType || "" };
  }

  async function fetchUploadBytes(host, url) {
    if (host && typeof host.fetchUploadBytes === "function") return host.fetchUploadBytes(url);
    var data = parseDataUrl(url);
    if (data) {
      if (!data.bytes || !data.bytes.length) throw new Error("The uploaded file is empty.");
      return data;
    }
    var id = driveFileId(url);
    if (id) return downloadDriveFile(host, id);
    if (typeof fetch !== "function") throw new Error("Could not download the signed file.");
    var res;
    try {
      res = await fetch(url);
    } catch (e) {
      throw new Error("Could not download the signed file.");
    }
    if (!res || !res.ok) {
      throw new Error("Could not download the signed file" + (res && res.status ? " (" + res.status + ")." : "."));
    }
    var buf = await res.arrayBuffer();
    var mime = "";
    try {
      mime = (res.headers && res.headers.get && res.headers.get("content-type")) || "";
    } catch (e2) {
      mime = "";
    }
    return { bytes: new Uint8Array(buf), mime: String(mime).split(";")[0].trim() };
  }

  async function uploadStamped(host, rec, title, b64) {
    var getMcpFn = host && typeof host.getMcp === "function" ? host.getMcp : globalFn("getMcp");
    if (!getMcpFn) return null;
    var mcp = null;
    try {
      mcp = await getMcpFn();
    } catch (e) {
      return null;
    }
    if (!mcp || typeof mcp.callTool !== "function") return null;
    var S = bindStore(host);
    var emp = S.employees && rec && rec.empId ? S.employees[rec.empId] : null;
    var resolve = host && typeof host.resolveFolder === "function" ? host.resolveFolder : globalFn("resolveFolder");
    var parentId = "";
    if (emp && resolve) {
      try {
        parentId = (await resolve(emp)) || "";
      } catch (e2) {
        parentId = "";
      }
    }
    if (!parentId && S.settings) parentId = S.settings.hr201Inbox || "";
    var g = typeof globalThis !== "undefined" ? globalThis : null;
    var server = (g && typeof g.DRIVE_SERVER === "string" && g.DRIVE_SERVER) || "Google Drive";
    var args = {
      title: title,
      base64Content: b64,
      contentMimeType: "application/pdf",
      disableConversionToGoogleType: true,
    };
    if (parentId) args.parentId = parentId;
    var result = await mcp.callTool(server, "create_file", args);
    var payload = (result && result.payload) || {};
    if (!payload.viewUrl) return null;
    return { url: payload.viewUrl, title: payload.title || title, id: payload.id || "" };
  }

  async function persistStamped(host, rec, title, bytes) {
    var b64 = bytesToBase64(bytes);
    try {
      var uploaded = await uploadStamped(host, rec, title, b64);
      if (uploaded && uploaded.url) return uploaded;
    } catch (e) {
      var reason = e && e.message ? String(e.message) : "The stamped form could not be stored.";
      var err = new Error(reason);
      err.code = (e && e.code) || "upload_failed";
      throw err;
    }
    /* No upload connector in this view. A small stamp can still sit on the
       record. A large one is not inlined. Copies already stored as data:
       URLs keep opening. */
    if (bytes && bytes.length > 1500000) {
      throw new Error("The stamped form could not be stored.");
    }
    return { url: "data:application/pdf;base64," + b64, title: title, inline: true };
  }

  async function stampBytes(host, opts) {
    opts = opts || {};
    var fetched = await fetchUploadBytes(host, opts.url);
    return drawApproverStamp(fetched, opts);
  }

  async function stampEmployeeUpload(host, opts) {
    opts = opts || {};
    var bytes = await stampBytes(host, opts);
    var title = opts.title;
    if (!title) {
      var caApi =
        (typeof globalThis !== "undefined" && globalThis.hrCaNumbers) ||
        (host && host.hrCaNumbers) ||
        null;
      if (caApi && opts.rec && typeof caApi.parseCaf === "function" && caApi.parseCaf(opts.rec.no)) {
        title = caApi.approvedFileName(opts.rec);
      } else {
        title = ((opts.rec && opts.rec.no) || "FORM") + " APPROVED.pdf";
      }
    }
    return persistStamped(host, opts.rec, title, bytes);
  }

  function applyOfficialFile(rec, stamped, sourceUrl, kind) {
    var next = Object.assign({}, rec || {});
    var src = str(sourceUrl || next.signedLink || next.link || "");
    var url = str(stamped && stamped.url);
    if (!url) return next;
    if (!next.originalSignedLink && src && src !== url) next.originalSignedLink = src;
    if (kind === "contract") {
      var link = str(next.link);
      if (link && link !== url && !next.originalLink && (link === src || !str(rec && rec.signedLink))) {
        next.originalLink = link;
      }
      if (link && (link === src || next.originalLink)) next.link = url;
    }
    next.signedLink = url;
    next.approvedPdfLink = url;
    if (stamped.title) next.signedTitle = stamped.title;
    next.officialPrint = "stamped-upload";
    return next;
  }

  function officialUrl(rec) {
    if (!rec || rec.officialPrint !== "stamped-upload" || !rec.pdfIncludesSignature) return "";
    return str(rec.approvedPdfLink || rec.signedLink || "");
  }

  function openOfficial(host, rec) {
    var url = officialUrl(rec);
    if (!url) return false;
    var doc = host && host.document;
    var title = (rec && (rec.signedTitle || rec.no)) || "approved.pdf";
    try {
      if (doc && doc.createElement) {
        var a = doc.createElement("a");
        if (!a) return false;
        a.href = url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        if (url.indexOf("data:") === 0) a.download = /\.pdf$/i.test(title) ? title : title + ".pdf";
        if (doc.body && doc.body.appendChild) doc.body.appendChild(a);
        if (typeof a.click === "function") {
          a.click();
          if (a.parentNode && a.parentNode.removeChild) a.parentNode.removeChild(a);
          return true;
        }
      }
    } catch (e) {}
    if (host && typeof host.open === "function" && url.indexOf("data:") !== 0) {
      host.open(url, "_blank", "noopener");
      return true;
    }
    return false;
  }

  function approveRecord(rec, opts) {
    opts = opts || {};
    var sig = str(opts.signature);
    if (!sig) {
      return {
        ok: false,
        error: "Attach Jeffrey's e-signature in Settings → HR e-signatures (filename jeffrey, corro, ceo, or signatory) before approving.",
      };
    }
    var next = Object.assign({}, rec || {});
    var kind = opts.kind || "";
    var isDoc = kind === "contract" || kind === "doc" || isApprovalDoc(next);
    if (isDoc && !str(opts.adminSignature)) {
      return {
        ok: false,
        error: "Attach Marian's e-signature in Settings → HR e-signatures (Administrative Head, filename marian or admin-head) before approving.",
      };
    }
    if (isDoc) {
      next.approverStatus = "Approved";
      next.approvalLabel = "Approved";
      next.adminStamp = str(opts.adminSignature);
      next.adminBy = str(opts.adminBy || "");
    } else {
      next.status = "Approved";
      next.approvalLabel = "Approved";
    }
    next.pdfIncludesSignature = true;
    next.approvedAt = opts.at || isoNow();
    next.approvedOn = opts.on || str(next.approvedAt).slice(0, 10);
    next.approvedBy = opts.by || "Jeffrey James M. Corro";
    next.signatureStamp = sig;
    /* Leave and cash advance keep the decision figures that were on screen.
       Contracts do not use that panel. The copy is the snapshot; later
       attendance does not rewrite an approved form. */
    if ((kind === "leave" || kind === "ca") && opts.decisionInfo && typeof opts.decisionInfo === "object") {
      next.decisionInfo = opts.decisionInfo;
    }
    return { ok: true, record: next };
  }

  function rejectRecord(rec, opts) {
    opts = opts || {};
    var next = Object.assign({}, rec || {});
    var kind = opts.kind || "";
    if (kind === "contract" || kind === "doc" || isApprovalDoc(next)) {
      next.approverStatus = "Rejected";
      next.approvalLabel = "Rejected";
    } else {
      next.status = "Disapproved";
      next.approvalLabel = "Rejected";
    }
    next.approverNote = str(opts.note);
    next.rejectedAt = opts.at || isoNow();
    next.rejectedBy = opts.by || "";
    next.pdfIncludesSignature = false;
    return { ok: true, record: next };
  }

  function waitingLeave(rec) {
    return !!(rec && rec.status === FOR_APPROVAL && !rec.pdfIncludesSignature);
  }

  function waitingAdvance(rec) {
    return waitingLeave(rec);
  }

  function waitingContract(rec) {
    return !!(
      rec &&
      isApprovalDoc(rec) &&
      rec.approverStatus === FOR_APPROVAL &&
      !rec.pdfIncludesSignature &&
      rec.status !== "Void" &&
      rec.status !== "Superseded"
    );
  }

  function personName(S, empId, fallback) {
    var e = S && S.employees && empId ? S.employees[empId] : null;
    return (e && e.name) || fallback || "";
  }

  function queueItems(S) {
    S = S || {};
    var rows = [];
    values(S.leaves).forEach(function (l) {
      if (!waitingLeave(l)) return;
      var emp = personName(S, l.empId, "");
      rows.push({
        kind: "leave",
        id: l.id,
        no: l.no || "",
        employee: emp,
        detail: [l.type || "", l.from || "", l.to && l.to !== l.from ? l.to : "", l.days ? l.days + " day(s)" : ""]
          .filter(Boolean)
          .join(" · "),
        evaluator: l.evaluatedBy || evaluatorName(S, "leaves"),
        pdf: l.approvedPdfLink || l.signedLink || "",
        requested: l.evaluatedAt || "",
        when: l.evaluatedAt || l.filedOn || l.from || "",
      });
    });
    values(S.advances).forEach(function (a) {
      if (!waitingAdvance(a)) return;
      rows.push({
        kind: "ca",
        id: a.id,
        no: a.no || "",
        employee: personName(S, a.empId || a.filedEmpId, a.receivedBy || a.employeeName || ""),
        detail: [a.purpose || "Cash advance", a.amount != null && a.amount !== "" ? String(a.amount) : "", a.date || ""]
          .filter(Boolean)
          .join(" · "),
        evaluator: a.evaluatedBy || evaluatorName(S, "advances"),
        pdf: a.approvedPdfLink || a.signedLink || "",
        requested: a.evaluatedAt || "",
        when: a.evaluatedAt || a.date || "",
      });
    });
    values(S.rfds).forEach(function (r) {
      if (!r || r.status !== FOR_APPROVAL || r.pdfIncludesSignature) return;
      var sum = [r.payKind === "semi" ? "Semi-monthly" : r.payKind === "13th" ? "13th month pay" : "Weekly", r.from || "", r.to || ""].filter(Boolean).join(" · ");
      rows.push({
        kind: "rfd",
        id: r.id,
        no: r.no || "",
        employee: r.payKind === "13th" ? "13th month pay" : "Payroll",
        detail: [sum, r.net != null && r.net !== "" ? String(r.net) : ""].filter(Boolean).join(" · "),
        evaluator: r.submittedBy || "HR",
        pdf: r.approvedPdfLink || "",
        when: r.updatedAt || r.createdAt || r.from || "",
      });
    });
    values(S.docreg).forEach(function (d) {
      if (!waitingContract(d)) return;
      rows.push({
        kind: docKind(d),
        id: d.id,
        no: d.no || "",
        series: d.seriesKey || "",
        employee: personName(S, d.empId, ""),
        detail: d.title || (APPROVAL_SERIES[d.seriesKey] || "Employment contract"),
        evaluator: d.evaluatedBy || evaluatorName(S, "docreg"),
        pdf: d.approvedPdfLink || d.signedLink || d.link || "",
        when: d.requestedAt || d.evaluatedAt || d.date || "",
        requested: d.requestedAt || d.evaluatedAt || "",
        requestedBy: d.requestedBy || "",
      });
    });
    rows.sort(function (a, b) {
      return str(a.when).localeCompare(str(b.when));
    });
    return rows;
  }

  function kindLabel(k) {
    if (k === "leave") return "Leave";
    if (k === "ca") return "Cash advance";
    if (k === "contract") return "Contract";
    if (k === "rfd") return "Disbursement";
    if (k === "doc") return "COE / notice";
    return k || "";
  }

  function decisionEmbed(S, row) {
    var api =
      (typeof globalThis !== "undefined" && globalThis.hrDecision) ||
      (typeof window !== "undefined" && window.hrDecision) ||
      null;
    if (!api || typeof api.forForm !== "function" || typeof api.renderScreen !== "function") return "";
    var coll = row.kind === "leave" ? S.leaves : S.advances;
    var rec = coll && coll[row.id];
    if (!rec) return "";
    try {
      return api.renderScreen(api.forForm(S, { kind: row.kind, record: rec, now: new Date() }));
    } catch (e) {
      return "";
    }
  }

  function pendingPdfHtml(S) {
    var rows = [];
    Object.keys((S && S.payruns) || {}).forEach(function (id) {
      var rec = S.payruns[id];
      if (!rec || (rec.pdf !== "pending" && rec.pdf !== "error")) return;
      rows.push({ kind: "Payrun", id: id, pdf: rec.pdf, error: rec.pdfError || "" });
    });
    Object.keys((S && S.rfds) || {}).forEach(function (id) {
      var rec = S.rfds[id];
      if (!rec || (rec.pdf !== "pending" && rec.pdf !== "error")) return;
      rows.push({ kind: "Disbursement", id: rec.no || id, pdf: rec.pdf, error: rec.pdfError || "" });
    });
    if (!rows.length) return "";
    var h = '<div class="note" data-pdf-pending="1"><b>PDF still drawing.</b> The approval is already saved. ';
    h += "The file is drawn in the background. To draw it again, the bot calls kind <b>render</b> with the same id.";
    rows.forEach(function (row) {
      h += "<div>" + esc(row.kind) + " " + esc(row.id) + " — " + esc(row.pdf);
      if (row.error) h += " (" + esc(row.error) + ")";
      h += "</div>";
    });
    return h + "</div>";
  }

  function approverHtml(host, S) {
    var rows = queueItems(S);
    var filter = (S.ui && S.ui.apprFilter) || "all";
    var shown = rows.filter(function (r) {
      return filter === "all" || r.kind === filter;
    });
    var sig = signatureSrc(S);
    var counts = { leave: 0, ca: 0, contract: 0, rfd: 0, doc: 0 };
    rows.forEach(function (r) {
      counts[r.kind] = (counts[r.kind] || 0) + 1;
    });
    if (typeof host.setCrumb === "function") {
      host.setCrumb("Approver", rows.length + " evaluated, waiting for final approval");
    }
    var h = "";
    h += '<div class="row" style="margin-bottom:14px"><div class="seg">';
    [
      ["all", "All"],
      ["leave", "Leave"],
      ["contract", "Contracts"],
      ["doc", "COE & notices"],
      ["ca", "Cash advances"],
      ["rfd", "Disbursement"],
    ].forEach(function (pair) {
      h +=
        '<button type="button" class="' +
        (filter === pair[0] ? "on" : "") +
        '" data-hr-appr-filter="' +
        pair[0] +
        '">' +
        esc(pair[1]) +
        "</button>";
    });
    h += "</div></div>";
    h += '<div class="strip">';
    h += tile(host, rows.length, "For approval", "Evaluated, not yet signed by the approver", rows.length ? "warn" : "ok");
    h += tile(host, counts.leave, "Leave", "after the evaluator", counts.leave ? "warn" : "ok");
    h += tile(host, counts.contract, "Contracts", "issued, waiting for the president", counts.contract ? "warn" : "ok");
    h += tile(host, counts.doc, "COE & notices", "COE, notices and memos, waiting for you", counts.doc ? "warn" : "ok");
    h += tile(host, counts.ca, "Cash advances", "after the evaluator", counts.ca ? "warn" : "ok");
    h += tile(host, counts.rfd, "Disbursement", "one request per payrun", counts.rfd ? "warn" : "ok");
    h += "</div>";
    h += pendingPdfHtml(S);
    h +=
      '<div class="note">The evaluator signs first (Leave and Cash Advance: ' +
      esc(evaluatorName(S, "leaves")) +
      "). That is <b>Evaluated — for approval</b>, not Approved. " +
      "<b>Approve</b> stamps " +
      esc(signatoryName(S)) +
      "'s e-signature on the uploaded signed form when one is on file, so the employee ink and that signature share one sheet. " +
      "With no upload, it stamps the portal form instead. Either way the item moves to <b>Approved</b>. " +
      "Reject sends it back as Disapproved so it does not sit here.</div>";
    if (!sig) {
      h +=
        '<div class="note" style="border-left-color:var(--crit)"><b>No approver e-signature is on file.</b> ' +
        "Settings → HR e-signatures, and name the file jeffrey, corro, ceo, or signatory. " +
        "That is the same signature store Daily Manpower already uses. Approve stays disabled until it is attached.</div>";
    }
    h += '<div class="sect-h"><h2>Waiting for final approval</h2><span class="rule"></span></div><div class="card">';
    if (!shown.length) {
      h +=
        '<div class="empty">Nothing is waiting. Leave and cash advances appear here after the signed evaluator copy is on file. ' +
        "Employment contracts appear here when they are issued. Approved items stay on their own lists.</div>";
    } else {
      h +=
        '<div class="tw"><table><thead><tr><th>Type</th><th>Number</th><th>Employee</th><th>Detail</th><th>Evaluator</th><th>Form</th><th></th></tr></thead><tbody>';
      shown.forEach(function (r) {
        h +=
          "<tr><td>" +
          esc(kindLabel(r.kind)) +
          '</td><td class="mono"><b>' +
          esc(r.no || "—") +
          "</b></td><td class=\"nm\">" +
          esc(r.employee || "—") +
          "</td><td>" +
          esc(r.detail || "—") +
          (r.requested ? '<div class="lbl" style="text-transform:none;letter-spacing:0">Requested ' + esc(whenText(r.requested)) + (r.requestedBy ? " by " + esc(r.requestedBy) : "") + "</div>" : "") +
          "</td><td>" +
          esc(r.evaluator || "—") +
          '</td><td>' +
          (r.pdf
            ? '<a class="btn sm" href="' +
              esc(r.pdf) +
              '" target="_blank" rel="noopener noreferrer">Open PDF</a> '
            : "") +
          '<button type="button" class="btn sm" data-hr-appr-preview="' +
          esc(r.kind) +
          '" data-hr-appr-id="' +
          esc(r.id) +
          '">Preview</button></td><td style="white-space:nowrap">' +
          '<button type="button" class="btn sm pri" data-hr-appr-approve="' +
          esc(r.kind) +
          '" data-hr-appr-id="' +
          esc(r.id) +
          '"' +
          (sig ? "" : " disabled") +
          ">Approve</button> " +
          '<button type="button" class="btn sm danger" data-hr-appr-reject="' +
          esc(r.kind) +
          '" data-hr-appr-id="' +
          esc(r.id) +
          '">Reject</button></td></tr>';
        if (r.kind === "leave" || r.kind === "ca") {
          h += '<tr class="di-appr-row"><td colspan="7">' + decisionEmbed(S, r) + "</td></tr>";
        }
      });
      h += "</tbody></table></div>";
    }
    h += "</div>";
    return h;
  }

  function tile(host, v, k, sub, sev) {
    if (typeof host.tile === "function") return host.tile(v, k, sub, sev);
    return (
      '<div class="tile ' +
      esc(sev || "") +
      '"><div class="v">' +
      esc(v) +
      '</div><div class="k">' +
      esc(k) +
      "</div>" +
      (sub ? '<div class="sub">' + esc(sub) + "</div>" : "") +
      "</div>"
    );
  }

  function contractStrip(host, S) {
    var docs = values(S && S.docreg).filter(isEmploymentContract).filter(function (d) {
      return d.approverStatus === FOR_APPROVAL || d.approverStatus === "Approved" || d.approverStatus === "Rejected";
    });
    if (!docs.length) return "";
    docs.sort(function (a, b) {
      return str(b.date || b.approvedAt).localeCompare(str(a.date || a.approvedAt));
    });
    var h =
      '<div class="card" style="margin-bottom:14px"><div class="card-h"><h3>Final approval</h3>' +
      '<span class="lbl">evaluator issue, then the approver</span></div><div class="tw"><table><thead><tr>' +
      "<th>Number</th><th>Employee</th><th>Title</th><th>Approval</th></tr></thead><tbody>";
    docs.slice(0, 40).forEach(function (d) {
      var label =
        d.approverStatus === "Approved" ? "Approved" : d.approverStatus === "Rejected" ? "Rejected" : LABEL_WAITING;
      var sev = d.approverStatus === "Approved" ? "ok" : d.approverStatus === "Rejected" ? "mut" : "warn";
      var pill =
        typeof host.sevPill === "function"
          ? host.sevPill(sev, label)
          : '<span class="pill ' + sev + '">' + esc(label) + "</span>";
      h +=
        '<tr><td class="mono"><b>' +
        esc(d.no || "—") +
        '</b></td><td class="nm">' +
        esc(personName(S, d.empId, "")) +
        "</td><td>" +
        esc(d.title || "Employment contract") +
        "</td><td>" +
        pill +
        "</td></tr>";
    });
    h += "</tbody></table></div></div>";
    return h;
  }

  function lookup(S, kind, id) {
    var coll = kind === "leave" ? "leaves" : kind === "ca" ? "advances" : kind === "rfd" ? "rfds" : "docreg";
    return { coll: coll, rec: S && S[coll] ? S[coll][id] : null };
  }

  /* What the company-signature helpers in index.html read while a document is
     drawn: null = not an approval document (unchanged behaviour);
     {approved:false} = Marian's and Jeffrey's lines stay blank;
     {approved:true, signatory, admin, on} = both are drawn. */
  function docSigsFor(S, rec, opts) {
    opts = opts || {};
    if (opts.series && !rec) {
      return Object.prototype.hasOwnProperty.call(APPROVAL_SERIES, opts.series) ? { approved: false, draft: true } : null;
    }
    if (!rec || !isApprovalDoc(rec)) return null;
    if (rec.status === "Void") return { approved: false };
    if (rec.approverStatus === "Approved" && rec.pdfIncludesSignature) {
      if (paperChanged(S, rec, opts.source)) return { approved: false, changed: true };
      return {
        approved: true,
        signatory: str(rec.signatureStamp) || signatureSrc(S, rec),
        admin: str(rec.adminStamp) || adminSignatureSrc(S),
        on: str(rec.approvedOn || ""),
      };
    }
    if (rec.approverStatus) return { approved: false, waiting: rec.approverStatus === FOR_APPROVAL };
    /* numbered but never sent to Jeffrey */
    if (signsFirst(rec.seriesKey) && (!rec.status || rec.status === "Draft")) return { approved: false, draft: true };
    /* issued before this build: printed with whatever the form drew then */
    return null;
  }

  /* host.__hrDocRec is the register entry being drawn (hr-doc-sign.js puts
     the employee's signature on their line from it); __hrLastDocRec stays
     after the draw so a wrapper can tell which document just opened. */
  function withDocSigs(host, rec, opts, fn) {
    var prev = host.__hrDocSigs;
    var prevW = host.__hrForApproval;
    var prevR = host.__hrDocRec;
    var prevK = host.__hrDocSeries;
    try {
      var sigs = docSigsFor(bindStore(host), rec, opts);
      host.__hrDocSigs = sigs;
      host.__hrDocSeries = (rec && rec.seriesKey) || (opts && opts.series) || "";
      host.__hrDocRec = rec || null;
      if (rec) host.__hrLastDocRec = rec;
      if (sigs && sigs.waiting) host.__hrForApproval = true;
      return fn();
    } finally {
      host.__hrDocSigs = prev;
      host.__hrDocSeries = prevK;
      host.__hrForApproval = prevW;
      host.__hrDocRec = prevR;
    }
  }

  function withStamp(host, kind, rec, fn) {
    var prevS = host.__hrStamp;
    var prevW = host.__hrForApproval;
    var prevR = host.__hrDocRec;
    var prevK = host.__hrStampKind;
    var S = bindStore(host);
    try {
      host.__hrStampKind = kind;
      host.__hrDocRec = rec || null;
      if (rec && kind === "contract") host.__hrLastDocRec = rec;
      if (rec && rec.pdfIncludesSignature) {
        var test = /^leave/.test(kind) ? leaveStampTest : /^ca/.test(kind) ? caStampTest : contractStampTest;
        var who = signatoryName(S);
        host.__hrStamp = {
          src: rec.signatureStamp || signatureSrc(S, rec),
          on: rec.approvedOn || "",
          test:
            kind === "contract"
              ? function (col) {
                  return contractStampTest(col, who);
                }
              : test,
        };
        host.__hrForApproval = false;
      } else if (
        rec &&
        (rec.status === FOR_APPROVAL || rec.approverStatus === FOR_APPROVAL) &&
        !rec.pdfIncludesSignature
      ) {
        host.__hrStamp = null;
        host.__hrForApproval = true;
      } else {
        host.__hrStamp = null;
        host.__hrForApproval = false;
      }
      return fn();
    } finally {
      host.__hrStamp = prevS;
      host.__hrStampKind = prevK;
      host.__hrForApproval = prevW;
      host.__hrDocRec = prevR;
    }
  }

  function previewItem(host, kind, id) {
    var S = bindStore(host);
    var found = lookup(S, kind, id);
    if (!found.rec) return;
    if (officialUrl(found.rec)) {
      if (!openOfficial(host, found.rec)) {
        toast(host, "The approved file is on the record. Use Open the approved form.", "err");
      }
      return;
    }
    if (kind === "leave" && typeof host.printLeave === "function") {
      withStamp(host, "leave", found.rec, function () {
        host.printLeave(found.rec);
      });
      return;
    }
    if (kind === "ca" && typeof host.printCA === "function") {
      withStamp(host, "ca", found.rec, function () {
        host.printCA(found.rec);
      });
      return;
    }
    if (kind === "rfd" && typeof host.printRfd === "function") {
      withStamp(host, "rfd", found.rec, function () {
        host.printRfd(found.rec);
      });
      return;
    }
    if (kind === "doc" && host.hrDocApproval && typeof host.hrDocApproval.open === "function") {
      host.hrDocApproval.open(found.rec);
      return;
    }
    if (typeof host.reopenDoc === "function") host.reopenDoc(id);
  }

  function toast(host, msg, kind) {
    if (typeof host.toast === "function") host.toast(msg, kind);
  }

  async function commit(host, coll, id, rec) {
    rec._fromApprover = true;
    if (typeof host.put === "function") await host.put(coll, id, rec);
    else {
      var S = bindStore(host);
      if (S[coll]) S[coll][id] = rec;
    }
  }

  async function approveItem(host, kind, id) {
    var S = bindStore(host);
    var found = lookup(S, kind, id);
    if (!found.rec) return;
    var sig = signatureSrc(S);
    var decisionInfo = null;
    var decisionApi = (typeof globalThis !== "undefined" && globalThis.hrDecision) || (host && host.hrDecision) || null;
    if ((kind === "leave" || kind === "ca") && decisionApi && typeof decisionApi.compute === "function") {
      try {
        decisionInfo = decisionApi.compute(S, {
          kind: kind,
          record: found.rec,
          empId: found.rec.empId || found.rec.filedEmpId || "",
          currentId: found.rec.id || id,
          now: new Date(),
        });
      } catch (e) {
        decisionInfo = null;
      }
    }
    var result = approveRecord(found.rec, {
      kind: kind,
      signature: sig,
      adminSignature: adminSignatureSrc(S),
      adminBy: adminName(S),
      by: signatoryName(S),
      at: isoNow(),
      on: typeof host.TODAY === "string" ? host.TODAY : isoDay(),
      decisionInfo: decisionInfo,
    });
    if (!result.ok) {
      toast(host, result.error, "err");
      return;
    }
    /* a COE / notice is approved on the portal form itself, never on a scan */
    var src = kind === "rfd" || kind === "doc" ? "" : employeeUploadUrl(found.rec, kind);
    if (src) {
      toast(host, "Stamping the signed upload…", "");
      try {
        var stamped = await stampEmployeeUpload(host, {
          url: src,
          kind: kind,
          signature: sig,
          dateText: result.record.approvedOn || "",
          title: (found.rec.no || kindLabel(kind) || "FORM") + " APPROVED.pdf",
          rec: found.rec,
        });
        if (!stamped || !stamped.url) throw new Error("The stamped file was not saved.");
        result.record = applyOfficialFile(result.record, stamped, src, kind);
      } catch (err) {
        toast(
          host,
          (err && err.message) || "Could not stamp the uploaded form. It is still waiting for approval.",
          "err"
        );
        return;
      }
    }
    if (kind === "rfd") {
      var disb =
        (typeof globalThis !== "undefined" && globalThis.hrDisburse) ||
        (host && host.hrDisburse) ||
        null;
      if (!disb || typeof disb.pdfBytes !== "function") {
        toast(host, "The disbursement form is not loaded.", "err");
        return;
      }
      try {
        var lib = await loadPdfLib();
        var bytes = await disb.pdfBytes(result.record, sig, lib);
        var stored = await persistStamped(
          host,
          result.record,
          (result.record.no || "RFD") + " APPROVED.pdf",
          bytes
        );
        if (!stored || !stored.url) throw new Error("The disbursement form was not stored.");
        result.record = applyOfficialFile(result.record, stored, "", "rfd");
      } catch (err) {
        toast(
          host,
          (err && err.message) || "Could not store the disbursement form. It is still waiting for approval.",
          "err"
        );
        return;
      }
    }
    if (kind === "doc" || kind === "contract") {
      var dated = noticeDates(S, found.rec, result.record.approvedOn);
      if (dated) {
        result.record.date = dated.issued;
        if (typeof host.put === "function") await host.put("nte", dated.id, dated);
        else S.nte[dated.id] = dated;
      }
      result.record.paperKey = paperKey(S, result.record);
    }
    await commit(host, found.coll, id, result.record);
    /* a salary increase: the new rates go on the 201 files with this approval */
    if (result.record.raise && host.hrRaise && typeof host.hrRaise.finish === "function") {
      try {
        await host.hrRaise.finish(id);
      } catch (err) {
        toast(host, (err && err.message) || "The new rates are not saved yet. Open Salary Increases to finish.", "err");
      }
    }
    if (src) {
      toast(
        host,
        "Approved. " + signatoryName(S) + "'s e-signature is on the uploaded form. Open PDF to print that copy.",
        "ok"
      );
    } else {
      toast(host, "Approved. " + signatoryName(S) + "'s signature is on the form — Save as PDF to download it.", "ok");
    }
    if (typeof host.render === "function") host.render();
    previewItem(host, kind, id);
  }

  function rejectItem(host, kind, id) {
    var S = bindStore(host);
    var found = lookup(S, kind, id);
    if (!found.rec || typeof host.openModal !== "function") {
      return doReject(host, kind, id, "");
    }
    host.openModal({
      title: "Reject " + (found.rec.no || kindLabel(kind)),
      body:
        '<div class="stack"><div class="note">This leaves the Approver queue. Leave and cash advances are marked Disapproved. ' +
        "The evaluator's signature stays; this is not a final approval.</div>" +
        '<div class="f"><label>Note (optional)</label><textarea id="hr-appr-note" style="min-height:70px"></textarea></div></div>',
      foot: '<button class="btn" id="hr-appr-cancel">Cancel</button><button class="btn danger" id="hr-appr-go">Reject</button>',
    });
    var cancel = host.document && host.document.getElementById("hr-appr-cancel");
    var go = host.document && host.document.getElementById("hr-appr-go");
    if (cancel) {
      cancel.onclick = function () {
        if (typeof host.closeModal === "function") host.closeModal();
      };
    }
    if (go) {
      go.onclick = function () {
        var noteEl = host.document.getElementById("hr-appr-note");
        var note = noteEl ? noteEl.value : "";
        if (typeof host.closeModal === "function") host.closeModal();
        doReject(host, kind, id, note);
      };
    }
  }

  /* HR fixed a paper Jeffrey returned, or changed one he had signed. */
  function sendAgain(rec) {
    var next = Object.assign({}, rec, { approverStatus: FOR_APPROVAL, approvalLabel: LABEL_WAITING, evaluatedAt: isoNow(), requestedAt: isoNow(), pdfIncludesSignature: false });
    ["approverNote", "rejectedAt", "rejectedBy", "approvedAt", "approvedOn", "approvedBy", "signatureStamp", "adminStamp", "adminBy", "paperKey"].forEach(function (k) { delete next[k]; });
    return next;
  }

  async function doReject(host, kind, id, note) {
    var S = bindStore(host);
    var found = lookup(S, kind, id);
    if (!found.rec) return;
    var result = rejectRecord(found.rec, { kind: kind, note: note, by: signatoryName(S), at: isoNow() });
    await commit(host, found.coll, id, result.record);
    toast(host, (found.rec.no || "Item") + " rejected.", "ok");
    if (typeof host.render === "function") host.render();
  }

  function injectStatusOption(doc, id) {
    if (!doc || !doc.getElementById) return;
    var sel = doc.getElementById(id);
    if (!sel || !sel.options) return;
    var i;
    var has = false;
      var marked = false;
      for (i = 0; i < sel.options.length; i++) {
        var opt = sel.options[i];
        if (opt.value === FOR_APPROVAL || opt.text === FOR_APPROVAL || opt.textContent === FOR_APPROVAL) has = true;
        if (opt.hasAttribute && opt.hasAttribute("selected")) marked = true;
      }
      if (!has) {
        var el = doc.createElement("option");
        el.value = FOR_APPROVAL;
        el.textContent = FOR_APPROVAL;
        var before = null;
        for (i = 0; i < sel.options.length; i++) {
          if (sel.options[i].text === "Approved" || sel.options[i].value === "Approved" || sel.options[i].textContent === "Approved") {
            before = sel.options[i];
            break;
          }
        }
        if (before && before.parentNode) before.parentNode.insertBefore(el, before);
        else sel.appendChild(el);
        /* No option carried the selected attribute, so the stored status is
           For approval and the browser would otherwise show Filed. */
        if (!marked) el.selected = true;
      }
  }

  function ensureNav(host) {
    var doc = host.document;
    if (!doc || !doc.getElementById) return;
    var nav = doc.getElementById("nav");
    if (!nav || !nav.querySelector) return;
    var S = bindStore(host);
    var btn = nav.querySelector('[data-nav="approver"]');
    if (!btn) {
      btn = doc.createElement("button");
      btn.type = "button";
      btn.setAttribute("data-nav", "approver");
      var cash = nav.querySelector('[data-nav="cashadv"]');
      if (cash && cash.parentNode) cash.parentNode.insertBefore(btn, cash);
      else if (nav.appendChild) nav.appendChild(btn);
    }
    var n = queueItems(S).length;
    btn.className = "nav-i" + (S.ui && S.ui.view === "approver" ? " on" : "") + (unlocked ? "" : " locked");
    if (btn.title !== undefined) btn.title = unlocked ? "" : "Password required";
    btn.innerHTML =
      '<svg><use href="#i-check"/></svg><span>Approver</span>' +
      (n ? '<span class="cnt alert">' + n + "</span>" : "");
  }

  function bindClicks(host) {
    if (host.__hrApproverClicks) return;
    host.__hrApproverClicks = true;
    var doc = host.document;
    if (!doc || !doc.addEventListener) return;
    doc.addEventListener("keydown", function (ev) {
      if (!ev.target || ev.target.id !== "hr-appr-pass" || ev.key !== "Enter") return;
      if (ev.preventDefault) ev.preventDefault();
      applyUnlock(host);
    });
    doc.addEventListener("click", function (ev) {
      var unlockBtn = ev.target && ev.target.closest ? ev.target.closest("[data-hr-appr-unlock]") : null;
      if (unlockBtn) {
        if (ev.preventDefault) ev.preventDefault();
        applyUnlock(host);
        return;
      }
      var t = ev.target && ev.target.closest ? ev.target.closest("[data-hr-appr-filter],[data-hr-appr-approve],[data-hr-appr-reject],[data-hr-appr-preview]") : null;
      if (!t || !unlocked) return;
      var S = bindStore(host);
      if (t.hasAttribute("data-hr-appr-filter")) {
        S.ui = S.ui || {};
        S.ui.apprFilter = t.getAttribute("data-hr-appr-filter") || "all";
        S.ui.view = "approver";
        if (typeof host.render === "function") host.render();
        return;
      }
      var kind = t.getAttribute("data-hr-appr-approve") || t.getAttribute("data-hr-appr-reject") || t.getAttribute("data-hr-appr-preview");
      var id = t.getAttribute("data-hr-appr-id");
      if (t.hasAttribute("data-hr-appr-approve")) approveItem(host, kind, id);
      else if (t.hasAttribute("data-hr-appr-reject")) rejectItem(host, kind, id);
      else if (t.hasAttribute("data-hr-appr-preview")) previewItem(host, kind, id);
    });
  }

  function patchGlobals(host) {
    host = host || (typeof window !== "undefined" ? window : null);
    if (!host) return {};

    if (typeof host.put === "function" && !host.put._hrApprover) {
      var origPut = host.put;
      host.put = function (coll, id, obj) {
        var S = bindStore(host);
        if ((coll === "leaves" || coll === "advances" || coll === "docreg") && obj) {
          var prev = S && S[coll] ? S[coll][id] : undefined;
          obj = applyEvaluatorGate(coll, obj, prev, S);
        }
        return origPut.call(this, coll, id, obj);
      };
      host.put._hrApprover = true;
    }

    if (typeof host.decisionBlocked === "function" && !host.decisionBlocked._hrApprover) {
      var origBlock = host.decisionBlocked;
      host.decisionBlocked = function (r) {
        if (r && r.status === FOR_APPROVAL && !r.signedLink) return true;
        return origBlock.apply(this, arguments);
      };
      host.decisionBlocked._hrApprover = true;
    }

    if (typeof host.sevPill === "function" && !host.sevPill._hrApprover) {
      var origPill = host.sevPill;
      host.sevPill = function (sev, txt) {
        if (txt === FOR_APPROVAL) return origPill("warn", LABEL_WAITING);
        return origPill.apply(this, arguments);
      };
      host.sevPill._hrApprover = true;
    }

    if (typeof host.hrSigSlotDefs === "function" && !host.hrSigSlotDefs._hrApprover) {
      var origSlots = host.hrSigSlotDefs;
      host.hrSigSlotDefs = function () {
        var slots = origSlots.apply(this, arguments) || [];
        var S = bindStore(host);
        var st = (S && S.settings) || {};
        if (
          !slots.some(function (s) {
            return s && s.k === "signatory";
          })
        ) {
          slots.push({
            k: "signatory",
            label: "Final approval",
            role: st.signatoryTitle || st.presidentTitle || "CEO / President",
            aliases: ["signatory", "president", "ceo", "jeffrey", "corro", "final approval", "management"],
            names: [st.signatory || "", st.president || "Jeffrey James M. Corro"].filter(Boolean),
          });
        }
        return slots;
      };
      host.hrSigSlotDefs._hrApprover = true;
    }

    function wrapSign(name) {
      if (typeof host[name] !== "function" || host[name]._hrApprover) return;
      var orig = host[name];
      host[name] = function (cols) {
        var html = orig.apply(this, arguments);
        var stamp = host.__hrStamp;
        if (!stamp || !stamp.src) return html;
        var idx = stampColumnIndex(cols, stamp.test || contractStampTest);
        return stampSignHtml(html, idx, stamp.src, stamp.on || "");
      };
      host[name]._hrApprover = true;
    }
    wrapSign("pfSign");
    wrapSign("pfSignPlain");

    if (typeof host.pfHead === "function" && !host.pfHead._hrApprover) {
      var origHead = host.pfHead;
      host.pfHead = function () {
        var html = origHead.apply(this, arguments);
        if (host.__hrForApproval) html += forApprovalBanner();
        return html;
      };
      host.pfHead._hrApprover = true;
    }

    if (typeof host.printLeave === "function" && !host.printLeave._hrApprover) {
      var origLeave = host.printLeave;
      host.printLeave = function (l, opt) {
        if (officialUrl(l)) {
          if (!openOfficial(host, l)) toast(host, "The approved file is on the record. Use Open the approved form.", "err");
          return;
        }
        var args = arguments;
        return withStamp(host, opt && opt.asBody ? "leave-file" : "leave", l, function () {
          return origLeave.apply(host, args);
        });
      };
      host.printLeave._hrApprover = true;
    }

    if (typeof host.printCA === "function" && !host.printCA._hrApprover) {
      var origCA = host.printCA;
      host.printCA = function (a, opt) {
        if (officialUrl(a)) {
          if (!openOfficial(host, a)) toast(host, "The approved file is on the record. Use Open the approved form.", "err");
          return;
        }
        var args = arguments;
        return withStamp(host, opt && opt.asBody ? "ca-file" : "ca", a, function () {
          return origCA.apply(host, args);
        });
      };
      host.printCA._hrApprover = true;
    }

    if (typeof host.paperBody === "function" && !host.paperBody._hrApprover) {
      var origPaper = host.paperBody;
      host.paperBody = function (text, d) {
        var args = arguments;
        return withStamp(host, "contract", d, function () {
          if (d && isEmploymentContract(d) && /@SIGN /.test(str(text)) && typeof host.proseHTML === "function") {
            var head = typeof host.pfHead === "function" ? host.pfHead() : "";
            var title =
              typeof host.pfTitle === "function" ? host.pfTitle(str(d.title || "EMPLOYMENT CONTRACT").toUpperCase(), "") : "";
            var control = typeof host.pfControl === "function" ? host.pfControl(d.no, "Document No.", false) : "";
            var iso = typeof host.pfISO === "function" ? host.pfISO(d.formKey || "contract") : "";
            return head + title + control + '<div class="pf-doc">' + host.proseHTML(text, {}) + "</div>" + iso;
          }
          return origPaper.apply(host, args);
        });
      };
      host.paperBody._hrApprover = true;
    }

    if (typeof host.openModal === "function" && !host.openModal._hrApprover) {
      var origModal = host.openModal;
      host.openModal = function () {
        var out = origModal.apply(this, arguments);
        try {
          injectStatusOption(host.document, "l-status");
          injectStatusOption(host.document, "c-status");
        } catch (e) {}
        return out;
      };
      host.openModal._hrApprover = true;
    }

    if (typeof host.renderNav === "function" && !host.renderNav._hrApprover) {
      var origNav = host.renderNav;
      host.renderNav = function () {
        var out = origNav.apply(this, arguments);
        try {
          ensureNav(host);
        } catch (e) {}
        return out;
      };
      host.renderNav._hrApprover = true;
    }

    if (typeof host.viewContracts === "function" && !host.viewContracts._hrApprover) {
      var origContracts = host.viewContracts;
      host.viewContracts = function () {
        var html = origContracts.apply(this, arguments);
        try {
          /* hr-sign-first.js lists them with what to do next */
          if (!host.__hrSignFirstAttached) html = contractStrip(host, bindStore(host)) + html;
        } catch (e) {}
        return html;
      };
      host.viewContracts._hrApprover = true;
    }

    if (typeof host.go === "function" && !host.go._hrApprover) {
      var origGo = host.go;
      host.go = function (view, empId, tab) {
        if (view === "approver") {
          var S = bindStore(host);
          S.ui = S.ui || {};
          S.ui.view = "approver";
          if (typeof host.scrollTo === "function") host.scrollTo(0, 0);
          if (typeof host.render === "function") host.render();
          return;
        }
        return origGo.apply(this, arguments);
      };
      host.go._hrApprover = true;
    }

    if (typeof host.render === "function" && !host.render._hrApprover) {
      var origRender = host.render;
      host.render = function () {
        var S = bindStore(host);
        if (S.ui && S.ui.view === "approver") {
          if (typeof host.renderNav === "function") host.renderNav();
          var view = host.document && host.document.getElementById("view");
          if (!unlocked) {
            if (typeof host.setCrumb === "function") host.setCrumb("Approver", "Password required");
            if (view) view.innerHTML = gateHtml();
            focusPass(host);
          } else if (view) {
            view.innerHTML = approverHtml(host, S);
          }
          if (typeof host.wire === "function") host.wire();
          bindClicks(host);
          return;
        }
        return origRender.apply(this, arguments);
      };
      host.render._hrApprover = true;
    }

    bindClicks(host);
    return host;
  }

  function attach(host) {
    host = host || (typeof window !== "undefined" ? window : null);
    if (!host) return api;
    patchGlobals(host);
    api.attached = true;
    return api;
  }

  var api = {
    attached: false,
    attach: attach,
    install: attach,
    patchGlobals: patchGlobals,
    bindStore: bindStore,
    applyEvaluatorGate: applyEvaluatorGate,
    approveRecord: approveRecord,
    rejectRecord: rejectRecord,
    queueItems: queueItems,
    signatureSrc: signatureSrc,
    stampSignHtml: stampSignHtml,
    stampColumnIndex: stampColumnIndex,
    stampBox: stampBox,
    employeeUploadUrl: employeeUploadUrl,
    applyOfficialFile: applyOfficialFile,
    stampEmployeeUpload: stampEmployeeUpload,
    stampBytes: stampBytes,
    approveItem: approveItem,
    rejectItem: rejectItem,
    commit: commit,
    sendAgain: sendAgain,
    SIGN_FIRST: SIGN_FIRST,
    signsFirst: signsFirst,
    requestLocked: requestLocked,
    sourceOf: sourceOf,
    paperKey: paperKey,
    paperChanged: paperChanged,
    noticeDates: noticeDates,
    whenText: whenText,
    officialUrl: officialUrl,
    isEmploymentContract: isEmploymentContract,
    isApprovalDoc: isApprovalDoc,
    APPROVAL_SERIES: APPROVAL_SERIES,
    adminSignatureSrc: adminSignatureSrc,
    docSigsFor: docSigsFor,
    withDocSigs: withDocSigs,
    withStamp: withStamp,
    approverHtml: approverHtml,
    gateHtml: gateHtml,
    isApproverUnlocked: isApproverUnlocked,
    tryApproverPassword: tryApproverPassword,
    resetApproverLock: resetApproverLock,
    FOR_APPROVAL: FOR_APPROVAL,
    LABEL_WAITING: LABEL_WAITING,
    leaveStampTest: leaveStampTest,
    caStampTest: caStampTest,
    contractStampTest: contractStampTest,
  };
  return api;
});
