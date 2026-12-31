"use strict";

/* One sign-in with the main portal (31 Dec 2026). The person pressed this site's
   tile there and arrives with a ticket that works once, for one minute. Only
   the main portal can say whose it is; it is asked here, over its own address,
   so the sites share no key. How it works: corro-portal
   docs/notes/corro-one-sign-in.md. */

const SITE = "motorpool";
const TICKET_RE = /^[A-Za-z0-9_-]{43}$/;

function portal() {
  return String(process.env.MAIN_PORTAL_URL || "https://corcondev-materials.netlify.app").replace(/\/+$/, "");
}

/* {name, email, roles, by} or null */
async function redeem(ticket) {
  if (!TICKET_RE.test(String(ticket || ""))) return null;
  try {
    const res = await fetch(portal() + "/auth/site-ticket", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ ticket: String(ticket), site: SITE }),
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const out = await res.json();
    const w = out && out.ok === true ? out.who : null;
    if (!w || !String(w.name || "").trim() || !Array.isArray(w.roles)) return null;
    return { name: String(w.name).trim(), email: String(w.email || "").trim().toLowerCase(), roles: w.roles.map(String), by: w.by === "email" ? "email" : "pin" };
  } catch {
    return null;
  }
}

/* This site's own account with that email, or null. */
async function accountByEmail(email, rest) {
  if (!email) return null;
  for (let page = 1; page <= 20; page++) {
    const out = await rest({ method: "GET", path: "/auth/v1/admin/users", query: "page=" + page + "&per_page=100" });
    const list = (out && out.users) || [];
    const hit = list.find((u) => String(u.email || "").toLowerCase() === email);
    if (hit) return { id: hit.id, email: hit.email };
    if (list.length < 100) return null;
  }
  return null;
}

/* Someone the main portal lets into Motorpool, with no account of their own
   here: they work under their own name, with a yard and office person's access. */
function portalSession(who) {
  if (!who || who.roles.indexOf("mp") < 0) return null;
  return {
    sub: "portal:" + who.name.toLowerCase(),
    method: "portal",
    email: null,
    role: "staff",
    department: "motorpool",
    name: who.name,
  };
}

module.exports = { accountByEmail, redeem, portalSession };
