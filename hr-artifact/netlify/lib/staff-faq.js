"use strict";

/**
 * Questions and answers on the staff site (2027-01-02), /staff#answers.
 *
 * Jeffrey, 2 Jan 2027: "for staff to login or check anytime ? FAQs also or
 * anything under the sun".
 *
 * BUILT is how our own pages work, and what the law sets. Company rules that
 * are still open (the papers disagree, or nobody decided) are in GAPS: HR sees
 * them as questions to answer, and staff do not see them until HR does.
 * What HR writes is in docs meta/staffFaq {items: {id: {...}}}. An entry with
 * the id of a built-in answer or a gap takes its place; `off` hides it.
 */

const FAQ_DOC = "staffFaq";
const MAX_ITEMS = 300;
const GROUPS = Object.freeze([
  { id: "start", t: "Signing in and this page" },
  { id: "time", t: "Time in, time out and overtime" },
  { id: "leave", t: "Leave" },
  { id: "pay", t: "Pay, payslip and 13th month" },
  { id: "ca", t: "Cash advance" },
  { id: "papers", t: "My records and certificates" },
  { id: "safety", t: "Safety" },
  { id: "concern", t: "Concerns and help" },
  { id: "leaving", t: "Leaving the company" },
  { id: "portal", t: "The office portal" },
  { id: "other", t: "Other questions" },
]);

/* q question, c the same in Cebuano, a answer, k more words people search with,
   to [address, button]. */
const BUILT = Object.freeze([
  { id: "pin-forgot", g: "start", q: "I forgot my PIN.", c: "Nakalimot ko sa akong PIN.", a: "Ask HR for a new sign-in card. Scan its QR code and choose a new PIN. Nobody can see your old PIN, not even HR.", k: "password login card" },
  { id: "pin-first", g: "start", q: "How do I sign in the first time?", c: "Unsaon pag-sign in sa unang higayon?", a: "HR gives you a card with your own QR code. Scan it with your phone camera and choose a PIN of 6 numbers. The card works one time only and for 30 days.\nAfter that, sign in with your employee number and your PIN.", k: "login password" },
  { id: "pin-lock", g: "start", q: "It says too many tries.", a: "Wait 15 minutes, then try again. If you are not sure of your PIN, ask HR for a new card.", k: "locked pin login" },
  { id: "anytime", g: "start", q: "Can I open this page at home or at night?", c: "Pwede ba ablihan bisan asa ug bisan kanus-a?", a: "Yes. It opens any time, on any phone or computer with internet. Sign out after you use a shared phone or computer.", k: "anytime weekend" },
  { id: "read-again", g: "start", q: "Can I read a document again after I signed it?", a: "Yes. It stays under Documents on this page. Press Open.", k: "handbook training policy" },

  { id: "clock-how", g: "time", q: "How do I record my time in and time out?", c: "Unsaon pag-time in ug time out?", a: "Scan the time in and time out QR at your post. Pick your name, take the photo, and tap Time in or Time out. Allow the camera and the location when the phone asks.\nRecord only your own time.", k: "attendance clock dtr punch", to: ["https://corcondev-hr.netlify.app/clock", "Open time in and out"] },
  { id: "clock-signal", g: "time", q: "There is no signal at my site. Can I still time in?", c: "Walay signal sa site. Maka-time in ba gihapon?", a: "Yes, if you opened the time in page on that phone before, where there was signal. Best is to add the page to your Home Screen.\nYour time is saved on the phone and sent by itself when the signal is back. The time of your picture is what counts.", k: "internet offline" },
  { id: "clock-forgot", g: "time", q: "I forgot to time in or time out.", c: "Nakalimot ko og time in o time out.", a: "Send a request to HR and choose \"Correct my time or attendance\". Write the date, the right time, and who can confirm it. Do it the same day or the next working day.", k: "attendance correction missing punch", to: ["#new=other", "Send a request"] },
  { id: "ot-how", g: "time", q: "How do I record overtime?", c: "Unsaon pag-record sa overtime?", a: "Tap Time out first, then OT in. When you finish, tap OT out. Your supervisor must approve the overtime before you work it.", k: "ot approval" },

  { id: "leave-file", g: "leave", q: "How do I file a leave?", c: "Unsaon pag-file og leave?", a: "On this page open Requests, then Leave. Choose the kind and the days, write the reason, and sign with your finger. HR checks it, then it goes for approval.\nWait until it says Approved before you go on a planned leave.", k: "vacation sick absent", to: ["#new=leave", "File a leave"] },
  { id: "leave-where", g: "leave", q: "Is my leave approved already?", c: "Approved na ba akong leave?", a: "Open Requests. Each one shows where it is: Sent, HR is checking it, Waiting for final approval, or Approved.", k: "status", to: ["#requests", "Open my requests"] },
  { id: "leave-cancel", g: "leave", q: "How do I cancel or change a leave?", a: "If HR has not opened it yet, press Cancel beside it under Requests, then file a new one. If HR already opened it, tell HR.", k: "dates", to: ["#requests", "Open my requests"] },
  { id: "leave-sil", g: "leave", q: "How many leave days with pay do I have by law?", c: "Pila ka adlaw ang leave nga bayad?", a: "After one year of service, the Labor Code gives 5 days of Service Incentive Leave with pay each year.\nThe law also gives maternity, paternity, solo parent, VAWC and special leave for women to those who qualify. Ask HR which papers to bring and how many days you have left.", k: "sil vacation sick balance" },
  { id: "leave-paper", g: "leave", q: "I have no phone. How do I file?", a: "Go to HR. You can file and sign on the office iPad.", k: "paper form" },

  { id: "pay-day", g: "pay", q: "When is pay day?", c: "Kanus-a ang sweldo?", a: "Office payroll, twice a month: work from the 28th to the 12th is paid on the 15th, and work from the 13th to the 27th is paid on the 30th.\nSite payroll, every week: work from Thursday to Wednesday is paid on Saturday.", k: "sahod sweldo salary cut-off cutoff" },
  { id: "pay-slip", g: "pay", q: "How do I get a copy of my payslip?", c: "Unsaon pagkuha og kopya sa payslip?", a: "Send a request to HR and choose \"Copy of my payslip\". Say which pay day.", k: "sweldo salary", to: ["#new=other", "Send a request"] },
  { id: "pay-wrong", g: "pay", q: "My pay looks wrong.", c: "Sayop ang akong sweldo.", a: "Check your time in and time out for those days first. Then tell HR, or send a request with the pay day and what you think is missing. HR checks it with Finance.", k: "kulang sahod short deduction", to: ["#new=other", "Send a request"] },
  { id: "pay-13", g: "pay", q: "When do we get the 13th month pay?", c: "Kanus-a ang 13th month?", a: "On or before December 24, as the law says. You get it if you worked at least one month in the year. It is your total basic pay for the year divided by 12.", k: "bonus christmas" },
  { id: "pay-gov", g: "pay", q: "Why is there a deduction for SSS, PhilHealth and Pag-IBIG?", a: "The law requires it. You pay a part and the company pays a part. They give you loans, hospital help and benefits.\nIf a number on your payslip is wrong, tell HR.", k: "bawas contribution" },

  { id: "ca-how", g: "ca", q: "How do I ask for a cash advance?", c: "Unsaon pagpangayo og cash advance?", a: "On this page open Requests, then Cash advance. Type the amount, what it is for and the date you need it, then sign with your finger. HR checks it, then it goes for approval. HR tells you when the money is ready.", k: "utang loan bale vale", to: ["#new=ca", "Ask for a cash advance"] },
  { id: "ca-second", g: "ca", q: "Can I send a second cash advance request?", a: "Not while one is still waiting. HR also looks at any advance you have not settled yet.", k: "utang bale" },
  { id: "ca-receipts", g: "ca", q: "What do I do with the receipts of a work advance?", a: "Keep all of them. Give them to Finance with any money left over. A receipt must show the date, the items and the amount.", k: "liquidation liquidate resibo" },

  { id: "coe", g: "papers", q: "How do I get a Certificate of Employment?", c: "Unsaon pagkuha og COE?", a: "Send a request to HR and choose \"Certificate of Employment\". Say what it is for. By DOLE rule it is given within 3 days of your request.", k: "coe certificate", to: ["#new=other", "Send a request"] },
  { id: "my-details", g: "papers", q: "I moved, changed my number or got married. Who do I tell?", a: "HR. Send a request and choose \"Change my address, phone or contact person\". Tell HR also about a new child or a new emergency contact.", k: "201 address phone civil status", to: ["#new=other", "Send a request"] },
  { id: "gov-number", g: "papers", q: "I have no SSS, PhilHealth, Pag-IBIG or TIN number yet.", a: "You have one number for life in each agency, so check first if you already have one. If you have none, register at sss.gov.ph, philhealth.gov.ph and pagibigfund.gov.ph. For the TIN, ask HR. Give HR the numbers when you have them.", k: "contribution register" },
  { id: "id-gear", g: "papers", q: "I need an ID, a uniform or safety gear.", a: "Send a request to HR and choose \"ID, uniform or safety gear\". Say the size, and what happened to the old one.", k: "ppe helmet shoes vest lost", to: ["#new=other", "Send a request"] },

  { id: "hurt", g: "safety", q: "Somebody is hurt. What do I do?", c: "Naay nasamdan. Unsa akong buhaton?", a: "Call for help first: 911, and the first aider or your engineer. Make the place safe, and do not move a badly hurt person unless there is danger. Then tell your supervisor and the Safety Officer at once. Do not wait to write a report.", k: "accident injury emergency aksidente" },
  { id: "unsafe", g: "safety", q: "The work is not safe. May I stop?", c: "Delikado ang trabaho. Pwede ko mohunong?", a: "Yes. The law lets a worker refuse work when there is an imminent danger. Stop, move away, and tell your supervisor or the Safety Officer right away.", k: "danger peligro ra 11058" },
  { id: "ppe-pay", g: "safety", q: "Do I pay for my safety gear?", a: "No. By law the company gives the safety gear needed for the work free of charge.", k: "ppe helmet shoes harness" },

  { id: "owner", g: "concern", q: "How do I send a complaint or an idea to the owner?", c: "Unsaon pagpadala og reklamo sa tag-iya?", a: "Use Message the owner. You can give your name or stay anonymous. Only Jeffrey Corro and Claude, the AI assistant that helps read messages, can see it. HR cannot.", k: "complain reklamo anonymous concern", to: ["/desk", "Message the owner"] },
  { id: "owner-reply", g: "concern", q: "How do I see the reply if I sent it without my name?", a: "You get a code when you send the message. Keep it. Open Message the owner and press \"Check the reply with my code\".", k: "anonymous", to: ["/desk", "Message the owner"] },

  { id: "resign", g: "leaving", q: "How do I resign?", c: "Unsaon pag-resign?", a: "Give HR a signed letter at least 30 days before your last day, as the Labor Code says. Turn over your work and return company property.", k: "resignation quit notice" },
  { id: "final-pay", g: "leaving", q: "When do I get my final pay?", c: "Kanus-a ang last pay?", a: "Within 30 days from your last day, by DOLE rule. Finish your clearance early so nothing holds it.", k: "last pay back pay clearance" },

  { id: "portal-faq", g: "portal", q: "How do I use the office portal (PSRF, ORF, P.O., TF, RR)?", a: "The office portal has its own Help, with pictures and about 100 questions and answers. Sign in there with your portal PIN.", k: "materials engineering finance procurement help faq", to: ["https://corcondev-materials.netlify.app/help/faq", "Open portal questions"] },
  { id: "portal-pin", g: "portal", q: "Is my portal PIN the same as my PIN here?", a: "No, they are separate. On the office portal you choose your name and type your portal PIN. Here you type your employee number and the PIN you chose from HR's card.", k: "password login" },
  { id: "portal-bug", g: "portal", q: "Something in the office portal does not work.", a: "In the portal press Help at the top, then Report a problem or idea. Say what you pressed.", k: "error broken", to: ["https://corcondev-materials.netlify.app/help", "Open portal Help"] },
]);

/* Staff will ask these. `why` tells HR what is not settled. */
const GAPS = Object.freeze([
  { id: "gap-saturday", g: "time", q: "What time do we finish on Saturday?", c: "Unsang orasa ang human sa Sabado?", why: "Memo 2026-02 says 5:00 PM. The contract form and payroll say 12:00 noon." },
  { id: "gap-late", g: "time", q: "When am I counted as late?", c: "Kanus-a ko ma-late?", why: "The contract form says after 8:00 AM. Payroll gives 15 minutes." },
  { id: "gap-notice", g: "leave", q: "How many days before should I file a planned leave?", why: "HR wrote 24 to 48 hours in September 2026. Confirm it, also for long leaves." },
  { id: "gap-sick", g: "leave", q: "When do I need a medical certificate?", why: "No number of sick days is written." },
  { id: "gap-vl", g: "leave", q: "Do we have paid vacation, sick or bereavement leave apart from the 5 days?", why: "The HR portal has zero paid days for these. Management has to confirm." },
  { id: "gap-payholiday", g: "pay", q: "What if pay day is a Sunday or a holiday?", why: "Not written if it is paid before or after." },
  { id: "gap-calimit", g: "ca", q: "How much can I ask for as a cash advance?", why: "No limit is written for work or personal advances." },
  { id: "gap-liquidate", g: "ca", q: "How many days do I have to liquidate?", why: "The HR portal uses 15 days. The 2025 handbook says 10." },
  { id: "gap-uniform", g: "papers", q: "How many uniforms do we get, and who pays?", why: "Not written in the new handbook." },
  { id: "gap-benefits", g: "pay", q: "What other benefits does the company give?", why: "The new handbook still has a blank here." },
]);

function str(v) { return v == null ? "" : String(v); }
function line(v, max) { return str(v).replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max); }
function text(v, max) { return str(v).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f]/g, " ").trim().slice(0, max); }
function bad(error) { return { status: 400, error: { code: "bad_request", error: error } }; }
function gone() { return { status: 404, error: { code: "not_found", error: "That question is no longer on file. Press Refresh." } }; }

const SHIPPED = Object.freeze(Object.fromEntries(BUILT.concat(GAPS).map(function (x) { return [x.id, x]; })));
function shipped(id) { return Object.prototype.hasOwnProperty.call(SHIPPED, id) ? SHIPPED[id] : null; }
function group(v) { return GROUPS.some(function (g) { return g.id === v; }) ? v : "other"; }
function itemsOf(saved) { const i = saved && saved.items; return i && typeof i === "object" && !Array.isArray(i) ? i : {}; }

/* Every question with what counts for it now, in the order it is shown. */
function all(saved) {
  const mine = itemsOf(saved);
  const own = Object.keys(mine).filter(function (id) { return !shipped(id); }).sort(function (a, b) { return str(mine[a].made).localeCompare(str(mine[b].made)); });
  return BUILT.concat(GAPS).map(function (x) { return x.id; }).concat(own).map(function (id) {
    const b = shipped(id) || {}, m = mine[id] || {};
    const q = m.q || b.q;
    return { id: id, g: group(m.g || b.g), q: q, c: q === b.q ? b.c || "" : "", a: m.a || b.a || "", k: b.k || "", to: b.to || null, why: b.why || "", off: m.off === true,
      from: !shipped(id) ? "hr" : m.a ? "changed" : b.a ? "built" : "open", by: str(m.by), on: str(m.on) };
  });
}
/* What staff get: answered and not hidden. Who wrote it stays with HR. */
function forStaff(saved) {
  const list = all(saved).filter(function (x) { return x.a && !x.off; });
  return GROUPS.map(function (g) {
    return { id: g.id, t: g.t, items: list.filter(function (x) { return x.g === g.id; }).map(function (x) { return { id: x.id, q: x.q, c: x.c, a: x.a, k: x.k, to: x.to }; }) };
  }).filter(function (g) { return g.items.length; });
}
function forHr(saved) { return { groups: GROUPS, items: all(saved) }; }

function save(saved, body, by, now, newId) {
  const mine = itemsOf(saved), id = str(body.id) || newId();
  if (body.id && !shipped(id) && !mine[id]) return gone();
  const q = line(body.q, 200), a = text(body.a, 2000);
  if (q.length < 5) return bad("Type the question.");
  if (a.length < 2) return bad("Type the answer.");
  if (!body.id && Object.keys(mine).length >= MAX_ITEMS) return bad("There are already " + MAX_ITEMS + " questions. Remove old ones first.");
  const row = { g: group(body.g), q: q, a: a, by: line(by, 160), on: now.toISOString(), made: str((mine[id] || {}).made) || now.toISOString() };
  return { status: 200, id: id, data: Object.assign({}, saved, { items: Object.assign({}, mine, { [id]: row }) }) };
}
/* Takes HR's own words away: a built-in answer comes back as it was. */
function drop(saved, id) {
  const mine = Object.assign({}, itemsOf(saved));
  if (!Object.prototype.hasOwnProperty.call(mine, str(id))) return gone();
  delete mine[id];
  return { status: 200, data: Object.assign({}, saved, { items: mine }) };
}
function hide(saved, id, on, by, now) {
  const mine = itemsOf(saved);
  if (!shipped(id) && !Object.prototype.hasOwnProperty.call(mine, str(id))) return gone();
  return { status: 200, data: Object.assign({}, saved, { items: Object.assign({}, mine, { [id]: Object.assign({}, mine[id], { off: on === true, by: line(by, 160), on: now.toISOString() }) }) }) };
}

module.exports = { BUILT, FAQ_DOC, GAPS, GROUPS, all, drop, forHr, forStaff, hide, save };
