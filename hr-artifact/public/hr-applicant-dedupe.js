/**
 * Applicant name keys, duplicate groups, and merge rules.
 * Loaded by claude-shim.js (browser) and required by applicants-ingest (Node).
 * Does not rewrite the artifact.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) root.hrApplicantDedupe = api;
  if (typeof window !== "undefined" && window) window.hrApplicantDedupe = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var STAGES = [
    "Applied",
    "Screening",
    "Shortlisted",
    "On Hold",
    "Written Exam",
    "Interview",
    "Background Check",
    "Final Interview",
    "Offer",
    "Rejected",
    "Hired",
  ];

  var STAGE_RANK = {
    Applied: 1,
    Screening: 2,
    "On Hold": 2.25,
    Shortlisted: 2.5,
    "Written Exam": 3,
    Interview: 4,
    "Background Check": 4.5,
    "Final Interview": 5,
    "For Final Interview": 5,
    Offer: 6,
    Rejected: 7,
    Hired: 8,
  };

  var PREFER_NONEMPTY = [
    "email",
    "mobile",
    "resumeLink",
    "roleId",
    "position",
    "dept",
    "education",
    "years",
    "expected",
    "source",
    "aiSummary",
    "aiVerdict",
    "hrVerdict",
    "hrNotes",
    "hrBy",
    "rffiNote",
    "hiredEmpId",
    "empNo",
  ];

  var ARRAY_FIELDS = ["exams", "interviews", "written", "history", "background", "linkedDocs", "staffNotes"];

  var SUFFIX_RE = /^(jr|sr|ii|iii|iv|junior|senior)$/;

  var RECRUITMENT_DOCS = [
    { k: "resume", n: "Resume / Biodata" },
    { k: "tor", n: "TOR/Diploma" },
    { k: "certs", n: "Certificates" },
    { k: "datasheet", n: "Employee Data Sheet" },
    { k: "sketch", n: "Residential Sketch" },
    { k: "iqtest", n: "IQ Test" },
    { k: "initint", n: "Initial Interview" },
    { k: "recoletter", n: "Recommendation Letter for Final Interview" },
    { k: "endorse", n: "Endorsement Letter to Head of Department" },
  ];

  function asString(value) {
    if (value == null) return "";
    if (typeof value === "string") return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    return "";
  }

  function foldMarks(value) {
    return asString(value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  }

  function tokensOf(value) {
    return foldMarks(value)
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter(function (w) {
        return w && w.length > 1 && !SUFFIX_RE.test(w);
      });
  }

  /**
   * One person, however the name was typed.
   * Drops case, punctuation, diacritics, middle initials, Jr/Sr.
   * "Last, First" and "First Last" collapse to the same sorted token key,
   * so "Dela Cerna, Yvette Lea Mae D." matches "Yvette Lea Mae Dela Cerna".
   */
  function nameKey(name) {
    var raw = asString(name);
    if (!raw) return "";
    var folded = foldMarks(raw);
    var left;
    var right;
    var comma = folded.indexOf(",");
    var parts;
    if (comma >= 0) {
      left = tokensOf(folded.slice(0, comma));
      right = tokensOf(folded.slice(comma + 1));
      parts = left.concat(right);
    } else {
      parts = tokensOf(folded);
    }
    if (!parts.length) return "";
    var seen = Object.create(null);
    var unique = [];
    parts.forEach(function (w) {
      if (seen[w]) return;
      seen[w] = true;
      unique.push(w);
    });
    unique.sort();
    return unique.join("|");
  }

  function emailKey(email) {
    var s = asString(email).toLowerCase();
    if (!s || s.indexOf("@") < 1) return "";
    return s;
  }

  /**
   * Digits only. Numbers with at least 10 digits compare on the last 10,
   * so 0917… and +63 917… are the same mobile. Shorter values need 7 digits.
   */
  function phoneKey(value) {
    var digits = asString(value).replace(/\D/g, "");
    if (digits.length >= 10) return digits.slice(-10);
    if (digits.length >= 7) return digits;
    return "";
  }

  function stageRank(stage) {
    var n = STAGE_RANK[asString(stage)];
    return n || 0;
  }

  function furthestStage(stages) {
    var best = "Applied";
    var bestRank = 0;
    (stages || []).forEach(function (st) {
      var r = stageRank(st);
      if (r > bestRank) {
        bestRank = r;
        best = asString(st) || best;
      }
    });
    return best;
  }

  function rolesCompatible(roleIds) {
    var nonempty = [];
    var seen = Object.create(null);
    (roleIds || []).forEach(function (id) {
      var v = asString(id);
      if (!v || seen[v]) return;
      seen[v] = true;
      nonempty.push(v);
    });
    return nonempty.length <= 1;
  }

  function emailsCompatible(emails) {
    var nonempty = [];
    var seen = Object.create(null);
    (emails || []).forEach(function (em) {
      var v = emailKey(em);
      if (!v || seen[v]) return;
      seen[v] = true;
      nonempty.push(v);
    });
    return nonempty.length <= 1;
  }

  function nameKeysEqual(names) {
    var keys = [];
    var seen = Object.create(null);
    (names || []).forEach(function (n) {
      var k = nameKey(n);
      if (!k || seen[k]) return;
      seen[k] = true;
      keys.push(k);
    });
    return keys.length <= 1 && keys.length > 0;
  }

  function classifyGroup(applicants) {
    var names = applicants.map(function (a) {
      return a && a.name;
    });
    var emails = applicants.map(function (a) {
      return a && a.email;
    });
    var roles = applicants.map(function (a) {
      return a && a.roleId;
    });
    var sameName = nameKeysEqual(names);
    var roleOk = rolesCompatible(roles);
    var emailOk = emailsCompatible(emails);
    var nonemptyRoles = roles.filter(function (r) {
      return asString(r);
    });
    var sameRole = nonemptyRoles.length > 0 && roleOk;

    if (sameName && roleOk && emailOk) {
      var someBlank = (roles || []).some(function (r) {
        return !asString(r);
      });
      return {
        autoSafe: true,
        reason: sameRole && !someBlank ? "same-name-same-role" : "same-name-blank-role",
      };
    }
    if (sameName && !roleOk) {
      return { autoSafe: false, reason: "conflicting-roles" };
    }
    if (sameName && !emailOk) {
      return { autoSafe: false, reason: "conflicting-emails" };
    }
    var emailCount = 0;
    (emails || []).forEach(function (em) {
      if (emailKey(em)) emailCount += 1;
    });
    if (!sameName && emailOk && emailCount >= 2) {
      return { autoSafe: false, reason: "same-email-different-names" };
    }
    return { autoSafe: false, reason: "similar-names" };
  }

  function parentOf(parents, id) {
    if (parents[id] !== id) parents[id] = parentOf(parents, parents[id]);
    return parents[id];
  }

  function union(parents, a, b) {
    var pa = parentOf(parents, a);
    var pb = parentOf(parents, b);
    if (pa !== pb) parents[pb] = pa;
  }

  function groupApplicants(list) {
    var rows = (list || []).filter(function (a) {
      return a && (a.id || a.name);
    });
    var parents = Object.create(null);
    rows.forEach(function (a, i) {
      var id = asString(a.id) || ("idx:" + i);
      a.__dedupeId = id;
      parents[id] = id;
    });

    var byName = Object.create(null);
    var byEmail = Object.create(null);
    rows.forEach(function (a) {
      var id = a.__dedupeId;
      var nk = nameKey(a.name);
      var ek = emailKey(a.email);
      if (nk) {
        if (byName[nk]) union(parents, byName[nk], id);
        else byName[nk] = id;
      }
      if (ek) {
        if (byEmail[ek]) union(parents, byEmail[ek], id);
        else byEmail[ek] = id;
      }
    });

    /* "Barrios, Luisa G." vs "Barrios, Luisa Mae G." — extra middle
       names only. Confirm, never auto-safe. Distinct given names
       (John Mark vs John Louie) do not subset each other. */
    var nameKeys = Object.keys(byName);
    nameKeys.forEach(function (aKey) {
      nameKeys.forEach(function (bKey) {
        if (aKey >= bKey) return;
        var aTok = aKey.split("|");
        var bTok = bKey.split("|");
        var small = aTok.length < bTok.length ? aTok : bTok;
        var large = aTok.length < bTok.length ? bTok : aTok;
        if (small.length < 2 || small.length === large.length) return;
        var subset = small.every(function (t) {
          return large.indexOf(t) >= 0;
        });
        if (subset) union(parents, byName[aKey], byName[bKey]);
      });
    });

    var buckets = Object.create(null);
    rows.forEach(function (a) {
      var rootId = parentOf(parents, a.__dedupeId);
      (buckets[rootId] = buckets[rootId] || []).push(a);
    });

    var groups = [];
    Object.keys(buckets).forEach(function (rootId) {
      var recs = buckets[rootId];
      if (recs.length < 2) return;
      recs.sort(function (a, b) {
        return asString(a.appliedOn).localeCompare(asString(b.appliedOn)) ||
          asString(a.id).localeCompare(asString(b.id));
      });
      var cls = classifyGroup(recs);
      groups.push({
        key: rootId,
        nameKey: nameKey(recs[0].name),
        name: recs[0].name,
        applicants: recs,
        autoSafe: cls.autoSafe,
        reason: cls.reason,
      });
    });

    groups.sort(function (a, b) {
      return b.applicants.length - a.applicants.length ||
        asString(a.name).localeCompare(asString(b.name));
    });
    return groups;
  }

  function pickKeeper(applicants) {
    return applicants.slice().sort(function (a, b) {
      var hired = asString(b.hiredEmpId) ? 1 : 0;
      var hiredA = asString(a.hiredEmpId) ? 1 : 0;
      if (hired !== hiredA) return hired - hiredA;
      var st = stageRank(b.stage) - stageRank(a.stage);
      if (st) return st;
      var filled = function (row) {
        return PREFER_NONEMPTY.reduce(function (n, k) {
          return n + (asString(row[k]) ? 1 : 0);
        }, 0);
      };
      var fill = filled(b) - filled(a);
      if (fill) return fill;
      return asString(a.appliedOn).localeCompare(asString(b.appliedOn)) ||
        asString(a.id).localeCompare(asString(b.id));
    })[0];
  }

  function earliestDate(dates) {
    var ok = (dates || [])
      .map(asString)
      .filter(function (d) {
        return /^\d{4}-\d{2}-\d{2}$/.test(d);
      })
      .sort();
    return ok.length ? ok[0] : "";
  }

  function uniqueDates(dates) {
    var seen = Object.create(null);
    var out = [];
    (dates || []).forEach(function (d) {
      var v = asString(d);
      if (!v || seen[v]) return;
      seen[v] = true;
      out.push(v);
    });
    out.sort();
    return out;
  }

  function noteUnits(text) {
    return String(text == null ? "" : text)
      .split(/\r?\n/)
      .map(function (line) {
        return line.trim();
      })
      .filter(Boolean);
  }

  function noteNorm(line) {
    return asString(line).replace(/\s+/g, " ").trim();
  }

  /**
   * Keep existing notes verbatim. Append incoming lines/paragraphs whose
   * whitespace-normalized text is not already present.
   */
  function mergeNoteText(existing, incoming) {
    var existingText = existing == null ? "" : String(existing);
    var have = Object.create(null);
    noteUnits(existingText).forEach(function (line) {
      var k = noteNorm(line);
      if (k) have[k] = true;
    });
    var extra = [];
    noteUnits(incoming).forEach(function (line) {
      var k = noteNorm(line);
      if (!k || have[k]) return;
      have[k] = true;
      extra.push(line.trim());
    });
    if (!extra.length) return existingText.replace(/\s+$/, "");
    var base = existingText.replace(/\s+$/, "");
    if (!base.trim()) return extra.join("\n");
    return base + "\n" + extra.join("\n");
  }

  function mergeNotes(parts) {
    var base = "";
    (parts || []).forEach(function (p) {
      base = mergeNoteText(base, p);
    });
    return base;
  }

  function mergeArrays(lists) {
    var out = [];
    var seen = Object.create(null);
    (lists || []).forEach(function (list) {
      (list || []).forEach(function (item) {
        var key;
        try {
          key = JSON.stringify(item);
        } catch (e) {
          key = String(item);
        }
        if (seen[key]) return;
        seen[key] = true;
        out.push(item);
      });
    });
    return out;
  }

  function mergeDocs(docsList) {
    var out = {};
    (docsList || []).forEach(function (docs) {
      if (!docs || typeof docs !== "object") return;
      Object.keys(docs).forEach(function (k) {
        var src = docs[k] || {};
        var cur = out[k] || { s: "miss", link: "", links: [], filed: "", expiry: "" };
        var links = [];
        var seen = Object.create(null);
        function pushLink(url, title) {
          url = asString(url);
          if (!url || seen[url]) return;
          seen[url] = true;
          links.push({ url: url, title: asString(title), on: asString(src.filed) });
        }
        pushLink(cur.link, cur.title);
        (cur.links || []).forEach(function (x) {
          if (typeof x === "string") pushLink(x, "");
          else if (x) pushLink(x.url, x.title);
        });
        pushLink(src.link, src.title);
        (src.links || []).forEach(function (x) {
          if (typeof x === "string") pushLink(x, "");
          else if (x) pushLink(x.url, x.title);
        });
        var rank = { miss: 0, na: 1, exp: 2, on: 3 };
        var s = rank[src.s] > rank[cur.s] ? src.s : cur.s;
        if (links.length && s === "miss") s = "on";
        out[k] = {
          s: s || "miss",
          link: links[0] ? links[0].url : "",
          title: links[0] ? links[0].title : "",
          links: links,
          filed: asString(cur.filed) || asString(src.filed),
          expiry: asString(cur.expiry) || asString(src.expiry),
        };
      });
    });
    return out;
  }

  function cloneRow(row) {
    try {
      return JSON.parse(JSON.stringify(row || {}));
    } catch (e) {
      return Object.assign({}, row || {});
    }
  }

  function pickInitialInterview(rows) {
    var best = null;
    var bestStamp = "";
    (rows || []).forEach(function (a) {
      var iv = a && a.initialInterview;
      if (!iv || typeof iv !== "object" || Array.isArray(iv)) return;
      if (!asString(iv.at)) return;
      var stamp = asString(iv.updatedAt) || asString(iv.at);
      if (!best || stamp >= bestStamp) {
        best = iv;
        bestStamp = stamp;
      }
    });
    return best ? cloneRow(best) : null;
  }

  function mergeApplicantRecords(applicants, opts) {
    opts = opts || {};
    var today = asString(opts.today) || "";
    var rows = (applicants || []).filter(Boolean);
    if (!rows.length) return null;
    var keeperSrc = opts.keeperId
      ? rows.find(function (a) {
          return asString(a.id) === asString(opts.keeperId);
        }) || pickKeeper(rows)
      : pickKeeper(rows);
    var extras = rows.filter(function (a) {
      return a !== keeperSrc && asString(a.id) !== asString(keeperSrc.id);
    });
    var merged = cloneRow(keeperSrc);
    extras.forEach(function (x) {
      PREFER_NONEMPTY.forEach(function (k) {
        if (!asString(merged[k]) && asString(x[k])) merged[k] = x[k];
      });
    });
    merged.stage = furthestStage(
      rows.map(function (a) {
        return a.stage;
      })
    );
    var dates = uniqueDates(
      rows
        .map(function (a) {
          return a.appliedOn;
        })
        .concat(
          rows.flatMap(function (a) {
            return a.appliedDates || [];
          })
        )
    );
    merged.appliedOn = earliestDate(dates) || asString(keeperSrc.appliedOn);
    merged.appliedDates = dates;
    ARRAY_FIELDS.forEach(function (k) {
      merged[k] = mergeArrays(
        rows.map(function (a) {
          return a[k];
        })
      );
    });
    merged.docs = mergeDocs(
      rows.map(function (a) {
        return a.docs;
      })
    );
    var pickedInterview = pickInitialInterview(rows);
    if (pickedInterview) {
      var carried = [];
      var seenMove = Object.create(null);
      rows.forEach(function (row) {
        var list = row && row.initialInterview && row.initialInterview.reschedules;
        if (!Array.isArray(list)) return;
        list.forEach(function (move) {
          if (!move || typeof move !== "object") return;
          var key = [move.from, move.to, move.at, move.by, move.reason].join("|");
          if (seenMove[key]) return;
          seenMove[key] = true;
          carried.push(move);
        });
      });
      if (carried.length) {
        pickedInterview.reschedules = carried;
        if (!pickedInterview.originalAt && carried[0] && carried[0].from) pickedInterview.originalAt = carried[0].from;
      }
      merged.initialInterview = pickedInterview;
    }
    var extraIds = extras
      .map(function (a) {
        return asString(a.id);
      })
      .filter(Boolean);
    var noteLine =
      dates.length > 1
        ? "Re-applications on " + dates.join(", ") + "."
        : dates.length
          ? "Application date " + dates[0] + "."
          : "";
    if (extraIds.length) {
      noteLine +=
        (noteLine ? " " : "") +
        "Merged duplicate record" +
        (extraIds.length === 1 ? "" : "s") +
        " " +
        extraIds.join(", ") +
        (today ? " on " + today : "") +
        ".";
    }
    merged.notes = mergeNotes(
      rows
        .map(function (a) {
          return a.notes;
        })
        .concat(noteLine ? [noteLine] : [])
    );
    merged.history = (merged.history || []).concat([
      {
        on: today,
        what: "Merged duplicate applications",
        dates: dates,
        fromIds: extraIds,
      },
    ]);
    return {
      keeper: merged,
      extras: extras,
      extraIds: extraIds,
      dates: dates,
    };
  }

  function preferIngestHit(hits) {
    if (!hits || !hits.length) return null;
    var copy = hits.slice();
    copy.sort(function (a, b) {
      var aApplied = asString(a.stage) === "Applied" ? 0 : 1;
      var bApplied = asString(b.stage) === "Applied" ? 0 : 1;
      if (aApplied !== bApplied) return aApplied - bApplied;
      return asString(a.appliedOn).localeCompare(asString(b.appliedOn)) ||
        asString(a.id).localeCompare(asString(b.id));
    });
    return copy[0];
  }

  /**
   * Why `row` matched `incoming`: email, then phone, then name.
   * Empty string when it did not match.
   */
  function ingestMatchedBy(incoming, row) {
    if (!incoming || !row) return "";
    var wantEmail = emailKey(incoming.email);
    var haveEmail = emailKey(row.email);
    if (wantEmail && haveEmail && wantEmail === haveEmail) return "email";
    var wantPhone = phoneKey(incoming.mobile || incoming.phone);
    var havePhone = phoneKey(row.mobile || row.phone);
    if (wantPhone && havePhone && wantPhone === havePhone) {
      if (!wantEmail || !haveEmail || wantEmail === haveEmail) return "phone";
    }
    var wantName = nameKey(incoming.name);
    var haveName = nameKey(row.name);
    if (wantName && haveName && wantName === haveName) {
      if (wantEmail && haveEmail && wantEmail !== haveEmail) return "";
      if (wantPhone && havePhone && wantPhone !== havePhone) return "";
      return "name";
    }
    return "";
  }

  /**
   * Soft-dedupe for ingest. Email wins, then phone (digits only), then
   * normalized name. Conflicting emails or phones on the same name are
   * different people (ingest has no confirm step). Prefer an Applied row,
   * then earliest appliedOn.
   */
  function findIngestMatch(incoming, existing, opts) {
    opts = opts || {};
    if (opts.forceNew === true) return null;
    var wantName = nameKey(incoming && incoming.name);
    var wantEmail = emailKey(incoming && incoming.email);
    var wantPhone = phoneKey(incoming && (incoming.mobile || incoming.phone));
    if (!wantName && !wantEmail && !wantPhone) return null;
    var emailHits = [];
    var phoneHits = [];
    var nameHits = [];
    (existing || []).forEach(function (row) {
      if (!row) return;
      var haveName = nameKey(row.name);
      var haveEmail = emailKey(row.email);
      var havePhone = phoneKey(row.mobile || row.phone);
      if (wantEmail && haveEmail && wantEmail === haveEmail) {
        emailHits.push(row);
        return;
      }
      if (wantPhone && havePhone && wantPhone === havePhone) {
        if (!wantEmail || !haveEmail || wantEmail === haveEmail) phoneHits.push(row);
        return;
      }
      if (wantName && haveName && wantName === haveName) {
        if (wantEmail && haveEmail && wantEmail !== haveEmail) return;
        if (wantPhone && havePhone && wantPhone !== havePhone) return;
        nameHits.push(row);
      }
    });
    var hits = emailHits.length ? emailHits : phoneHits.length ? phoneHits : nameHits;
    return preferIngestHit(hits);
  }

  function incomingAsApplicant(norm) {
    var fields = (norm && norm.fields) || {};
    return {
      id: "",
      name: (norm && norm.name) || "",
      stage: (norm && norm.stage) || "Applied",
      source: (norm && norm.source) || "",
      appliedOn: (norm && norm.appliedOn) || "",
      email: fields.email || "",
      mobile: fields.mobile || "",
      roleId: fields.roleId || "",
      position: fields.position || "",
      dept: fields.dept || "",
      resumeLink: fields.resumeLink || "",
      notes: fields.notes || "",
      expected: fields.expected || "",
      education: fields.education || "",
      years: fields.years || "",
      mobile: fields.mobile || "",
      docs: (norm && norm.docs) || {},
      exams: [],
      interviews: [],
      history: [],
      background: [],
      linkedDocs: [],
      staffNotes: [],
    };
  }

  function applyIngestOnto(existing, norm, opts) {
    opts = opts || {};
    var incoming = incomingAsApplicant(norm);
    incoming.id = "";
    var existingCopy = cloneRow(existing);
    var result = mergeApplicantRecords([existingCopy, incoming], {
      today: opts.today,
      keeperId: existingCopy.id,
    });
    var merged = result.keeper;
    merged.id = existing.id;
    merged.name = asString(norm && norm.name) || merged.name;
    if (asString(norm && norm.source)) merged.source = norm.source;
    if (asString(incoming.roleId)) merged.roleId = incoming.roleId;
    if (asString(incoming.position)) merged.position = incoming.position;
    if (asString(incoming.dept)) merged.dept = incoming.dept;
    var dates = result.dates || [];
    var hist = (existing.history || []).slice();
    hist.push({
      on: asString(opts.today),
      what: "Re-ingested application",
      dates: dates,
    });
    merged.history = hist;
    var reapp =
      dates.length > 1
        ? "Re-applied " + dates[dates.length - 1] + " (earlier: " + dates.slice(0, -1).join(", ") + ")."
        : "";
    if (reapp && (merged.notes || "").indexOf(noteNorm(reapp)) < 0) {
      merged.notes = mergeNoteText(merged.notes, reapp);
    }
    var previousResume = asString(merged.resumeLink);
    if (asString(incoming.resumeLink)) merged.resumeLink = asString(incoming.resumeLink);
    if (norm && norm.docs) merged.docs = mergeDocs([existing.docs, norm.docs, merged.docs]);
    syncResumeDoc(merged, merged.resumeLink, previousResume);
    return merged;
  }

  /** Point docs.resume at resumeLink without dropping an older URL. */
  function syncResumeDoc(doc, link, previousLink) {
    if (!doc || typeof doc !== "object") return doc;
    var previous = asString(previousLink != null ? previousLink : doc.resumeLink);
    link = asString(link != null ? link : previous);
    if (!link) return doc;
    if (!doc.docs || typeof doc.docs !== "object" || Array.isArray(doc.docs)) doc.docs = {};
    var cur = doc.docs.resume;
    if (!cur || typeof cur !== "object" || Array.isArray(cur)) {
      cur = { s: "on", link: "", links: [], filed: "", expiry: "", title: "" };
    }
    var links = [];
    var seen = Object.create(null);
    function push(url, title, on) {
      url = asString(url);
      if (!url || seen[url]) return;
      seen[url] = true;
      links.push({ url: url, title: asString(title), on: asString(on) });
    }
    push(link, "CV / application", doc.appliedOn);
    push(previous, cur.title, cur.filed);
    push(cur.link, cur.title, cur.filed);
    (cur.links || []).forEach(function (x) {
      if (typeof x === "string") push(x, "", "");
      else if (x) push(x.url || x.link, x.title, x.on);
    });
    cur.link = link;
    cur.links = links;
    if (!cur.s || cur.s === "miss") cur.s = "on";
    cur.filed = asString(cur.filed) || asString(doc.appliedOn);
    cur.expiry = asString(cur.expiry);
    cur.title = asString(cur.title) || "CV / application";
    doc.docs.resume = cur;
    doc.resumeLink = link;
    return doc;
  }

  function recruitmentDocs(DOCS) {
    if (Array.isArray(DOCS) && DOCS.length) {
      return DOCS.filter(function (d) {
        return d && d.g === "Recruitment";
      }).map(function (d) {
        return { k: d.k, n: d.n, code: d.code || "", opt: !!d.opt, cond: !!d.cond };
      });
    }
    return RECRUITMENT_DOCS.slice();
  }

  function blankDocRow() {
    return { s: "miss", link: "", links: [], filed: "", expiry: "", title: "" };
  }

  function seedApplicantDocs(applicant, opts) {
    opts = opts || {};
    var a = applicant || {};
    var docs = cloneRow(a.docs || {});
    var resume = asString(a.resumeLink);
    if (resume) {
      docs.resume = docs.resume || blankDocRow();
      if (!asString(docs.resume.link) && !(docs.resume.links || []).length) {
        docs.resume.link = resume;
        docs.resume.links = [{ url: resume, title: "CV / application", on: asString(a.appliedOn) }];
        docs.resume.s = docs.resume.s === "miss" ? "on" : docs.resume.s;
        docs.resume.filed = docs.resume.filed || asString(a.appliedOn);
      }
    }
    if ((a.exams || []).length) {
      docs.iqtest = docs.iqtest || blankDocRow();
      if (docs.iqtest.s === "miss") docs.iqtest.s = "on";
      docs.iqtest.filed = docs.iqtest.filed || asString((a.exams[0] && a.exams[0].takenOn) || a.appliedOn);
    }
    if ((a.interviews || []).length) {
      docs.initint = docs.initint || blankDocRow();
      if (docs.initint.s === "miss") docs.initint.s = "on";
      docs.initint.filed = docs.initint.filed || asString((a.interviews[0] && a.interviews[0].date) || a.appliedOn);
    }
    if (asString(a.rffiNote) || opts.hasRffi) {
      docs.recoletter = docs.recoletter || blankDocRow();
      if (docs.recoletter.s === "miss") docs.recoletter.s = "on";
    }
    return docs;
  }

  function extraLinks(applicant) {
    var out = [];
    var seen = Object.create(null);
    function push(url, title, note) {
      url = asString(url);
      if (!url || seen[url]) return;
      seen[url] = true;
      out.push({ url: url, title: asString(title) || "Attachment", note: asString(note) });
    }
    var a = applicant || {};
    push(a.resumeLink, "CV / documents", "resumeLink");
    (a.linkedDocs || []).forEach(function (x) {
      if (!x) return;
      if (typeof x === "string") push(x, "Linked file", "");
      else push(x.url || x.link, x.title, x.note);
    });
    var docs = a.docs || {};
    Object.keys(docs).forEach(function (k) {
      var v = docs[k] || {};
      push(v.link, v.title || k, k);
      (v.links || []).forEach(function (x) {
        if (typeof x === "string") push(x, k, k);
        else if (x) push(x.url, x.title || k, k);
      });
    });
    return out;
  }

  return {
    ARRAY_FIELDS: ARRAY_FIELDS,
    PREFER_NONEMPTY: PREFER_NONEMPTY,
    RECRUITMENT_DOCS: RECRUITMENT_DOCS,
    STAGE_RANK: STAGE_RANK,
    STAGES: STAGES,
    applyIngestOnto: applyIngestOnto,
    asString: asString,
    classifyGroup: classifyGroup,
    emailKey: emailKey,
    emailsCompatible: emailsCompatible,
    extraLinks: extraLinks,
    findIngestMatch: findIngestMatch,
    furthestStage: furthestStage,
    groupApplicants: groupApplicants,
    incomingAsApplicant: incomingAsApplicant,
    ingestMatchedBy: ingestMatchedBy,
    mergeApplicantRecords: mergeApplicantRecords,
    mergeDocs: mergeDocs,
    mergeNoteText: mergeNoteText,
    nameKey: nameKey,
    phoneKey: phoneKey,
    pickKeeper: pickKeeper,
    recruitmentDocs: recruitmentDocs,
    rolesCompatible: rolesCompatible,
    seedApplicantDocs: seedApplicantDocs,
    stageRank: stageRank,
    syncResumeDoc: syncResumeDoc,
    uniqueDates: uniqueDates,
  };
});
