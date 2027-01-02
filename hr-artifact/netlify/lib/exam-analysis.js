"use strict";

/**
 * What an exam says beyond its score (2027-01-02).
 *
 * Jeffrey, 2 Jan 2027: "make the exams targetted and lets have a more
 * comprehensive result aside from the score. a comprehensive inital analysus".
 *
 * Worked out from the stored answers, so the same paper always gives the same
 * analysis and nothing is sent to an AI. The AI comment (hire-review.js) reads
 * it after. It describes what was answered; it never says to hire or not.
 * There is no IQ number: nobody has set norms for these tests.
 */

const CARE = /judgment|honesty/i;
const LEVELS = [[80, "Strong"], [60, "Good"], [40, "Fair"], [0, "Weak"]];

function str(v) { return v == null ? "" : String(v); }
function pct(n, of) { return of ? Math.round(n / of * 100) : 0; }
function levelOf(p) { return LEVELS.filter(function (l) { return p >= l[0]; })[0][1]; }
function names(list) { return list.length < 2 ? list.join("") : list.slice(0, -1).join(", ") + " and " + list[list.length - 1]; }
function isReason(set, title) { return set === "reason" || (!set && /\bIQ\b|aptitude/i.test(str(title))); }

/* null when the paper is not a finished exam with questions to choose from. */
function analyse(row) {
  const p = (row && row.payload) || {}, r = (row && row.result) || {}, items = p.items || [];
  if (!row || row.kind !== "exam" || row.status !== "Done" || (!items.length && !(r.written || []).length)) return null;
  const given = r.answers || {}, about = p.about || {}, by = {}, order = [], hard = { 1: [0, 0], 2: [0, 0], 3: [0, 0] };
  const missed = [];
  let blank = 0, right = 0;
  items.forEach(function (it, i) {
    if (!by[it.c]) { by[it.c] = { name: it.c, right: 0, total: 0 }; order.push(it.c); }
    const ok = given[i] === it.a, none = given[i] == null;
    by[it.c].total += 1;
    if (hard[it.d]) hard[it.d][1] += 1;
    if (ok) { right += 1; by[it.c].right += 1; if (hard[it.d]) hard[it.d][0] += 1; return; }
    if (none) blank += 1;
    missed.push({ c: it.c, d: it.d || 0, q: it.q, said: none ? "" : it.opts[given[i]], right: it.opts[it.a], pic: !!it.img });
  });
  const areas = order.map(function (k) {
    const a = by[k], g = about[k] || {}, v = pct(a.right, a.total);
    return { name: k, right: a.right, total: a.total, pct: v, level: levelOf(v), use: str(g.use), ask: str(g.ask), train: str(g.train) };
  });
  const typed = (r.written || []), waiting = r.score == null;
  if (typed.length && !waiting) {
    const got = typed.reduce(function (s, w) { return s + (w.mark || 0); }, 0), max = typed.reduce(function (s, w) { return s + w.pts; }, 0), v = pct(got, max);
    areas.push({ name: "Typed answers", right: got, total: max, pct: v, level: levelOf(v), use: "Explains a plan in their own words", ask: "", train: "" });
  }
  const whole = waiting ? pct(right, items.length) : pct(r.score, r.max), pass = waiting || r.passing == null ? null : r.score >= r.passing;
  const reason = isReason(p.set, p.examTitle || row.title), kind = reason ? "reason" : "job";
  const ranked = areas.slice().sort(function (x, y) { return y.pct - x.pct; });
  const best = ranked.filter(function (a) { return a.pct >= 60; }).slice(0, 2), low = ranked.filter(function (a) { return a.pct < 60; }).reverse();

  const headline = (waiting && !items.length ? "HR has to mark the typed answers first."
    : whole >= 80 ? (reason ? "Strong thinking skills for office and technical work." : "Knows this work well.")
    : whole >= 60 ? (reason ? "Good thinking skills, with some areas to check." : "Knows the basics of this work, with some gaps.")
    : whole >= 40 ? (reason ? "Fair thinking skills. May need clear steps and more time to learn." : "Knows part of this work. Would need training and close guidance.")
    : (reason ? "Low result. May find new or complex tasks hard without close help." : "Does not show enough knowledge of this work yet."))
    + (best.length ? " Best in " + names(best.map(function (a) { return a.name.toLowerCase(); })) + "." : "") + (low.length ? " Weakest in " + names(low.slice(0, 2).map(function (a) { return a.name.toLowerCase(); })) + "." : "");

  const watch = [], how = [];
  areas.forEach(function (a) {
    if (CARE.test(a.name) && a.right < a.total) watch.push("Missed " + (a.total - a.right) + " of " + a.total + " questions on " + a.name.toLowerCase() + ". Read these answers and ask about them, whatever the total score is.");
  });
  const e = hard[1], h = hard[3];
  if (e[1] >= 4 && h[1] >= 3) {
    const ep = pct(e[0], e[1]), hp = pct(h[0], h[1]);
    if (e[1] - e[0] >= 3 && hp >= 50) watch.push("Missed " + (e[1] - e[0]) + " easy questions but got harder ones right. This often means hurry or carelessness, not lack of skill.");
    else if (ep >= 80 && hp < 35) how.push("Does well on easy questions (" + e[0] + " of " + e[1] + ") but not on hard ones (" + h[0] + " of " + h[1] + ").");
    else if (hp >= 65) how.push("Handles hard questions well (" + h[0] + " of " + h[1] + " right).");
  }
  if (r.timedOut) how.push("Ran out of time" + (blank ? " with " + blank + " question" + (blank === 1 ? "" : "s") + " not answered" : "") + ". The score may be lower than the skill.");
  else if (blank) how.push("Left " + blank + " question" + (blank === 1 ? "" : "s") + " blank although there was time left.");
  const used = p.minutes ? r.minutes / p.minutes : 1, answered = items.length - blank;
  if (!r.timedOut && p.minutes && items.length >= 10) {
    if (used < 0.3 && whole < 60) watch.push("Finished in " + r.minutes + " of " + p.minutes + " minutes with a low score. They may have guessed or hurried. Ask how they took the test.");
    else if (used < 0.3 && whole >= 85) watch.push("Very high score in only " + r.minutes + " of " + p.minutes + " minutes. Ask them to explain two answers, to be sure that the work is their own.");
    else if (used < 0.6 && whole >= 75) how.push("Worked quickly and correctly: " + r.minutes + " of " + p.minutes + " minutes.");
    else how.push("Used " + r.minutes + " of " + p.minutes + " minutes.");
  }
  if (answered >= 10 && pct(right, answered) <= 32) watch.push("The score is close to what guessing gives.");
  if (r.via && r.via !== "in person" && r.via !== "staff site") how.push("Taken on their own link, so nobody saw who answered or if they had help. A short question in person can confirm it.");
  if (waiting && typed.length) how.push("The typed answers are not marked yet. This analysis uses only the questions with choices.");

  const ask = low.concat(ranked.filter(function (a) { return CARE.test(a.name) && a.pct >= 60; })).filter(function (a) { return a.ask; }).slice(0, 4).map(function (a) { return { area: a.name, q: a.ask }; });
  return {
    kind: kind, title: str(p.examTitle || row.title), pct: whole, level: levelOf(whole), pass: pass, waiting: waiting, headline: headline, areas: areas,
    strengths: ranked.filter(function (a) { return a.pct >= 80; }).slice(0, 3).map(function (a) { return a.name + ": " + a.right + " of " + a.total + (a.use ? ". " + a.use + "." : "."); }),
    gaps: low.slice(0, 4).map(function (a) { return a.name + ": " + a.right + " of " + a.total + "." + (a.use ? " This skill: " + a.use.charAt(0).toLowerCase() + a.use.slice(1).replace(/\.$/, "") + "." : ""); }),
    watch: watch, how: how, ask: ask, train: low.filter(function (a) { return a.train; }).slice(0, 3).map(function (a) { return { area: a.name, t: a.train.replace(/\.?$/, ".") }; }), missed: missed,
  };
}

/* The newest thinking test and the newest job exam, read side by side. */
function together(list) {
  const of = function (k) { return list.filter(function (x) { return x && x.kind === k; })[0]; }, t = of("reason"), j = of("job");
  if (!t && !j) return "";
  if (!j) return "Only the thinking test is done. It does not show if the person knows this job.";
  if (!t) return "Only the job exam is done. It does not show how fast the person learns new things.";
  const a = t.pct >= 60, b = j.pct >= 60;
  return (a && b ? (j.pct >= 80 ? "Thinks well and already knows the work." : "Thinks well and knows the basics of the work.") : a ? "Thinks well but does not know this work enough yet. Could grow with training, if there is time for it."
    : b ? "Knows the work, but finds new problems harder. Gives the best results with clear steps and a familiar routine." : "Low in both thinking skills and knowledge of the work. Check the reason in the interview before you go further.")
    + " Thinking " + t.pct + "%, job " + j.pct + "%" + (j.waiting ? " before the typed answer is marked" : "") + ".";
}

/* For the AI comment: the analysis in lines, with the wrong answers of a job exam. */
function linesFor(x) {
  return ["  Reading: " + x.headline].concat(x.watch.map(function (w) { return "  Watch: " + w; }), x.how.map(function (w) { return "  How they took it: " + w; }),
    x.kind === "job" ? x.missed.filter(function (m) { return !m.pic; }).slice(0, 15).map(function (m) { return "  Missed (" + m.c + "): " + m.q + " They chose: " + (m.said || "nothing") + ". Right: " + m.right; }) : []);
}

module.exports = { analyse, isReason, linesFor, together };
