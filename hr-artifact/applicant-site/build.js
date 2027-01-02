"use strict";

/* Copies the applicant's page, the staff pages, the slides page and the exam pictures from the HR app into
   dist/, so there is one page to maintain. Only what is listed here goes on
   the applicants' site. */

const fs = require("fs");
const path = require("path");

const from = path.join(__dirname, "..", "public");
const to = path.join(__dirname, "dist");

fs.rmSync(to, { recursive: true, force: true });
fs.mkdirSync(to, { recursive: true });
fs.copyFileSync(path.join(__dirname, "index.html"), path.join(to, "index.html"));
["favicon.svg", "robots.txt", "staff.html", "ask.html", "ask-poster.html", "presentations.html", "slides-room.js", "hr-qr.js", "hr-screen.js", "slides-draw.js", "slides-mark.png", "doc-view.js", "pdfjs-4.10.38.js", "pdfjs-worker-4.10.38.js", "mammoth-1.13.1.js"].forEach(function (f) { fs.copyFileSync(path.join(from, f), path.join(to, f)); });
fs.cpSync(path.join(from, "exam-art"), path.join(to, "exam-art"), { recursive: true });

/* The same page, calling this site's own address for a function. */
function passOn(file, name) {
  const parts = fs.readFileSync(path.join(from, file), "utf8").split('"/.netlify/functions/' + name + '"');
  if (parts.length !== 2) throw new Error(file + " no longer calls /.netlify/functions/" + name + " in one place.");
  fs.writeFileSync(path.join(to, file), parts.join('"/api/' + name + '"'));
}
passOn("hire.html", "hire");
passOn("present.html", "slides");
passOn("desk.html", "desk");
passOn("committee.html", "committee");

/* The staff page links to the message desk only when the desk's page is there. */
if (fs.existsSync(path.join(from, "desk.html"))) {
  const parts = fs.readFileSync(path.join(from, "staff.html"), "utf8").split("var DESK = false;");
  if (parts.length !== 2) throw new Error("staff.html no longer has its message desk switch.");
  fs.writeFileSync(path.join(to, "staff.html"), parts.join("var DESK = true;"));
}

/* The same addresses again as _redirects: an uploaded release has gone live
   with only the first two rules of netlify.toml (2026-12-30). */
const rules = fs.readFileSync(path.join(__dirname, "netlify.toml"), "utf8").split("[[redirects]]").slice(1).map(function (r) {
  const v = function (k) { return (r.match(new RegExp("^\\s*" + k + " = \"?([^\"\\n]+)", "m")) || [])[1] || ""; };
  return [v("from"), v("to"), v("status") + (v("force") === "true" ? "!" : "")].join(" ");
});
fs.writeFileSync(path.join(to, "_redirects"), rules.join("\n") + "\n");
