"use strict";

/**
 * The exams that come with the site (2027-01-02): three IQ tests and one exam
 * for each of fifteen jobs. Made by scripts/exam-bank/build.js.
 *
 * They are added to the exam bank (docs, collection exams) one time by
 * themselves, because HR edits them there. meta/examBank keeps which ones were
 * added, so an exam HR changed or deleted is never put back.
 * The answer keys are in exam-bank.json: never move it to public/.
 */

const supabase = require("./supabase");
const BANK = require("./exam-bank.json");
const DOCS = "/rest/v1/docs";
let sure = false;

const live = {
  async added() { const r = await supabase.getDoc("meta", "examBank"); return (r && r.data && r.data.ids) || []; },
  async add(x) { await supabase.rest({ method: "POST", path: DOCS, query: "on_conflict=collection,id", prefer: "resolution=ignore-duplicates,return=minimal", body: { collection: "exams", id: x.id, data: x } }); },
  async mark(ids) { await supabase.setDoc("meta", "examBank", { ids: ids }); },
};
/* True when something was added. Never stops the page that asked. */
async function ensure(store) {
  if (!store && sure) return false;
  const db = store || live;
  try {
    const had = await db.added(), more = BANK.filter(function (x) { return had.indexOf(x.id) < 0; });
    for (const x of more) await db.add(x);
    if (more.length) await db.mark(had.concat(more.map(function (x) { return x.id; })));
    if (!store) sure = true;
    return more.length > 0;
  } catch (e) { console.error("exam bank: " + (e && e.message)); return false; }
}

module.exports = { BANK, ensure };
