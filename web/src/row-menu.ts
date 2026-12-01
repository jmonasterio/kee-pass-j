// Right-click menu on an account row: which items apply to the row, and the selection step that
// runs before the menu opens. No DOM or Tauri imports, so web/test can run it.

import type { EntrySummary, Id } from "./api";

export interface RowMenuItems {
  password: boolean;
  username: boolean;
  autotype: boolean;
}

/** A document has no login: no password to copy and nothing for Auto-Type to type. A login with
 *  an empty username has nothing to copy under Copy username. */
export function rowMenuItems(entry: Pick<EntrySummary, "document" | "username">): RowMenuItems {
  return {
    password: !entry.document,
    username: entry.username !== "",
    autotype: !entry.document,
  };
}

export interface SelectSteps {
  /** Id of the entry the details pane shows, or null. */
  selectedId(): Id | null;
  /** A new entry is being written in the pane; it has no id yet. */
  newDraft(): boolean;
  /** Settles unsaved edits first. False when the user chose Stay. */
  leave(): Promise<boolean>;
  select(id: Id): Promise<void>;
}

/** Selects the row as a left click does, then reports whether `id` is the shown entry. False (Stay,
 *  or a selection that did not take) means the menu must not open, since its items act on the
 *  shown entry. */
export async function selectForMenu(id: Id, steps: SelectSteps): Promise<boolean> {
  if (steps.selectedId() === id && !steps.newDraft()) return true;
  if (!(await steps.leave())) return false;
  await steps.select(id);
  return steps.selectedId() === id;
}

/** The keys that open a context menu from the keyboard: the Menu key, and Shift+F10. */
export function isMenuKey(event: Pick<KeyboardEvent, "key" | "shiftKey" | "ctrlKey" | "altKey" | "metaKey">): boolean {
  if (event.ctrlKey || event.altKey || event.metaKey) return false;
  return event.shiftKey ? event.key === "F10" : event.key === "ContextMenu";
}
