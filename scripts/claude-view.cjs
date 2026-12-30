"use strict";
/* Claude's view-only sign-in, for checking a live page (hr-artifact/README.md,
   "Claude's view-only sign-in"). The key is added to the first request by the
   cloud environment; this file never holds it.

     node scripts/claude-view.cjs hr /tmp/hr.png            the HR portal
     node scripts/claude-view.cjs staff /tmp/staff.png      the staff site
     node scripts/claude-view.cjs motorpool /tmp/mp.png     Motorpool

   Or from another script: const { open } = require("./claude-view.cjs");
   const { page, browser } = await open("hr"); */
const { chromium } = require("playwright");

const HR = process.env.VIEW_HR || "https://corcondev-hr.netlify.app";
const SITES = {
  hr: { url: HR + "/" },
  staff: { url: (process.env.VIEW_STAFF || "https://corcondev-applicants.netlify.app") + "/staff", enter: "/api/staff" },
  motorpool: { url: (process.env.VIEW_MOTORPOOL || "https://corcondev-motorpool.netlify.app") + "/", enter: "/.netlify/functions/auth" },
};

async function post(context, url, body) {
  const r = await context.request.post(url, { data: body });
  if (!r.ok()) throw new Error(new URL(url).host + " said " + r.status() + " to " + body.action + ". The sign-in may be switched off, or its key is not saved in this cloud environment.");
  return r.json();
}

async function open(site, options) {
  const s = SITES[site];
  if (!s) throw new Error("Which site? hr, staff or motorpool.");
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext(Object.assign({ viewport: { width: 1360, height: 850 }, deviceScaleFactor: 2 }, options));
    const auth = HR + "/.netlify/functions/auth";
    await post(context, auth, { action: "view-login" });
    if (s.enter) {
      const pass = await post(context, auth, { action: "view-pass" });
      await post(context, new URL(s.enter, s.url).href, { action: "view-enter", pass: pass[site] });
    }
    const page = await context.newPage();
    await page.goto(s.url, { waitUntil: "load" });
    return { browser, context, page };
  } catch (err) {
    await browser.close();
    throw err;
  }
}

module.exports = { open };

if (require.main === module) {
  open(process.argv[2]).then(async ({ browser, page }) => {
    await page.waitForTimeout(6000);
    if (process.argv[3]) await page.screenshot({ path: process.argv[3] });
    console.log(await page.title(), "·", (await page.locator("body").innerText()).slice(0, 400));
    await browser.close();
  }).catch((err) => { console.error(err.message); process.exit(1); });
}
