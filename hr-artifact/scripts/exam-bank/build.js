"use strict";
/**
 * Writes netlify/lib/exam-bank.json and the pattern pictures in
 * public/exam-art from the text files here (2027-01-02). Run: node scripts/exam-bank/build.js
 *
 * In the text files a question is: difficulty 1 to 3 | question | right answer
 * | three wrong ones. The place of the right answer is set here, evenly over A
 * to D, and the same on each run. W is a typed case: points | question | what a
 * good answer has. # starts a skill: name | what it shows | question for the
 * interview | training.
 */
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const HERE = __dirname, ROOT = path.join(HERE, "..", ".."), ART = path.join(ROOT, "public", "exam-art");

/* A to D in equal numbers, in an order that depends only on the exam. */
function placer(seed) {
  let n = 0, bag = [];
  return function () {
    if (!bag.length) bag = [0, 1, 2, 3].sort(function (a, b) { const h = (x) => crypto.createHash("md5").update(seed + n + ":" + x).digest("hex"); return h(a) < h(b) ? -1 : 1; });
    n += 1;
    return bag.pop();
  };
}
function item(area, d, q, right, wrong, place) {
  const opts = wrong.slice();
  opts.splice(place, 0, right);
  return { q: q, opts: opts, a: place, c: area, d: d };
}
function lines(f) { return fs.readFileSync(path.join(HERE, f), "utf8").split("\n").map((l) => l.trim()).filter(Boolean); }
function num(n) { return n.toLocaleString("en-US"); }

/* ---- number questions: the answers are worked out here ---- */
const SETS = [
  { s: [3, 4], g: [2, 3], alt: [5, 12], sq: 2, pct: [240, 15], rate: [6, 10, 4], ratio: [3, 5, 40], avg: [72, 78, 84, 80], trip: [150, 50, 30] },
  { s: [7, 6], g: [3, 2], alt: [8, 20], sq: 3, pct: [360, 15], rate: [8, 9, 6], ratio: [2, 7, 45], avg: [65, 75, 82, 76], trip: [180, 60, 40] },
  { s: [5, 8], g: [4, 2], alt: [6, 17], sq: 4, pct: [480, 15], rate: [5, 12, 4], ratio: [4, 7, 55], avg: [68, 74, 86, 78], trip: [200, 50, 20] },
];
function numbers(v) {
  const out = [], add = function (d, q, right, wrong) { out.push([d, q, String(right), wrong.map(String)]); };
  const s = [0, 1, 2, 3].map((i) => v.s[0] + i * v.s[1]), sn = v.s[0] + 4 * v.s[1];
  add(1, "What comes next? " + s.join(", ") + ", ___", sn, [sn + 1, sn - 2, sn + v.s[1]]);
  const g = [v.g[0]]; for (let i = 0; i < 3; i += 1) g.push(g[i] * v.g[1]); const gn = g[3] * v.g[1];
  add(1, "What comes next? " + g.join(", ") + ", ___", gn, [gn + v.g[1], gn - g[1], g[3] * 2 + v.g[0] + 1 === gn ? gn + 9 : g[3] * 2 + v.g[0] + 1]);
  const a = [v.alt[0], v.alt[1], v.alt[0] + 3, v.alt[1] - 2, v.alt[0] + 6, v.alt[1] - 4], an = v.alt[0] + 9;
  add(2, "What comes next? " + a.join(", ") + ", ___", an, [v.alt[1] - 6, an + 1, an - 2]);
  const q = [0, 1, 2, 3].map((i) => (v.sq + i) * (v.sq + i) + 1), qn = (v.sq + 4) * (v.sq + 4) + 1;
  add(3, "What comes next? " + q.join(", ") + ", ___", qn, [qn - 1, qn - 2, qn + 3]);
  const p = v.pct[0] * v.pct[1] / 100;
  add(2, "What is " + v.pct[1] + "% of " + v.pct[0] + "?", p, [p + 6, p - 6, p * 2]);
  const r = v.rate[0] * v.rate[1] / v.rate[2];
  add(2, v.rate[0] + " workers finish a job in " + v.rate[1] + " days. How many days do " + v.rate[2] + " workers need at the same rate?", r, [v.rate[1], Math.round(v.rate[1] * v.rate[2] / v.rate[0]), r + 3]);
  const t = v.ratio[2] / (v.ratio[0] + v.ratio[1]) * v.ratio[1];
  add(2, "Cement and sand are mixed " + v.ratio[0] + " to " + v.ratio[1] + ". The mix is " + v.ratio[2] + " boxes in all. How many boxes are sand?", t, [v.ratio[2] - t, t + 5, t - 3]);
  const m = v.avg[3] * 4 - v.avg[0] - v.avg[1] - v.avg[2];
  add(3, "Three scores are " + v.avg.slice(0, 3).join(", ") + ". What must the fourth score be so that the average is " + v.avg[3] + "?", m, [v.avg[3], m - 4, m + 4]);
  const h = v.trip[0] / v.trip[1] + v.trip[0] / v.trip[2], avg = 2 * v.trip[0] / h;
  /* out at one speed, back at another: not the middle of the two speeds */
  add(3, "A truck drives " + v.trip[0] + " km at " + v.trip[1] + " km per hour and returns on the same road at " + v.trip[2] + " km per hour. How long is the driving in all?", (Math.round(h * 100) / 100) + " hours", [(h - 1) + " hours", (h + 1.5) + " hours", (Math.round(2 * v.trip[0] / ((v.trip[1] + v.trip[2]) / 2) * 100) / 100) + " hours"]);
  if (!(avg > 0)) throw new Error("trip");
  return out.filter((x, i) => i !== 1); /* eight of them, like the other skills */
}

/* ---- pattern pictures ---- */
const C = 84, INK = "#1d2430";
function dot(x, y, r) { return '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + INK + '"/>'; }
function poly(n, x, y, r, fill, turn) {
  if (n === 0) return '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + fill + '" stroke="' + INK + '" stroke-width="3"/>';
  const pts = []; for (let i = 0; i < n; i += 1) { const t = (turn || 0) * Math.PI / 180 - Math.PI / 2 + i * 2 * Math.PI / n + (n === 4 ? Math.PI / 4 : 0); pts.push((x + r * Math.cos(t)).toFixed(1) + "," + (y + r * Math.sin(t)).toFixed(1)); }
  return '<polygon points="' + pts.join(" ") + '" fill="' + fill + '" stroke="' + INK + '" stroke-width="3" stroke-linejoin="round"/>';
}
function seg(x1, y1, x2, y2) { return '<path d="M' + x1 + " " + y1 + "L" + x2 + " " + y2 + '" stroke="' + INK + '" stroke-width="4" stroke-linecap="round"/>'; }
const mod = (a, n) => ((a % n) + n) % n;
/* Each figure is a value and a way to draw it in an 84 by 84 box. */
const DRAW = {
  arrow: (t) => '<g transform="rotate(' + t * 45 + ' 42 42)">' + seg(42, 66, 42, 18) + seg(42, 18, 30, 32) + seg(42, 18, 54, 32) + "</g>",
  dots: (n) => { let s = ""; for (let i = 0; i < n; i += 1) s += dot(18 + (i % 3) * 24, 18 + Math.floor(i / 3) * 24, 8); return s; },
  shape: (v) => poly([0, 3, 4, 5, 6][v[0]], 42, 42, 27, ["#fff", "#9aa5b5", INK][v[1]], 0),
  lines: (m) => [[14, 14, 70, 70], [70, 14, 14, 70], [42, 10, 42, 74], [10, 42, 74, 42]].map((s, i) => (m >> i) & 1 ? seg.apply(null, s) : "").join(""),
  corner: (v) => '<rect x="10" y="10" width="64" height="64" fill="#fff" stroke="' + INK + '" stroke-width="3"/>' + (function () { const p = [[24, 24], [60, 24], [60, 60], [24, 60]], a = p[mod(v[0], 4)], b = p[mod(v[1], 4)]; return '<circle cx="' + b[0] + '" cy="' + b[1] + '" r="9" fill="#fff" stroke="' + INK + '" stroke-width="3"/>' + dot(a[0], a[1], 9); })(),
  sides: (v) => poly(v[0], 42, 42, 12 + v[1] * 8, "#fff", 0),
  nest: (v) => poly([0, 3, 4, 5][v[0]], 42, 42, 32, "#fff", 0) + poly([0, 3, 4, 5][v[1]], 42, 42, 12, INK, 0),
  flag: (v) => '<g transform="rotate(' + v[0] * 90 + ' 42 42)' + (v[1] ? " translate(84 0) scale(-1 1)" : "") + '">' + seg(30, 70, 30, 14) + '<path d="M30 14H62V38H30Z" fill="' + INK + '"/>' + dot(54, 60, 7) + "</g>",
};
function cell(kind, v, x, y, frame) { return '<g transform="translate(' + x + " " + y + ')">' + (frame ? '<rect width="84" height="84" fill="#fff" stroke="#b8c1cd"/>' : "") + (v === "?" ? '<text x="42" y="58" font-size="46" font-family="Arial,sans-serif" font-weight="700" text-anchor="middle" fill="' + INK + '">?</text>' : DRAW[kind](v)) + "</g>"; }
function label(t, x, y) { return '<text x="' + x + '" y="' + y + '" font-size="20" font-family="Arial,sans-serif" font-weight="700" text-anchor="middle" fill="' + INK + '">' + t + "</text>"; }
function svg(w, h, s) { return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + " " + h + '" width="' + w + '" height="' + h + '"><rect width="' + w + '" height="' + h + '" fill="#fff"/>' + s + "</svg>\n"; }
/* rows of cells on top, the four choices below */
function picture(kind, rows, opts) {
  const W = 5 * C + 20, cols = rows[0].length, left = (W - cols * C) / 2;
  let s = rows.map((r, y) => r.map((v, x) => cell(kind, v, left + x * C, 10 + y * C, true)).join("")).join("");
  const top = 10 + rows.length * C + 26;
  s += opts.map((v, i) => cell(kind, v, 28 + i * (C + 16), top, true) + label("ABCD"[i], 28 + i * (C + 16) + 42, top + C + 24)).join("");
  return svg(W, top + C + 34, s);
}
function grid(f) { const g = [0, 1, 2].map((r) => [0, 1, 2].map((c) => f(r, c))), right = g[2][2]; g[2][2] = "?"; return [g, right]; }
function row(f, n) { return [[[...Array(n).keys()].map(f).concat(["?"])], f(n)]; }
const Q = { grid: "Which choice, A to D, belongs in the empty box?", row: "Which choice, A to D, comes next?", odd: "Three figures are the same figure, only turned. Which one is different?" };
function patterns(k) {
  /* the third box keeps the lines that are in only one of the first two */
  const lg = [[[3, 6], [5, 12], [9, 3]], [[6, 5], [10, 3], [12, 6]], [[7, 5], [3, 10], [11, 6]]][k].map((v) => [v[0], v[1], v[0] ^ v[1]]);
  const P = [[1, 2], [3, 1], [1, 3]][k];
  const out = [];
  let g = k === 0 ? row((i) => mod(i * 2, 8), 4) : k === 1 ? row((i) => mod(1 - i, 8), 4) : row((i) => mod(i * 3, 8), 4);
  out.push([1, "arrow", "row", g, [1, 4, 6].map((d) => mod(g[1] + d, 8))]);
  g = grid((r, c) => [r + c + 1 + (k === 1 ? r : 0), 2 * r + c + 1, 3 * (r + 1) - c][[0, 1, 2][k]]);
  out.push([1, "dots", "grid", g, [g[1] + 1, g[1] - 1, g[1] + 2]]);
  g = grid((r, c) => [[1, 2, 0][mod(r + c * P[0], 3)] + (k === 2 ? 1 : 0), mod(r * P[1] + c * 2 + k, 3)]);
  out.push([2, "shape", "grid", g, [[g[1][0], mod(g[1][1] + 1, 3)], [mod(g[1][0] + 1, 5), g[1][1]], [mod(g[1][0] + 2, 5), mod(g[1][1] + 2, 3)]]]);
  g = k === 1 ? row((i) => [i, 2 - i], 4) : k === 0 ? row((i) => [i, i * 2 + 1], 4) : row((i) => [-i, i * 2 + 1], 4);
  out.push([2, "corner", "row", g, null]);
  g = grid((r, c) => k === 0 ? [3 + c, 1 + r] : k === 1 ? [3 + r, 2.6 - c * 0.8] : [5 - c + r, 1 + c]);
  out.push([2, "sides", "grid", g, [[g[1][0], g[1][1] > 2 ? g[1][1] - 1 : g[1][1] + 1], [g[1][0] + 1, g[1][1]], [g[1][0] === 3 ? 6 : g[1][0] - 1, g[1][1]]]]);
  g = grid((r, c) => [mod(r + c + k, 4), mod(r * 2 + c * (k === 1 ? 1 : 3) + 1, 4)]);
  out.push([3, "nest", "grid", g, [[g[1][1] === g[1][0] ? mod(g[1][0] + 2, 4) : g[1][1], g[1][1] === g[1][0] ? g[1][1] : g[1][0]], [g[1][0], mod(g[1][1] + 1, 4)], [mod(g[1][0] + 1, 4), g[1][1]]]]);
  const lr = lg[2][2]; lg[2][2] = "?";
  out.push([3, "lines", "grid", [lg, lr], [lg[2][0] | lg[2][1], lg[2][0] & lg[2][1], k === 2 ? lg[2][0] : 15 ^ lr]]);
  out.push([3, "flag", "odd", [null, [k + 1, 1]], [[mod(k, 4), 0], [mod(k + 1, 4), 0], [mod(k + 3, 4), 0]]]);
  return out;
}

const IQ_ABOUT = {
  "Numbers": ["Works with figures, rates and percentages", "Give a quick estimate to do out loud, such as the cost of 35 bags at ₱240.", "Short daily number practice, and always with a calculator check at first"],
  "Logic": ["Follows rules and draws the right conclusion", "Ask them to explain, step by step, how they solved a problem at their last work.", "Give clear written steps first, then let them plan small tasks alone"],
  "Patterns": ["Sees how new things work without being told", "Show a form or screen they have never seen. Ask them to explain what it does.", "Teach new tools by showing once and letting them repeat"],
  "Words and reading": ["Understands written instructions and explains clearly", "Give a short memo to read. Ask them to say it in their own words.", "Repeat instructions back, and keep messages short"],
  "Checking details": ["Catches small mistakes before they cost money", "Hand over a voucher or list with two errors and ask what they see.", "A second person checks their work for the first month"],
};
function about(o) { const r = {}; Object.keys(o).forEach((k) => { r[k] = { use: o[k][0], ask: o[k][1], train: o[k][2] }; }); return r; }

function iqTests() {
  const text = [[], [], []]; let n = -1, area = "";
  lines("iq-text.txt").forEach((l) => { if (l[0] === "@") n = +l.slice(1) - 1; else if (l[0] === "#") area = l.slice(1).trim(); else { const p = l.split("|"); if (p.length !== 6) throw new Error("iq: " + l); text[n].push([area, +p[0], p[1], p[2], p.slice(3)]); } });
  return text.map((rows, k) => {
    const place = placer("iq" + k), items = [];
    numbers(SETS[k]).forEach((x) => items.push(item("Numbers", x[0], x[1], x[2], x[3], place())));
    rows.filter((r) => r[0] === "Logic").forEach((r) => items.push(item(r[0], r[1], r[2], r[3], r[4], place())));
    patterns(k).forEach((x, i) => {
      const at = place(), right = x[3][1];
      let wrong = x[4];
      if (x[1] === "corner") wrong = [[right[0] + 1, right[1]], [right[0], right[1] + 1], [right[0] + 2, right[1] + 2]].map((v) => [mod(v[0], 4), mod(v[1], 4)]);
      const opts = wrong.slice(); opts.splice(at, 0, right);
      const same = new Set(opts.map((v) => DRAW[x[1]](v)));
      if (same.size !== 4) throw new Error("pattern " + (k + 1) + "." + (i + 1) + " has two equal choices");
      const name = "iq-" + (k + 1) + "-" + (i + 1) + ".svg";
      fs.writeFileSync(path.join(ART, name), x[2] === "odd" ? svg(404, 128, opts.map((v, j) => cell(x[1], v, 10 + j * 100, 10, true) + label("ABCD"[j], 52 + j * 100, 118)).join("")) : picture(x[1], x[3][0], opts));
      items.push({ q: Q[x[2]], opts: ["A", "B", "C", "D"], a: at, c: "Patterns", d: x[0], img: "exam-art/" + name });
    });
    rows.filter((r) => r[0] !== "Logic").forEach((r) => items.push(item(r[0], r[1], r[2], r[3], r[4], place())));
    return { id: "ccdx_iq_" + (k + 1), kind: "exam", set: "reason", title: "IQ Test " + (k + 1) + ": thinking skills", dept: "All", timeMin: 50, passing: Math.ceil(items.length * 0.6), maxScore: items.length, shuffle: true, gate: false,
      notes: "Numbers, logic, picture patterns, reading and checking. IQ Tests 1, 2 and 3 are built alike, so a retake can use another one. The score shows thinking skills for work. It is not an IQ number.", about: about(IQ_ABOUT), items: items, written: [] };
  });
}

function jobExams() {
  const all = []; let x = null, area = "", place = null;
  ["jobs-1.txt", "jobs-2.txt", "jobs-3.txt"].forEach((f) => lines(f).forEach((l) => {
    const p = l.replace(/^[@#]\s*/, "").split("|").map((s) => s.trim());
    if (l[0] === "@") { place = placer(p[0]); x = { id: p[0], kind: "exam", set: "job", title: p[1], dept: p[2], timeMin: +p[3], iq: p[4] === "1", fits: p[5].split(";"), shuffle: true, gate: false, notes: "Made for this job. The result shows each skill, what to ask in the interview and what to train.", about: {}, items: [], written: [] }; all.push(x); return; }
    if (l[0] === "#") { if (p.length !== 4) throw new Error(l); area = p[0]; x.about[area] = { use: p[1], ask: p[2], train: p[3] }; return; }
    if (p[0] === "W") { x.written.push({ q: p[2], pts: +p[1], model: p[3] }); return; }
    if (p.length !== 6) throw new Error("wrong number of parts: " + l);
    x.items.push(item(area, +p[0], p[1], p[2], p.slice(3), place()));
  }));
  all.forEach((e) => { e.maxScore = e.items.length + e.written.reduce((s, w) => s + w.pts, 0); e.passing = Math.ceil(e.maxScore * 0.6); });
  return all;
}

const bank = iqTests().concat(jobExams());
bank.forEach((e) => e.items.forEach((it) => { if (new Set(it.opts).size !== it.opts.length) throw new Error(e.id + " has a repeated choice: " + it.q + " " + it.opts); }));
fs.writeFileSync(path.join(ROOT, "netlify", "lib", "exam-bank.json"), "[\n" + bank.map((e) => JSON.stringify(e)).join(",\n") + "\n]\n");
let longest = 0, total = 0;
bank.forEach((e) => { const at = [0, 0, 0, 0]; let lo = 0; e.items.forEach((i) => { at[i.a] += 1; if (i.opts.every((o, k) => k === i.a || o.length < i.opts[i.a].length)) lo += 1; }); if (e.set === "job") { longest += lo; total += e.items.length; } console.log(e.id, e.items.length, "max", e.maxScore, "pass", e.passing, "A-D", at.join("/"), "right is longest", lo); });
console.log(bank.length, "exams;", num(longest), "of", total);
