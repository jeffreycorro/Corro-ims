/**
 * Deterministic memorandum bodies for the CorConDev HR artifact.
 * Loaded by claude-shim.js. Used when the model draft is unavailable.
 *
 * The body is built only from the memo fields HR already entered: category,
 * subject, audience, dates, and the notes in the brief. It does not invent
 * names, amounts, or dates. The printed letterhead, signature chain, and
 * e-signature stamp stay in memoPaper.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.hrMemoBody = api;
  if (typeof window !== "undefined" && window) window.hrMemoBody = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var MONTHS = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];

  var KINDS = {
    Policy: {
      noun: "policy",
      lead: "This memorandum states company policy.",
      empty: "The policy is the subject stated above.",
      close: "The persons addressed above are to observe this policy from the effective date.",
    },
    Directive: {
      noun: "directive",
      lead: "This memorandum gives a direction to be carried out.",
      empty: "The direction is the subject stated above.",
      close: "The persons addressed above are to carry out this direction from the effective date.",
    },
    Announcement: {
      noun: "announcement",
      lead: "This memorandum announces the matter in the subject line.",
      empty: "The announcement is the subject stated above.",
      close: "This is for the information of the persons addressed above.",
    },
    Reminder: {
      noun: "reminder",
      lead: "This memorandum is a reminder. It is not a notice to explain and it does not impose a penalty.",
      empty: "The reminder is the subject stated above.",
      close: "Please treat this as a reminder and attend to it from the effective date.",
    },
    Safety: {
      noun: "safety memorandum",
      lead: "This memorandum states a safety requirement for the work.",
      empty: "The safety requirement is the subject stated above.",
      close: "The persons addressed above are to follow this safety requirement from the effective date.",
    },
    Payroll: {
      noun: "payroll memorandum",
      lead: "This memorandum states how the matter in the subject line applies to pay.",
      empty: "The pay instruction is the subject stated above.",
      close: "Pay is to be applied as written above from the effective date.",
    },
    Schedule: {
      noun: "schedule memorandum",
      lead: "This memorandum states the schedule in the subject line.",
      empty: "The schedule is the subject stated above.",
      close: "Work is to follow this schedule from the effective date.",
    },
    "Personnel Movement": {
      noun: "personnel-movement memorandum",
      lead: "This memorandum records the personnel movement in the subject line.",
      empty: "The movement is the subject stated above.",
      close: "The movement described above takes effect on the date stated.",
    },
  };

  var NUMBERED = {
    Policy: true,
    Directive: true,
    Safety: true,
    Schedule: true,
  };

  function text(v) {
    return v == null ? "" : String(v).trim();
  }

  function longDate(iso) {
    var raw = text(iso);
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (!m) return raw;
    var month = MONTHS[Number(m[2]) - 1];
    var day = Number(m[3]);
    if (!month || day < 1 || day > 31) return raw;
    return day + " " + month + " " + m[1];
  }

  function kindFor(cat) {
    var name = text(cat) || "Announcement";
    return { name: KINDS[name] ? name : "Announcement", spec: KINDS[name] || KINDS.Announcement };
  }

  function audienceLine(m) {
    var given = text(m.audienceText);
    if (given && given !== "—") return given;
    var aud = text(m.audience) || "All";
    var detail = text(m.audienceDetail);
    if (aud === "All") return "All Employees";
    if (aud === "Department") return detail ? "All " + detail + " Personnel" : "the department named on this memorandum";
    if (aud === "Project") return detail ? "All Personnel Assigned to " + detail : "the project named on this memorandum";
    if (aud === "Individual") {
      if (detail && !/^e\d+$/i.test(detail)) return detail;
      return "the employee named on this memorandum";
    }
    return detail || "the persons named on this memorandum";
  }

  function substance(brief, numbered) {
    var raw = text(brief).replace(/\r\n/g, "\n");
    if (!raw) return "";
    var lines = raw
      .split(/\n+/)
      .map(function (line) {
        return line.trim();
      })
      .filter(Boolean);
    if (numbered && lines.length > 1) {
      return lines
        .map(function (line, i) {
          return i + 1 + ". " + line.replace(/^\d+\.\s*/, "");
        })
        .join("\n");
    }
    return lines.join("\n\n");
  }

  function compose(memo) {
    var m = memo && typeof memo === "object" ? memo : {};
    var kind = kindFor(m.cat);
    var spec = kind.spec;
    var subject = text(m.subject) || "the matter described in this memorandum";
    var company = text(m.company) || "The company";
    var to = audienceLine(m);
    var when = longDate(m.effectivity) || longDate(m.date) || "the date of this memorandum";
    var body = substance(m.brief, !!NUMBERED[kind.name]);
    var parts = [
      company +
        " issues this " +
        spec.noun +
        " on " +
        subject +
        ". It is addressed to " +
        to +
        ". It takes effect on " +
        when +
        ".",
      spec.lead,
      body || spec.empty,
      spec.close,
    ];
    return {
      text: parts.join("\n\n"),
      category: kind.name,
      source: "template",
    };
  }

  function tighten(body) {
    return text(String(body || "").replace(/\r\n/g, "\n"))
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n");
  }

  return {
    KINDS: KINDS,
    compose: compose,
    tighten: tighten,
    longDate: longDate,
  };
});
