// Browser harness for web/test/menus.browser.test.mjs. It starts the real main view from web/src
// with a fixed fixture: one database, one folder, 40 entries. The Tauri backend is replaced by
// tauri-stub.ts, which forwards every invoke to window.__harness.invoke defined below.

import type { Draft, DraftEntry, DraftMode, EntryDetail, EntrySummary, FolderOption, GroupItem, MainView } from "../../src/api";
import { isOverlayOpen } from "../../src/dialogs";
import { registerFluent } from "../../src/fluent";
import { nav } from "../../src/nav";
import { initTheme } from "../../src/theme";
import { mainKeydown, renderMain } from "../../src/views/main";

type Call = { cmd: string; args: unknown };

interface Harness {
  calls: Call[];
  view: MainView;
  invoke: (cmd: string, args?: unknown) => Promise<unknown>;
}

declare global {
  interface Window {
    __harness: Harness;
  }
}

const ENTRY_COUNT = 40;

function summaryOf(i: number): EntrySummary {
  const id = `e${i}`;
  if (i === 2) {
    return { id, title: "Notes document", username: "", url: "", stale: false, folder: null, document: true, attachmentCount: 0 };
  }
  return {
    id,
    title: `Account ${i}`,
    username: i === 1 ? "" : `user${i}`,
    url: `https://example.com/${i}`,
    stale: false,
    folder: null,
    document: false,
    attachmentCount: 0,
  };
}

const entries: EntrySummary[] = Array.from({ length: ENTRY_COUNT }, (_, i) => summaryOf(i));

function detailFor(id: string): EntryDetail {
  const s = entries.find((e) => e.id === id);
  if (!s) throw new Error(`no fixture entry ${id}`);
  return {
    id: s.id,
    title: s.title,
    username: s.username,
    url: s.url,
    notes: "",
    tags: [],
    stale: s.stale,
    inBin: false,
    folder: null,
    folderPath: null,
    modified: "2026-01-01 10:00",
    hasPassword: !s.document,
    hasRecoveryPin: false,
    recoveryPhone: "",
    hasSecurityQuestions: false,
    custom: [],
    attachments: [],
    document: s.document,
    autotypeSequence: "",
    autotypeWindows: [],
    historyCount: 0,
  };
}

const folder: GroupItem = { id: "g1", parent: null, name: "Email", depth: 0, entryCount: 0, color: null };

const view: MainView = {
  tabs: [{ name: "Test vault", path: "C:/test/vault.kdbx", saving: false, unsaved: false }],
  activeTab: 0,
  folders: [folder],
  filter: { kind: "all" },
  counts: { all: ENTRY_COUNT, notWorking: 0, documents: 1, recycleBin: 0 },
  search: "",
  entries,
  selectedEntry: "e0",
  detail: detailFor("e0"),
  saveError: null,
  notesMonospace: false,
  recycleBinEnabled: true,
  tileColors: "folder",
};

const draftFolders: FolderOption[] = [
  { id: "root", name: "No folder", depth: 0, isRecycleBin: false },
  { id: "g1", name: "Email", depth: 1, isRecycleBin: false },
];

function draftFor(mode: DraftMode, id: string | null): Draft {
  const d = id === null ? null : detailFor(id);
  const entry: DraftEntry = {
    id: d?.id ?? null,
    group: "root",
    title: d?.title ?? "",
    url: d?.url ?? "",
    username: d?.username ?? "",
    password: d === null ? "" : `secret-${d.id}`,
    recoveryPin: "",
    recoveryPhone: d?.recoveryPhone ?? "",
    securityQuestions: "",
    notes: d?.notes ?? "",
    tags: d?.tags.join(", ") ?? "",
    autotypeSequence: d?.autotypeSequence ?? "",
    autotypeWindows: d?.autotypeWindows.join("\n") ?? "",
    custom: [],
    document: mode === "addDocument" || (d?.document ?? false),
    removeFiles: [],
  };
  return { folders: draftFolders, gen: { length: 20, digits: true, symbols: true }, entry };
}

const calls: Call[] = [];

async function invoke(cmd: string, args?: unknown): Promise<unknown> {
  calls.push({ cmd, args });
  const a = (args ?? {}) as { id?: string; mode?: DraftMode };
  switch (cmd) {
    case "select_entry":
      view.selectedEntry = a.id ?? null;
      view.detail = view.selectedEntry === null ? null : detailFor(view.selectedEntry);
      return structuredClone(view);
    case "toggle_stale": {
      const s = entries.find((e) => e.id === view.selectedEntry);
      if (s) s.stale = !s.stale;
      if (view.detail) view.detail.stale = !view.detail.stale;
      return structuredClone(view);
    }
    case "draft_open":
      return draftFor(a.mode ?? "add", a.mode === "edit" ? view.selectedEntry : null);
    case "find_duplicate":
      return null;
    case "set_draft_pending":
      return undefined;
    case "copy_field":
    case "copy_text":
      return 10;
    default:
      return structuredClone(view);
  }
}

window.__harness = { calls, view, invoke };

document.documentElement.dataset.os = "windows";
document.documentElement.dataset.backdrop = "false";
initTheme("windows");

document.addEventListener("contextmenu", (event) => {
  const editable = event.composedPath().some(
    (node) => node instanceof HTMLElement && (node.matches("input, textarea") || node.isContentEditable),
  );
  if (!editable) event.preventDefault();
});

document.addEventListener("keydown", (event) => {
  if (isOverlayOpen()) return;
  mainKeydown(event);
});

async function start(): Promise<void> {
  await registerFluent();
  const root = document.getElementById("app") as HTMLElement;
  nav.main = (next) => renderMain(root, structuredClone(next));
  nav.main(view);
}

void start();
