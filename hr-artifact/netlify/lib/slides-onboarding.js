"use strict";

/**
 * Ready-made presentations HR can start from (2026-12-30).
 *
 * Source: the company's own New Employee Orientation, CCDTC-HR-ONB-000-PRES
 * Rev 1.2b (1 Sep 2026), and the Company Handbook R30 (issue 02-02, 10 Dec
 * 2024). Nothing here is a new rule. [[...]] marks what those papers leave open
 * or what HR has to check; such a line is never shown to staff.
 *
 * Left out on purpose, for Jeffrey and HR to settle first: "deductions start at
 * 3 months", the agreement to decline SSS, PhilHealth and Pag-IBIG, and "3 days
 * to answer an NTE or lose the right to be heard" (D.O. 147-15 gives at least 5
 * calendar days).
 */

const S = function (kind, title, lines, notes, more) { return Object.assign({ kind: kind, title: title, lines: lines || [], notes: notes || "" }, more || {}); };

const ONBOARDING = [
  S("cover", "Welcome to Corro", [], "Welcome everyone by name. Say who you are and how long this takes: about 40 minutes, with questions at any time.\nBefore you start: phones on silent, show the restroom and the exits.", { text: "New employee orientation\nCorro Const. Development & Trade Corporation" }),
  S("list", "What we cover today", ["Who we are: our work, our values, who to ask", "How we behave: conduct, honesty, respect", "Working safely: hazards, PPE, site entry", "Your job: time, pay, leave, cash advance", "Your papers: what to submit and sign"], "Office and site staff follow the same core rules. Training for each department comes after this."),

  S("section", "Who we are", [], "", { text: "We build with purpose, together for tomorrow." }),
  S("list", "What we build", ["Roads: concreting and related works", "Buildings: public schools, multipurpose buildings, warehouses", "Government projects: for offices and agencies, mostly in Cebu", "Development and trade: supporting our own projects"], "Name one or two projects running now that they will recognize.\nOur office is at 15 1st St., La Guardia, Lahug, Cebu City."),
  S("list", "Our mission", ["High quality: work we are proud to sign", "Fair price: competitive for the client", "On schedule: without giving up quality"], "The vision: a stronghold in construction that gives growth, opportunity and a proud legacy.\nDo it right the first time."),
  S("list", "Six values we work by", ["Integrity", "Teamwork", "Respect", "Safety", "Excellence", "Service"], "Give one real example of a value from a project. Ask one new hire which value matters most to them."),
  S("table", "Who to ask", ["Daily work | Your immediate supervisor", "Leave, conduct, papers | HR", "Safety, PPE, hazards | The Safety Officer", "Pay | HR first, then Finance", "Office coordination | Admin", "[[Names: write the HR, Safety and Finance people new hires should look for. The September slides may be out of date.]]"], "Introduce the people in the room. If danger to life is involved, stop and report at once. Do not wait for the usual order."),
  S("list", "How to reach the office", ["Email: admin@corcondev.com", "HR: hrcorcondev@gmail.com", "Mobile: 0917-323-4915", "[[Landline: the orientation says (032) 324-1790, a company certificate says 324-1730. Which is right?]]"], "Ask everyone to save the HR contact now, before the next slide."),

  S("section", "How we behave", [], "", { text: "Honesty and respect, in the office and on site." }),
  S("list", "What we expect from everyone", ["Follow lawful instructions: ask if they are not clear", "Give true information: records, receipts, credentials", "Respect people: co-workers, clients, the community", "Care for company property: tools, vehicles, documents, ID", "Speak up: report accidents, hazards and wrongdoing"], "The full rules are in the Company Handbook and the Code of Conduct. Not knowing a rule after today is not an excuse."),
  S("list", "What can end your employment", ["Theft or falsified records", "Logging in or out for someone else", "Bribes, or favors from suppliers", "Violence or sexual harassment", "Illegal drugs, or alcohol at work", "Deadly weapons in company premises"], "Say it plainly and calmly. These are in the handbook’s table of offenses. Every case still goes through a fair process.\nHarassment can be reported to HR in private."),
  S("steps", "If there is a problem at work", ["Talk to your supervisor first", "If your supervisor is the problem, go to HR", "Still not settled? File a Grievance Form with HR", "HR checks the facts, talks to both sides and writes the decision"], "No one may be punished for raising a concern in good faith."),
  S("steps", "If you are charged with an offense", ["You get a written notice that says what happened and which rule", "You answer in writing: this is your chance to explain", "HR may call a conference to hear both sides", "You get a written decision, and you may appeal to HR", "[[How many days to answer: the old slides say 3. DOLE Department Order 147-15 says at least 5 calendar days.]]"], "Supervisors cannot give their own unofficial penalties or fines."),
  S("list", "Keep information private", ["Lock your screen and keep your password to yourself", "Share bids, drawings and prices only with those who need them", "Never post employee or client details online", "Do not send company files to personal email or public AI tools", "Lost phone, laptop or folder? Tell HR right away"], "This is the Data Privacy Act, RA 10173. It continues after you leave the company.\nYou may ask HR to see or correct your own data."),

  S("section", "Working safely", [], "", { text: "Everyone goes home safe." }),
  S("list", "What hurts people on site", ["Falls: scaffolds, ladders, floor openings", "Struck by: falling materials, tools, vehicles", "Caught in: excavations, moving parts", "Electricity: temporary power, overhead lines", "Lifting, fire, slips and trips", "Heat, dust, noise and chemicals"], "Ask who has seen an accident on site and what caused it."),
  S("list", "Seven golden rules", ["No PPE, no entry", "No work at height without protection and instruction", "No using equipment you are not authorized for", "No alcohol or illegal drugs on duty", "Report incidents and near misses the same day", "Obey barricades, signs and spotters", "Electrical work is for qualified people only"], "Have the group read these aloud."),
  S("table", "What to wear, and when", ["Hard hat | All PPE zones", "Safety shoes or boots | All PPE zones", "High-visibility vest | Site and vehicle areas", "Long pants | All site work", "Eye, hand, ear protection | When the task or sign says so", "Harness, respirator | Only if you are trained"], "Show each item. PPE is issued free to site employees and stays company property. Check it before each use and return it when you leave or transfer."),
  S("steps", "Before you enter a site", ["Bring your company ID or pass", "Put on your PPE", "Sign in", "Join the site induction or toolbox talk", "Know the assembly point, exits and first aider"], "Site staff: your site has its own induction before your first working day there."),
  S("steps", "If something goes wrong", ["Stop the work and make the area safe", "Get medical help first", "Tell your supervisor and Safety right away", "Do not move a badly hurt person unless there is immediate danger", "Fight a fire only if you are trained and it is safe"], "Reporting a near miss honestly is encouraged. No one is blamed for stopping unsafe work."),
  S("quiz", "Your friend forgot a hard hat. The job takes only 5 minutes. What do you do?", ["Let them in, it is quick", "Lend yours and go in without one", "No PPE, no entry: they get one first"], "Let them answer aloud, then press Next to show the answer.", { answer: 2 }),

  S("section", "Your time and pay", [], "", { text: "Record it right, and you are paid right." }),
  S("list", "Recording your time", ["Log in and out yourself, every day", "Use only the official way HR shows you", "Machine not working? Sign the manual log with your supervisor", "Forgot to log? File a Time Adjustment Form", "[[Official hours. The HR portal uses Monday to Friday 8:00 to 5:00 and Saturday 8:00 to 12:00. Please confirm, office and site.]]"], "Logging for a co-worker is falsification, for both people."),
  S("list", "Late, absent or working overtime", ["Late: may be deducted from pay, and repeated lateness has penalties", "Absent: tell your supervisor or HR before your shift", "Undertime: get the form from HR", "Overtime: approved first, filed before 5:00 PM"], "In a real emergency, overtime is endorsed the next working day. Coming in early is not automatically overtime."),
  S("list", "Your pay", ["Your payslip is private", "Keep your bank details correct with HR", "Question about pay? Check your logs, then write to HR", "[[Cut-off and payday, and how pay is given: cash, BDO or other bank]]", "[[When SSS, PhilHealth and Pag-IBIG deductions start. Please check with your lawyer or the agencies first.]]"], "HR checks the time record first, then Finance."),
  S("steps", "Taking a leave", ["Planned: file 24 to 48 hours before, and wait for approval", "Sick or emergency: message or call your supervisor or HR before your shift", "File the form when you are back, with a medical certificate if HR asks", "[[Leave credits: how many days, and after how long]]"], "A verbal yes is not enough. It still has to be filed. A false sick leave is falsification."),
  S("list", "Cash advance", ["For company work only: not a salary loan", "Ask first: approved request before any release", "Keep every receipt: in the company’s name when possible", "Liquidate within 10 days after the date of use", "Return what is left"], "An open cash advance usually blocks the next one. The 10 days is in the handbook’s table of offenses."),
  S("list", "Before anything is bought", ["Every request needs an approved form", "It must be in the project’s Budgetary", "No form, no purchase: this protects you too"], "Forms are made in the portal. Staff who will use it get the separate training, How to use the Corro portal."),
  S("quiz", "Your co-worker is running late and asks you to log in for them. What do you do?", ["Do it once, they are a friend", "Say no: each person logs only for themselves", "Log in and tell HR later"], "Press Next to show the answer. Remind them this can end employment for both.", { answer: 1 }),

  S("section", "Your papers", [], "", { text: "Submit once, and HR keeps them in your 201 file." }),
  S("list", "What to submit", ["Valid government ID", "SSS, PhilHealth and Pag-IBIG numbers", "TIN", "Birth certificate, and marriage certificate if needed", "Emergency contact", "Bank details for payroll"], "No number yet? HR helps you register. Never use another person’s number. HR returns originals the same day when possible."),
  S("steps", "Before you finish today", ["Open the onboarding link HR gives you, on your phone or the office iPad", "Fill in your details and take photos of your papers", "Read the company documents", "Sign once at the end"], "Hand out the links from the HR portal: the employee’s 201, Onboarding tab. The signed record is filed to the 201 after HR checks it."),
  S("list", "Remember tomorrow", ["No PPE, no entry", "Log only your own time", "Protect people’s information", "File leave and cash advances properly", "Not sure? Ask before you act"], "Tell each person where to go next and who their supervisor is."),
  S("cover", "Questions?", [], "Take questions. Write down any you cannot answer and send the answer within the day.", { text: "Welcome to the team. Work safe, work with integrity." }),
];

const SAFETY_TITLES = ["What hurts people on site", "Seven golden rules", "What to wear, and when", "Before you enter a site", "If something goes wrong"];
const SAFETY = [S("cover", "Site safety orientation", [], "For new site staff, subcon workers and visitors who will enter a site.", { text: "Everyone goes home safe" })]
  .concat(ONBOARDING.filter(function (s) { return SAFETY_TITLES.indexOf(s.title) >= 0 || /hard hat/.test(s.title); }))
  .concat([
    S("list", "On this site", ["[[Assembly point]]", "[[Exits]]", "[[First aider and phone number]]", "[[Nearest hospital]]", "[[Safety Officer on this site]]"], "Walk the group to the assembly point after this."),
    S("cover", "Questions?", [], "", { text: "If it is not safe, stop." }),
  ]);

function starter(name) {
  if (name === "onboarding") return { title: "Onboarding for new hires", slides: ONBOARDING };
  if (name === "safety") return { title: "Site safety orientation", slides: SAFETY };
  return null;
}

module.exports = { starter };
