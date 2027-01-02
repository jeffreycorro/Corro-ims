"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM, VirtualConsole } = require("jsdom");

const PUBLIC = path.join(__dirname, "../public");
const PAGE = path.join(PUBLIC, "index.html");

/* Companions the shim injects after it loads. Inlined here so the headless
   page has the same scripts as the published site, without a network fetch. */
const COMPANIONS = [
  "/motorpool-host.js",
  "/motorpool-tts.js",
  "/motorpool-ask-voice.js",
  "/motorpool-ask-attach.js",
  "/motorpool-ask-leave.js",
];

const STUB = {
  vehicles: {
    rows: [{ code: "DT-09", desc: "Dump truck", plate: "TEST 100", status: "Active", site: "Yard" }],
  },
  projects: { rows: [{ code: "Yard", name: "Yard", status: "Active" }] },
  parts: { rows: [{ cat: "Belt", sub: "Drive", lifeMo: 12 }] },
  worktypes: { rows: [{ code: "REP", name: "Repair", family: "Repair" }], ambiguous: [] },
  suppliers: { rows: [{ name: "Test Station" }] },
  app: { nextVrf: 7000, nextReserve: 1, varianceTol: 0.1 },
};

const QUEUE = {
  psrfs: [
    {
      psrf: "9001",
      project: "Yard",
      reqby: "Yard Staff",
      date: "2026-12-01",
      lines: [
        {
          row: 12,
          item: "Diesel",
          note: "DT-09 ODO: 2200 Driver: Yard Staff",
          qty: 40,
          unit: "L",
          apprQty: 40,
        },
      ],
    },
  ],
  routes: {},
};

function inlineScript(src) {
  const file = path.join(PUBLIC, src);
  const code = fs.readFileSync(file, "utf8").replace(/<\/script/gi, "<\\/script");
  return "<script>\n" + code + "\n</script>";
}

function pageHtml() {
  let html = fs.readFileSync(PAGE, "utf8");
  html = html.replace(/<script src="(\/[^"]+\.js)"><\/script>/g, (_, src) => {
    let out = inlineScript(src);
    if (src === "/claude-shim.js") out += COMPANIONS.map(inlineScript).join("");
    return out;
  });
  return html;
}

function jsonResponse(status, body) {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => "application/json" },
    text: async () => text,
    json: async () => JSON.parse(text),
    blob: async () => new Blob([text], { type: "application/json" }),
  };
}

function isNoise(text) {
  const s = String(text || "");
  /* jsdom has no layout engine. CSS it cannot parse is not a page error. */
  if (/Could not parse CSS stylesheet/i.test(s)) return true;
  if (/Not implemented: Window's scrollTo/i.test(s)) return true;
  if (/Not implemented:.*getContext/i.test(s)) return true;
  return false;
}

function openPage() {
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (err) => {
    const text = err && err.message ? err.message : String(err);
    if (!isNoise(text)) errors.push(text);
  });
  virtualConsole.on("error", (...args) => {
    const text = args.map((x) => (x && x.stack) || String(x)).join(" ");
    if (!isNoise(text)) errors.push(text);
  });

  const html = pageHtml();
  const dom = new JSDOM(html, {
    url: "http://127.0.0.1/",
    runScripts: "dangerously",
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
      window.scrollTo = function () {};
      window.scroll = function () {};
      window.addEventListener("error", (event) => {
        const err = event.error || event.message;
        const text = err && err.stack ? err.stack : String(err);
        if (!isNoise(text)) errors.push(text);
      });
      window.addEventListener("unhandledrejection", (event) => {
        const err = event.reason;
        const text = err && err.stack ? err.stack : String(err);
        if (!isNoise(text)) errors.push(text);
      });
      const orig = window.console.error.bind(window.console);
      window.console.error = function () {
        const text = Array.from(arguments)
          .map((x) => (x && x.stack) || String(x))
          .join(" ");
        if (!isNoise(text)) errors.push(text);
        return orig.apply(window.console, arguments);
      };
      window.fetch = async (url, opts) => {
        const target = String(url);
        const method = (opts && opts.method) || "GET";
        if (target.includes("/functions/auth")) return jsonResponse(404, { error: "missing" });
        if (target.includes("/functions/site-vrf")) {
          if (String(method).toUpperCase() === "POST") {
            return jsonResponse(200, { ok: true, data: { decision: "Approved", count: 1 } });
          }
          if (target.includes("view=suppliers")) {
            return jsonResponse(200, { ok: true, data: ["Test Station", "Sample Fuel Stop"] });
          }
          return jsonResponse(200, { ok: true, data: QUEUE });
        }
        if (target.includes("/signatures/")) return jsonResponse(404, { error: "missing" });
        if (target.includes("/functions/")) return jsonResponse(404, { error: "missing" });
        return jsonResponse(404, { error: "missing " + target });
      };
      const store = window.localStorage;
      store.setItem("mp_master/vehicles", JSON.stringify(STUB.vehicles));
      store.setItem("mp_master/projects", JSON.stringify(STUB.projects));
      store.setItem("mp_master/parts", JSON.stringify(STUB.parts));
      store.setItem("mp_master/worktypes", JSON.stringify(STUB.worktypes));
      store.setItem("mp_master/suppliers", JSON.stringify(STUB.suppliers));
      store.setItem("mp_config/app", JSON.stringify(STUB.app));
    },
  });
  return { dom, errors, window: dom.window };
}

function viewText(window) {
  const view = window.document.getElementById("view");
  return String((view && view.textContent) || "").replace(/\s+/g, " ").trim();
}

async function waitFor(fn, label, errors, window) {
  const start = Date.now();
  let last = "";
  while (Date.now() - start < 10000) {
    if (errors && errors.length) break;
    try {
      if (fn()) return;
    } catch (err) {
      last = err && err.message ? err.message : String(err);
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  const shown = window ? viewText(window) : "";
  const detail = errors && errors.length ? "\n" + errors.join("\n") : "";
  throw new Error(
    label +
      (shown ? " #view=" + JSON.stringify(shown.slice(0, 240)) : " #view empty") +
      (last ? " (" + last + ")" : "") +
      detail
  );
}

function buttonByText(window, root, text) {
  const scope = root || window.document;
  const buttons = scope.querySelectorAll("button");
  for (let i = 0; i < buttons.length; i += 1) {
    if (String(buttons[i].textContent || "").includes(text)) return buttons[i];
  }
  return null;
}

describe("New VRF opens", () => {
  it("loads the page, opens New VRF, and keeps the form on screen", async (t) => {
    const opened = openPage();
    t.after(() => opened.window.close());
    const { window, errors } = opened;
    const document = window.document;

    await waitFor(() => {
      const note = document.getElementById("syncNote");
      return note && /shared storage unavailable|Shared workbook/.test(note.textContent || "");
    }, "the workbook never finished opening", errors, window);
    assert.deepEqual(errors, [], "page errors while opening:\n" + errors.join("\n"));

    const nav = buttonByText(window, document.getElementById("navYard"), "New VRF");
    assert.ok(nav, "New VRF is not in the yard nav");
    nav.click();

    await waitFor(() => /Vehicle Request Form/.test(viewText(window)), "New VRF did not paint the form", errors, window);
    await waitFor(() => {
      const make = buttonByText(window, document.getElementById("view"), "Make VRF");
      return Boolean(make);
    }, "the site-requests card did not finish loading", errors, window);

    const text = viewText(window);
    assert.ok(text.length > 0, "New VRF left #view empty");
    assert.match(text, /Vehicle Request Form/);
    assert.match(text, /The request/);
    assert.match(text, /Send for approval/);
    assert.match(text, /Site requests/);
    assert.match(text, /PSRF 9001/);
    assert.equal(document.getElementById("view").childElementCount > 0, true);
    assert.deepEqual(errors, [], "page errors on New VRF:\n" + errors.join("\n"));

    const view = document.getElementById("view");
    const station = view.querySelector("select[data-sv-station]");
    assert.ok(station, "P.O. fuel station is a select");
    assert.deepEqual(
      Array.from(station.options).map((opt) => opt.value),
      ["", "Test Station", "Sample Fuel Stop"]
    );
    assert.equal(station.options[0].text, "— pick fuel station —");
    assert.equal(station.value, "");
    assert.equal(view.querySelector("#svSupList"), null);
    assert.match(view.textContent, /Not listed\? Ask Procurement to add it to the Supplier List\./);
    const pay = Array.from(view.querySelectorAll("select")).find((sel) =>
      Array.from(sel.options).some((opt) => opt.value === "Fuel reserve")
    );
    assert.ok(pay, "site request has no route picker");
    pay.value = "Fuel reserve";
    pay.dispatchEvent(new window.Event("change", { bubbles: true }));
    buttonByText(window, view, "Make VRF").click();

    await waitFor(() => /From the site's PSRF 9001/.test(viewText(window)), "Make VRF did not fill the form", errors, window);
    const filled = viewText(window);
    assert.match(filled, /Vehicle Request Form/);
    assert.match(filled, /Send for approval/);
    assert.match(filled, /paid by Fuel reserve/);
    assert.match(filled, /DT-09/);
    assert.ok(filled.length > 0, "Make VRF left #view empty");
    assert.deepEqual(errors, [], "page errors after Make VRF:\n" + errors.join("\n"));

    await window.SiteVrf.held({ psrf: "9001", rows: [12] }, "7001");
    await window.SiteVrf.settle(
      { psrf: "9001", rows: [12], qtys: ["40"], route: { payBy: "Fuel reserve" } },
      "Approved",
      "7001"
    );
    await waitFor(() => /PSRF 9001 approved/.test(document.body.textContent || ""), "settle did not report the site update", errors, window);
    assert.deepEqual(errors, [], "page errors from held/settle:\n" + errors.join("\n"));
    assert.equal(window.BUILD, "2027-01-02 a");
  });

  it("keeps every page on the short menu, each one tap or one tab away", async (t) => {
    const opened = openPage();
    t.after(() => opened.window.close());
    const { window, errors } = opened;
    const document = window.document;
    await waitFor(() => {
      const note = document.getElementById("syncNote");
      return note && /shared storage unavailable|Shared workbook/.test(note.textContent || "");
    }, "the workbook never finished opening", errors, window);

    const lines = (id) => Array.from(document.querySelectorAll("#" + id + " button"));
    const tabs = () => Array.from(document.querySelectorAll("#viewTabs button"));
    const label = (b) => b.querySelector("span:not(.ic):not(.cnt)").textContent;
    const tabLabel = (b) => b.firstChild.textContent;
    const walk = (id) =>
      lines(id).map((_, i) => {
        lines(id)[i].click();
        assert.equal(lines(id)[i].getAttribute("aria-current"), "true");
        const names = tabs().map(tabLabel);
        const seen = names.map((name, k) => {
          tabs()[k].click();
          assert.equal(lines(id)[i].getAttribute("aria-current"), "true", name + " left its menu line");
          assert.equal(tabs()[k].getAttribute("aria-current"), "page");
          return viewText(window);
        });
        assert.equal(new Set(seen).size, names.length, "two tabs open the same page");
        assert.ok(viewText(window).length > 0);
        return [label(lines(id)[i]), names];
      });

    assert.deepEqual(walk("navYard"), [
      ["Today", ["Yard board", "Reminders", "Tasks"]],
      ["New VRF", []],
      ["VRFs", ["Reserves", "Unliquidated", "VRF log"]],
      ["Fuel", []],
      ["Workshop", ["Workshop", "Store"]],
      ["Fleet", ["Fleet", "History"]],
      ["Ask the log", []],
    ]);

    /* Locked: the passcode screen, and no tabs. */
    lines("navOffice")[0].click();
    assert.match(viewText(window), /Office figures/);
    assert.equal(document.getElementById("viewTabs").hidden, true);
    document.querySelector("#view input[type=password]").value = "practice";
    buttonByText(window, document.getElementById("view"), "Set passcode").click();
    await waitFor(() => tabs().length === 2, "Approvals did not open", errors, window);
    assert.deepEqual(walk("navOffice"), [
      ["Approvals", ["Approvals", "Cancellations Log"]],
      ["Spend & reports", ["Spend", "Monthly VRF report", "Data health"]],
      ["Fuel figures", ["Fuel economics", "Fuel audit", "Consumption", "Fuel tank ledger"]],
      ["Stock & maintenance", ["Inventory", "Maintenance plan"]],
    ]);
    assert.deepEqual(errors, [], errors.join("\n"));
  });

  it("gives a phone its bottom bar, a menu sheet and tables that read as cards", async (t) => {
    const opened = openPage();
    t.after(() => opened.window.close());
    const { window, errors } = opened;
    const document = window.document;
    await waitFor(() => {
      const note = document.getElementById("syncNote");
      return note && /shared storage unavailable|Shared workbook/.test(note.textContent || "");
    }, "the workbook never finished opening", errors, window);
    const bar = () => Array.from(document.querySelectorAll("#phoneTabs button"));
    const root = document.documentElement;
    assert.deepEqual(bar().map((b) => b.querySelector("span").textContent), ["Today", "New VRF", "VRFs", "Fuel", "Menu"]);
    bar()[4].click();
    assert.ok(root.classList.contains("menu-open"));
    assert.equal(document.getElementById("installHint").hidden, false);
    buttonByText(window, document.getElementById("navYard"), "Fleet").click();
    assert.equal(root.classList.contains("menu-open"), false, "picking a page leaves the menu open");
    assert.equal(document.getElementById("phoneTitle").textContent, "Fleet");
    assert.equal(bar()[4].getAttribute("aria-current"), "true");
    const cell = document.querySelector("#view table.cards td[data-label]");
    assert.ok(cell, "the fleet list has no headings for a phone");
    bar()[1].click();
    assert.match(viewText(window), /Vehicle Request Form/);
    assert.ok(document.querySelector("table.lines.cards td[data-label=Qty]"), "the VRF lines have no headings for a phone");
    /* the Back button and the phone's own back take the same steps */
    const title = () => document.getElementById("phoneTitle").textContent;
    const back = document.getElementById("backBtn");
    assert.match(back.textContent, /‹ Back/);
    window.history.back();
    await waitFor(() => title() === "Fleet", "the phone's back does not go back a page", errors, window);
    bar()[4].click();
    window.history.back();
    await waitFor(() => !root.classList.contains("menu-open"), "the phone's back does not close the menu", errors, window);
    assert.equal(title(), "Fleet", "closing the menu also left the page");
    back.click();
    assert.equal(title(), "Today");
    assert.equal(back.hidden, true);
    /* paper is narrower than 900px: a phone rule without "screen" would change the printed forms */
    const css = fs.readFileSync(PAGE, "utf8");
    assert.doesNotMatch(css, /@media\s*\(max-width:900px\)/);
    assert.deepEqual(errors, [], errors.join("\n"));
  });

  it("still shows the VRF form when the site card throws", async (t) => {
    const opened = openPage();
    t.after(() => opened.window.close());
    const { window, errors } = opened;
    const document = window.document;
    await waitFor(() => {
      const note = document.getElementById("syncNote");
      return note && /shared storage unavailable|Shared workbook/.test(note.textContent || "");
    }, "the workbook never finished opening", errors, window);
    assert.deepEqual(errors, [], "page errors while opening:\n" + errors.join("\n"));

    window.SiteVrf.card = function () {
      throw new Error("site card broke");
    };
    const nav = buttonByText(window, document.getElementById("navYard"), "New VRF");
    nav.click();

    const text = viewText(window);
    assert.ok(text.length > 0, "a broken site card left #view empty");
    assert.match(text, /Vehicle Request Form/);
    assert.match(text, /The request/);
    assert.match(text, /Send for approval/);
    assert.doesNotMatch(text, /Site requests/);
    const logged = errors.join("\n");
    assert.match(logged, /site card broke/);
    assert.equal(errors.filter((item) => !/site card broke/.test(item)).length, 0);
  });
});
