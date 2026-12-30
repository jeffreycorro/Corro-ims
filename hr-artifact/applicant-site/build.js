"use strict";

/* Copies the applicant's page and the exam pictures from the HR app into
   dist/, so there is one page to maintain. Only what is listed here goes on
   the applicants' site. */

const fs = require("fs");
const path = require("path");

const from = path.join(__dirname, "..", "public");
const to = path.join(__dirname, "dist");

fs.rmSync(to, { recursive: true, force: true });
fs.mkdirSync(to, { recursive: true });
fs.copyFileSync(path.join(__dirname, "index.html"), path.join(to, "index.html"));
["favicon.svg", "robots.txt"].forEach(function (f) { fs.copyFileSync(path.join(from, f), path.join(to, f)); });
fs.cpSync(path.join(from, "exam-art"), path.join(to, "exam-art"), { recursive: true });

const page = fs.readFileSync(path.join(from, "hire.html"), "utf8");
const parts = page.split('"/.netlify/functions/hire"');
if (parts.length !== 2) throw new Error("hire.html no longer calls /.netlify/functions/hire in one place.");
fs.writeFileSync(path.join(to, "hire.html"), parts.join('"/api/hire"'));
