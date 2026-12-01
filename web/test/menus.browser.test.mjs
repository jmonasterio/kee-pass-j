// Browser tests for the row menu, the details overflow menu, the folder menu and the database
// menu. The real web/src/views/main.ts runs in headless Chrome or Edge, with the Tauri backend
// replaced by the fake in web/test/harness. Set BROWSER_PATH to a browser executable when none
// is installed at a default location. Without a browser the tests are skipped locally and fail in
// CI. Run: npm test

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findBrowser, launch } from "./cdp.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const harness = join(here, "harness");
const stub = join(harness, "tauri-stub.ts");

const skip = (findBrowser() !== null || process.env.CI) ? false : "no Chrome or Edge found; set BROWSER_PATH to a browser executable";

const INDEX_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light dark" />
    <title>Our Logins</title>
    <link rel="stylesheet" href="styles.css" />
  </head>
  <body>
    <div id="app"></div>
    <script src="app.js"></script>
  </body>
</html>
`;

let page;
let outDir;

before(async () => {
  if (skip) return;
  outDir = mkdtempSync(join(tmpdir(), "menus-harness-"));
  await build({
    entryPoints: [join(harness, "entry.ts")],
    bundle: true,
    format: "iife",
    target: "es2022",
    outfile: join(outDir, "app.js"),
    alias: { "@tauri-apps/api/core": stub, "@tauri-apps/api/event": stub },
    logLevel: "silent",
  });
  copyFileSync(join(here, "..", "src", "styles.css"), join(outDir, "styles.css"));
  writeFileSync(join(outDir, "index.html"), INDEX_HTML);
  page = await launch({ url: pathToFileURL(join(outDir, "index.html")).href, width: 1365, height: 768 });
});

after(async () => {
  if (page) await page.close();
  if (outDir) rmSync(outDir, { recursive: true, force: true });
});

// Page-side helpers. Each one is passed to page.evaluate or page.waitFor, so it must not refer to
// anything outside its own body.

function rowsRendered() {
  return document.querySelectorAll(".entry-row").length === 40;
}

// Fluent components finish their first render over the next animation frames, which moves the
// rows by a few pixels. Resolves once the first row has kept its place for three frames.
function layoutSettled() {
  return new Promise((resolve) => {
    let last = null;
    let same = 0;
    const tick = () => {
      const top = document.querySelector(".entry-row").getBoundingClientRect().top;
      same = top === last ? same + 1 : 0;
      last = top;
      if (same >= 3) resolve(true);
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

function selectedRow(id) {
  return document.querySelector(".entry-row.selected")?.dataset.id === id;
}

// The menu counts as open once focus has moved into it. Keys sent before that reach the list.
function rowMenuOpenFor(id) {
  const selected = document.querySelector(".entry-row.selected")?.dataset.id === id;
  const list = document.querySelector(".row-menu fluent-menu-list");
  return selected && list.matches(":popover-open") && list.contains(document.activeElement);
}

function menuClosed() {
  return !document.querySelector(".row-menu fluent-menu-list").matches(":popover-open");
}

function listFocused(selector) {
  const list = document.querySelector(selector);
  return list?.matches(":popover-open") === true && list.contains(document.activeElement);
}

function menuState() {
  const list = document.querySelector(".row-menu fluent-menu-list");
  const r = list.getBoundingClientRect();
  return {
    open: list.matches(":popover-open"),
    left: r.left,
    top: r.top,
    bottom: r.bottom,
    items: [...list.querySelectorAll("fluent-menu-item")].map((item) => item.textContent.trim()),
  };
}

function centreOf(selector, label) {
  const el = [...document.querySelectorAll(selector)].find((e) => label === null || e.textContent.trim() === label);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return null;
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function callRecorded(name) {
  return window.__harness.calls.some((c) => (c.args?.field ? `${c.cmd}:${c.args.field}` : c.cmd) === name);
}

function activeName() {
  const active = document.activeElement;
  return active.className || active.tagName;
}

// Node-side helpers.

async function reset() {
  await page.reload();
  await page.waitFor(rowsRendered);
  await page.evaluate(layoutSettled);
  await page.evaluate(() => {
    window.__harness.calls.length = 0;
  });
}

/** Command names recorded by the fake backend; copy_field and copy_text carry the field name. */
async function calls() {
  return page.evaluate(() => window.__harness.calls.map((c) => (c.args?.field ? `${c.cmd}:${c.args.field}` : c.cmd)));
}

async function rowPoint(id) {
  return page.evaluate((rowId) => {
    const row = document.querySelector(`.entry-row[data-id="${rowId}"]`);
    row.scrollIntoView({ block: "nearest" });
    const r = row.getBoundingClientRect();
    return { x: r.left + 60, y: r.top + r.height / 2, left: r.left, bottom: r.bottom };
  }, id);
}

/** The centre of an element whose box has stopped moving; menus and dialogs animate in. */
async function settledCentre(selector, label) {
  let previous = null;
  for (let i = 0; i < 50; i++) {
    const current = await page.evaluate(centreOf, selector, label);
    if (current && previous && current.x === previous.x && current.y === previous.y) return current;
    previous = current;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error(`no settled box for ${selector}${label === null ? "" : ` "${label}"`}`);
}

async function clickCentre(selector, label = null) {
  const p = await settledCentre(selector, label);
  await page.click(p.x, p.y);
  return p;
}

/** Moves the mouse over an element, so hover-only controls such as row actions appear. */
async function hover(selector) {
  const p = await settledCentre(selector, null);
  await page.move(p.x, p.y);
}

async function openMenu(trigger, list) {
  await clickCentre(trigger);
  await page.waitFor(listFocused, list);
}

function near(actual, expected, label) {
  assert.ok(Math.abs(actual - expected) <= 1, `${label}: ${actual} is not within 1 px of ${expected}`);
}

test("right-click on a row selects it and opens the row menu at the pointer", { skip }, async () => {
  await reset();
  const p = await rowPoint("e5");
  await page.click(p.x, p.y, "right");
  await page.waitFor(rowMenuOpenFor, "e5");
  const m = await page.evaluate(menuState);
  near(m.left, p.x, "menu left");
  near(m.top, p.y, "menu top");
  assert.deepEqual(m.items, ["Copy password", "Copy username", "Edit", "Auto-Type"]);
});

test("a menu opened from the last visible row opens upward and stays inside the viewport", { skip }, async () => {
  await reset();
  const id = await page.evaluate(() => {
    const list = document.querySelector(".entry-list").getBoundingClientRect();
    const limit = Math.min(innerHeight, list.bottom);
    const rows = [...document.querySelectorAll(".entry-row")].filter((row) => row.getBoundingClientRect().bottom <= limit);
    return rows.at(-1).dataset.id;
  });
  const p = await rowPoint(id);
  await page.click(p.x, p.y, "right");
  await page.waitFor(rowMenuOpenFor, id);
  const m = await page.evaluate(menuState);
  const viewport = await page.evaluate(() => innerHeight);
  assert.ok(m.bottom <= viewport, `menu bottom ${m.bottom} is below the viewport height ${viewport}`);
  assert.ok(m.top < p.y, `menu top ${m.top} is not above the click at y ${p.y}`);
});

test("a document offers only Edit; a login with an empty username has no Copy username", { skip }, async () => {
  await reset();
  let p = await rowPoint("e2");
  await page.click(p.x, p.y, "right");
  await page.waitFor(rowMenuOpenFor, "e2");
  assert.deepEqual((await page.evaluate(menuState)).items, ["Edit"]);
  await page.press("Escape");
  await page.waitFor(menuClosed);
  p = await rowPoint("e1");
  await page.click(p.x, p.y, "right");
  await page.waitFor(rowMenuOpenFor, "e1");
  assert.deepEqual((await page.evaluate(menuState)).items, ["Copy password", "Edit", "Auto-Type"]);
});

test("the Menu key and Shift+F10 open the row menu beside the selected row, and Escape closes it", { skip }, async () => {
  await reset();
  const p = await rowPoint("e3");
  await page.click(p.x, p.y);
  await page.waitFor(selectedRow, "e3");
  await page.press("ContextMenu");
  await page.waitFor(rowMenuOpenFor, "e3");
  let row = await rowPoint("e3");
  let m = await page.evaluate(menuState);
  near(m.left, row.left, "menu left (Menu key)");
  near(m.top, row.bottom, "menu top (Menu key)");
  await page.press("Escape");
  await page.waitFor(menuClosed);
  assert.equal(await page.evaluate(activeName), "entry-list");
  await page.press("F10", { shift: true });
  await page.waitFor(rowMenuOpenFor, "e3");
  row = await rowPoint("e3");
  m = await page.evaluate(menuState);
  near(m.left, row.left, "menu left (Shift+F10)");
  near(m.top, row.bottom, "menu top (Shift+F10)");
});

test("ArrowDown and Enter choose an item; Space chooses the first; Auto-Type is recorded once", { skip }, async () => {
  await reset();
  const p = await rowPoint("e3");
  await page.click(p.x, p.y);
  await page.waitFor(selectedRow, "e3");
  await page.press("ContextMenu");
  await page.waitFor(rowMenuOpenFor, "e3");
  await page.press("ArrowDown");
  await page.press("Enter");
  await page.waitFor(callRecorded, "copy_field:username");
  assert.equal((await calls()).at(-1), "copy_field:username");
  await page.waitFor(menuClosed);
  await page.press("F10", { shift: true });
  await page.waitFor(rowMenuOpenFor, "e3");
  await page.press(" ");
  await page.waitFor(callRecorded, "copy_field:password");
  assert.equal((await calls()).at(-1), "copy_field:password");
  await page.waitFor(menuClosed);
  const r = await rowPoint("e3");
  await page.click(r.x, r.y, "right");
  await page.waitFor(rowMenuOpenFor, "e3");
  await clickCentre(".row-menu fluent-menu-item", "Auto-Type");
  await page.waitFor(callRecorded, "autotype_selected");
  assert.equal((await calls()).filter((name) => name === "autotype_selected").length, 1);
});

test("Escape closes the row menu and returns focus to the list; Enter on the first item closes it too", { skip }, async () => {
  await reset();
  const p = await rowPoint("e5");
  await page.click(p.x, p.y, "right");
  await page.waitFor(rowMenuOpenFor, "e5");
  await page.press("Escape");
  await page.waitFor(menuClosed);
  assert.equal(await page.evaluate(activeName), "entry-list");
  await page.press("ContextMenu");
  await page.waitFor(rowMenuOpenFor, "e5");
  await page.press("Enter");
  await page.waitFor(menuClosed);
  assert.equal(await page.evaluate(activeName), "entry-list");
  await page.press("ContextMenu");
  await page.waitFor(rowMenuOpenFor, "e5");
});

test("Stay on the unsaved-changes dialog keeps the entry shown; Discard then shows the clicked row", { skip }, async () => {
  await reset();
  const p = await rowPoint("e5");
  await page.click(p.x, p.y, "right");
  await page.waitFor(rowMenuOpenFor, "e5");
  await clickCentre(".row-menu fluent-menu-item", "Edit");
  await page.waitFor(() => document.querySelector(".title-input") !== null);
  await clickCentre(".title-input");
  await page.press("End");
  await page.type("zz");
  const q = await rowPoint("e8");
  const before = (await calls()).length;
  await page.click(q.x, q.y, "right");
  await page.waitFor(() => document.querySelector("fluent-dialog") !== null);
  await clickCentre("fluent-dialog fluent-button", "Stay");
  await page.waitFor(() => document.querySelector("fluent-dialog") === null);
  assert.equal(await page.evaluate(() => window.__harness.view.selectedEntry), "e5");
  assert.equal((await page.evaluate(menuState)).open, false);
  const recorded = (await calls()).slice(before);
  assert.ok(!recorded.includes("select_entry"), `select_entry recorded after Stay: ${recorded.join(", ")}`);
  await page.click(q.x, q.y, "right");
  await page.waitFor(() => document.querySelector("fluent-dialog") !== null);
  await clickCentre("fluent-dialog fluent-button", "Discard");
  await page.waitFor(rowMenuOpenFor, "e8");
  assert.equal(await page.evaluate(() => window.__harness.view.selectedEntry), "e8");
});

test("Enter on the first item of each menu runs its command, opened with the mouse", { skip }, async () => {
  await reset();
  await openMenu('.list-toolbar fluent-menu [slot="trigger"]', ".list-toolbar fluent-menu-list");
  await page.press("Enter");
  await page.waitFor(callRecorded, "draft_open");

  await reset();
  await openMenu('.detail-actions fluent-menu [slot="trigger"]', ".detail-actions fluent-menu-list");
  await page.press("Enter");
  await page.waitFor(callRecorded, "toggle_stale");

  await reset();
  await hover(".folder-row");
  await openMenu('.folder-row fluent-menu [slot="trigger"]', ".folder-row fluent-menu-list");
  await page.press("Enter");
  await page.waitFor(() => document.querySelector("fluent-dialog") !== null);

  await reset();
  await hover(".tab-row");
  await openMenu('.tab-row fluent-menu [slot="trigger"]', ".tab-row fluent-menu-list");
  await page.press("Enter");
  await page.waitFor(() => document.querySelector("fluent-dialog") !== null);
});

test("the page reported no uncaught exceptions", { skip }, () => {
  assert.deepEqual(page.errors, []);
});
