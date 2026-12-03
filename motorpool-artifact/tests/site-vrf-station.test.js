"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const PUBLIC = path.join(__dirname, "../public");
const SRC = fs.readFileSync(path.join(PUBLIC, "site-vrf.js"), "utf8");

function jsonResponse(body, ok) {
  return {
    ok: ok !== false,
    status: ok === false ? 400 : 200,
    json: async () => body,
  };
}

function line(item) {
  return { row: 12, item: item, note: "DT-09 ODO: 100", qty: 10, unit: "L", apprQty: 10 };
}

function queue(routes) {
  return {
    psrfs: [
      { psrf: "9001", project: "Yard A", reqby: "Yard Staff", date: "2026-12-03", lines: [line("Diesel")] },
      { psrf: "9002", project: "Yard B", reqby: "Yard Staff", date: "2026-12-03", lines: [line("Gasoline")] },
    ],
    routes: routes || {},
  };
}

function boot(handlers) {
  const dom = new JSDOM("<!doctype html><body></body>", {
    url: "http://127.0.0.1/",
    runScripts: "dangerously",
  });
  const window = dom.window;
  const seen = [];
  window.fetch = async (url, opts) => {
    const target = String(url);
    const method = String((opts && opts.method) || "GET").toUpperCase();
    seen.push({ target, method });
    const answer = await handlers(target, method);
    return answer;
  };
  window.eval(SRC);
  const toasts = [];
  const state = { draft: null };
  window.SiteVrf.init({
    el: (t, c, txt) => {
      const node = window.document.createElement(t);
      if (c) node.className = c;
      if (txt != null) node.textContent = txt;
      return node;
    },
    toast: (msg) => { toasts.push(String(msg)); },
    go: () => {},
    blankVrfDraft: () => ({ lines: [] }),
    esc: (s) => String(s == null ? "" : s),
    getS: () => state,
  });
  return { window, document: window.document, toasts, state, seen, close: () => window.close() };
}

async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function stations(document) {
  return Array.from(document.querySelectorAll("select[data-sv-station]"));
}

function values(sel) {
  return Array.from(sel.options).map((opt) => opt.value);
}

function paySelect(document, psrf) {
  const box = Array.from(document.querySelectorAll("b")).find((node) => node.textContent === "PSRF " + psrf);
  assert.ok(box, "missing " + psrf);
  return Array.from(box.parentElement.parentElement.querySelectorAll("select")).find((sel) => !sel.hasAttribute("data-sv-station"));
}

describe("site VRF fuel station", () => {
  it("is a strict Supplier List select, including a remembered name", async () => {
    let suppliers;
    const opened = boot(async (target) => {
      if (target.includes("view=suppliers")) return suppliers.promise;
      if (target.includes("view=queue")) {
        return jsonResponse({
          ok: true,
          data: queue({
            "Yard A": { to: "PO", supplier: "  test station " },
            "Yard B": { to: "PO", supplier: "kapitan gasoline" },
          }),
        });
      }
      throw new Error("unexpected " + target);
    });
    suppliers = deferred();
    opened.document.body.appendChild(opened.window.SiteVrf.card());
    await flush();

    const loading = stations(opened.document);
    assert.equal(loading.length, 2);
    loading.forEach((sel) => {
      assert.equal(sel.tagName, "SELECT");
      assert.deepEqual(values(sel), [""]);
      assert.equal(sel.options[0].text, "Loading stations…");
      assert.equal(sel.value, "");
    });
    assert.equal(opened.document.querySelector("datalist"), null);
    assert.equal(opened.document.querySelector("input[list]"), null);
    assert.equal(
      opened.document.body.textContent.includes("Not listed? Ask Procurement to add it to the Supplier List."),
      true
    );

    suppliers.resolve(jsonResponse({
      ok: true,
      data: ["Test Station", "  ", { name: "Not A String" }, "Sample Fuel Stop", null],
    }));
    await flush();

    const [yardA, yardB] = stations(opened.document);
    assert.deepEqual(values(yardA), ["", "Test Station", "Sample Fuel Stop"]);
    assert.equal(yardA.options[0].text, "— pick fuel station —");
    assert.equal(yardA.value, "Test Station");
    assert.equal(yardB.value, "");
    assert.equal(yardB.selectedIndex, 0);
    yardB.value = "kapitan gasoline";
    assert.equal(yardB.value, "");

    const makeB = button(yardB, "Make VRF");
    makeB.click();
    assert.deepEqual(opened.toasts, ["Paid by P.O.: name the fuel station."]);
    assert.equal(opened.state.draft, null);

    yardA.value = "Sample Fuel Stop";
    button(yardA, "Make VRF").click();
    assert.equal(opened.state.draft.site.route.payBy, "P.O.");
    assert.equal(opened.state.draft.site.route.supplier, "Sample Fuel Stop");
    assert.equal(opened.state.draft.lines[0].supplier, "Sample Fuel Stop");
    assert.equal(opened.state.draft.lines[0].work, "FUEL-STN");
    opened.close();
  });

  it("says when the Supplier List is empty, and hides the station unless Paid by is P.O.", async () => {
    const opened = boot(async (target) => {
      if (target.includes("view=suppliers")) return jsonResponse({ ok: true, data: [] });
      if (target.includes("view=queue")) {
        return jsonResponse({
          ok: true,
          data: queue({ "Yard A": { to: "GC", supplier: "Test Station" }, "Yard B": { to: "PO", supplier: "" } }),
        });
      }
      throw new Error("unexpected " + target);
    });
    opened.document.body.appendChild(opened.window.SiteVrf.card());
    await flush();

    const yardA = stations(opened.document)[0];
    const hintA = Array.from(yardA.parentElement.querySelectorAll("span.hint")).find((node) => /Not listed/.test(node.textContent));
    assert.ok(hintA);
    assert.equal(yardA.style.display, "none");
    assert.equal(hintA.style.display, "none");
    button(yardA, "Make VRF").click();
    assert.equal(opened.state.draft.site.route.payBy, "GCash");
    assert.equal(opened.state.draft.site.route.supplier, "");
    assert.equal(opened.toasts.some((msg) => /fuel station/.test(msg)), false);

    const yardB = stations(opened.document)[1];
    assert.equal(yardB.style.display, "");
    assert.deepEqual(values(yardB), [""]);
    assert.equal(yardB.options[0].text, "No stations on Supplier List — ask Procurement");
    assert.match(yardB.parentElement.textContent, /Not listed\? Ask Procurement to add it to the Supplier List\./);
    button(yardB, "Make VRF").click();
    assert.deepEqual(opened.toasts.filter((msg) => /fuel station/.test(msg)), ["Paid by P.O.: name the fuel station."]);
    opened.close();
  });

  it("fills every select when the list arrives, and retries after a failed load", async () => {
    let calls = 0;
    const opened = boot(async (target) => {
      if (target.includes("view=suppliers")) {
        calls += 1;
        if (calls === 1) return jsonResponse({ ok: false, error: "down" }, false);
        return jsonResponse({ ok: true, data: ["Sample Fuel Stop"] });
      }
      if (target.includes("view=queue")) {
        return jsonResponse({ ok: true, data: queue({ "Yard A": { to: "PO" }, "Yard B": { to: "PO" } }) });
      }
      throw new Error("unexpected " + target);
    });
    opened.document.body.appendChild(opened.window.SiteVrf.card());
    await flush();
    assert.equal(calls, 1);
    stations(opened.document).forEach((sel) => {
      assert.equal(sel.options[0].text, "Loading stations…");
    });

    const pay = paySelect(opened.document, "9001");
    pay.value = "GCash";
    pay.dispatchEvent(new opened.window.Event("change", { bubbles: true }));
    pay.value = "P.O.";
    pay.dispatchEvent(new opened.window.Event("change", { bubbles: true }));
    await flush();

    assert.equal(calls, 2);
    stations(opened.document).forEach((sel) => {
      assert.deepEqual(values(sel), ["", "Sample Fuel Stop"]);
      assert.equal(sel.options[0].text, "— pick fuel station —");
    });
    opened.close();
  });

  it("treats a non-list answer as no stations and does not throw", async () => {
    const opened = boot(async (target) => {
      if (target.includes("view=suppliers")) return jsonResponse({ ok: true, data: { names: ["Test Station"] } });
      if (target.includes("view=queue")) return jsonResponse({ ok: true, data: queue() });
      throw new Error("unexpected " + target);
    });
    opened.document.body.appendChild(opened.window.SiteVrf.card());
    await flush();
    stations(opened.document).forEach((sel) => {
      assert.equal(sel.options[0].text, "No stations on Supplier List — ask Procurement");
      assert.equal(sel.value, "");
    });
    opened.close();
  });
});

describe("fuel station stays on the Supplier List", () => {
  it("is the only free-text P.O. station field, and it is gone", () => {
    const files = fs.readdirSync(PUBLIC).filter((name) => /\.(js|html)$/.test(name));
    files.forEach((name) => {
      const src = fs.readFileSync(path.join(PUBLIC, name), "utf8");
      assert.doesNotMatch(src, /svSupList/, name);
      assert.doesNotMatch(src, /placeholder\s*=\s*"Fuel station/, name);
    });
    assert.match(SRC, /— pick fuel station —/);
    assert.match(SRC, /Loading stations…/);
    assert.match(SRC, /No stations on Supplier List — ask Procurement/);
    assert.match(SRC, /Not listed\? Ask Procurement to add it to the Supplier List\./);
    assert.match(SRC, /Paid by P\.O\.: name the fuel station\./);
    assert.doesNotMatch(SRC, /datalist/);
  });

  it("does not change the server route check or the print gates", () => {
    const server = fs.readFileSync(path.join(__dirname, "../netlify/functions/site-vrf.js"), "utf8");
    assert.match(server, /if \(view === "suppliers"\) return json\(200, \{ ok: true, data: await callWebapp\("mp_suppliers", \[\], by, deps\) \}\)/);
    assert.match(server, /callWebapp\("mp_decide", \[rows, String\(body\.decision\), body\.qtys \|\| \[\], body\.route \|\| null, String\(body\.mpVrf \|\| ""\)\], by, deps\)/);
    assert.doesNotMatch(server, /is not on the Supplier List/);
    const audit = fs.readFileSync(path.join(PUBLIC, "fuel-audit.js"), "utf8");
    assert.match(audit, /function mayPrint\(entry\)/);
    const print = fs.readFileSync(path.join(PUBLIC, "liquidation-print.js"), "utf8");
    assert.match(print, /function variancePrintBlocked\(approved, actual\)/);
    assert.match(print, /Above 50% of the approved pesos\. Exactly 50% is not blocked\./);
  });
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function button(sel, text) {
  const found = Array.from(sel.parentElement.querySelectorAll("button")).find((node) => node.textContent === text);
  assert.ok(found, text);
  return found;
}
