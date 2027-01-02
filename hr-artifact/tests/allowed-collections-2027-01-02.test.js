// public.docs has a foreign key to hr_allowed_collections. The in-memory
// database of the other tests does not, so a new collection passes there and
// fails live. Every collection a function names must be in a migration.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (dir, ext) => fs.readdirSync(path.join(root, dir)).filter((f) => f.endsWith(ext))
  .map((f) => fs.readFileSync(path.join(root, dir, f), "utf8"));

test("every collection named in a function is allowed in the database", () => {
  const code = [...read("netlify/functions", ".js"), ...read("netlify/lib", ".js")].join("\n");
  const names = new Set([...code.matchAll(/\bCOLL(?:ECTION)?\s*=\s*["'](\w+)["']/g)].map((m) => m[1]));
  assert.ok(names.has("hr_screens") && names.has("hrpads"));
  const inserts = read("supabase/migrations", ".sql")
    .flatMap((s) => s.match(/insert\s+into\s+public\.hr_allowed_collections[\s\S]*?;/gi) || []).join("\n");
  assert.deepEqual([...names].filter((n) => !inserts.includes(`'${n}'`)), []);
});
