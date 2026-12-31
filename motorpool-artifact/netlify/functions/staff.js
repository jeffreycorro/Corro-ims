"use strict";

/* GET: names and employee numbers from HR's 201 list, for the name dropdowns.
   Only for a person signed in by name: with the gate off, or on the shared yard password, it answers no list. */

const { json, requireSession } = require("../lib/session");
const { rest } = require("../lib/supabase");
const { listStaff } = require("../lib/staff-list");
const { errorBody } = require("../lib/coded-error");
const { formatManilaIso } = require("../lib/manila");

function makeHandler(deps) {
  const session = deps.requireSession;
  return async (event) => {
    try {
      if (event.httpMethod !== "GET") return json(405, { error: "Method not allowed" });
      const who = session(event);
      if (!who || ["supabase", "portal", "view"].indexOf(who.method) < 0) return json(403, { error: "Sign in with your own account to see the staff list." });
      const people = await listStaff({ rest: deps.rest, today: deps.now().slice(0, 10) });
      return json(200, { people });
    } catch (err) {
      return json(err.statusCode || 500, errorBody(err));
    }
  };
}

exports.makeHandler = makeHandler;
exports.handler = require("../lib/claude-view").guard(makeHandler({ requireSession, rest, now: () => formatManilaIso() }), { get: true });
