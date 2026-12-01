// Tests for web/src/row-menu.ts: which right-click items apply to a row, and the selection step
// that runs before the menu opens. The module is bundled with esbuild and imported directly.
// Run: npm test

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

let rowMenuItems;
let selectForMenu;
let isMenuKey;
let outDir;

before(async () => {
  outDir = mkdtempSync(join(tmpdir(), "row-menu-test-"));
  const outfile = join(outDir, "row-menu.mjs");
  await build({
    entryPoints: [fileURLToPath(new URL("../src/row-menu.ts", import.meta.url))],
    bundle: true,
    format: "esm",
    platform: "neutral",
    mainFields: ["module", "main"],
    outfile,
    logLevel: "silent",
  });
  ({ rowMenuItems, selectForMenu, isMenuKey } = await import(pathToFileURL(outfile).href));
});

after(() => { if (outDir) rmSync(outDir, { recursive: true, force: true }); });

/** Steps whose selection state is a plain variable; `leave` answers `stay`. */
function steps({ shown = null, newDraft = false, leaveResult = true, selectTakes = true } = {}) {
  const log = { leave: 0, select: [] };
  let current = shown;
  return {
    log,
    selectedId: () => current,
    newDraft: () => newDraft,
    leave: async () => { log.leave += 1; return leaveResult; },
    select: async (id) => { log.select.push(id); if (selectTakes) current = id; },
  };
}

test("rowMenuItems offers the items each row kind has", () => {
  const cases = [
    { name: "a login with a username offers password, username and Auto-Type", entry: { document: false, username: "alice" }, want: { password: true, username: true, autotype: true } },
    { name: "a document offers no password, username or Auto-Type", entry: { document: true, username: "" }, want: { password: false, username: false, autotype: false } },
    { name: "a login with an empty username offers no Copy username", entry: { document: false, username: "" }, want: { password: true, username: false, autotype: true } },
  ];
  for (const { name, entry, want } of cases) assert.deepEqual(rowMenuItems(entry), want, name);
});

test("right-click on the entry already shown opens the menu without leave or select", async () => {
  const s = steps({ shown: "a" });
  assert.equal(await selectForMenu("a", s), true);
  assert.equal(s.log.leave, 0);
  assert.deepEqual(s.log.select, []);
});

test("right-click on the shown row while a new entry is being written leaves it first", async () => {
  const s = steps({ shown: "a", newDraft: true });
  assert.equal(await selectForMenu("a", s), true);
  assert.equal(s.log.leave, 1);
  assert.deepEqual(s.log.select, ["a"]);
});

test("Stay on the unsaved-changes dialog keeps the shown entry and opens no menu", async () => {
  const s = steps({ shown: "a", leaveResult: false });
  assert.equal(await selectForMenu("b", s), false);
  assert.deepEqual(s.log.select, []);
});

test("Discard then select shows the clicked row and opens the menu", async () => {
  const s = steps({ shown: "a" });
  assert.equal(await selectForMenu("b", s), true);
  assert.deepEqual(s.log.select, ["b"]);
});

test("a selection that does not take leaves the old entry shown, so no menu opens", async () => {
  const s = steps({ shown: "a", selectTakes: false });
  assert.equal(await selectForMenu("b", s), false);
  assert.deepEqual(s.log.select, ["b"]);
});

const key = (key, mods = {}) => ({ key, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...mods });

test("the Menu key and Shift+F10 open the row menu", () => {
  assert.equal(isMenuKey(key("ContextMenu")), true);
  assert.equal(isMenuKey(key("F10", { shiftKey: true })), true);
});

test("F10 alone, the Menu key with Shift, and other keys do not open the row menu", () => {
  assert.equal(isMenuKey(key("F10")), false);
  assert.equal(isMenuKey(key("ContextMenu", { shiftKey: true })), false);
  assert.equal(isMenuKey(key("Enter")), false);
});

test("Ctrl, Alt or Meta with either key does not open the row menu", () => {
  for (const mod of ["ctrlKey", "altKey", "metaKey"]) {
    assert.equal(isMenuKey(key("ContextMenu", { [mod]: true })), false, mod);
    assert.equal(isMenuKey(key("F10", { shiftKey: true, [mod]: true })), false, mod);
  }
});
