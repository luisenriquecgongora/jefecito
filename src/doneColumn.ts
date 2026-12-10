import type { Task } from "./types";

/** How many finished cards a Done (or Cancelled) column shows before "Show all". */
export const DONE_COLUMN_LIMIT = 10;

type FinishedCard = Pick<Task, "id" | "completedAt" | "updatedAt" | "archivedAt">;

function finishedAt(t: FinishedCard): string {
  return t.completedAt || t.updatedAt || "";
}

/** Newest finished first; ties keep a stable order by ID. */
export function newestFinishedFirst<T extends FinishedCard>(items: T[]): T[] {
  return [...items].sort((a, b) => finishedAt(b).localeCompare(finishedAt(a)) || a.id.localeCompare(b.id));
}

export interface CollapsedColumn<T> {
  shown: T[];
  /** Cards left out until the person clicks "Show all". */
  hiddenCount: number;
}

/** A finished column shows only its most recent cards unless expanded. */
export function collapseFinishedColumn<T extends FinishedCard>(
  items: T[],
  showAll: boolean,
  limit = DONE_COLUMN_LIMIT,
): CollapsedColumn<T> {
  const sorted = newestFinishedFirst(items);
  if (showAll || sorted.length <= limit) return { shown: sorted, hiddenCount: 0 };
  return { shown: sorted.slice(0, limit), hiddenCount: sorted.length - limit };
}

/** IDs the column's "Archive" button sends to Archive: every card still on the board. */
export function archivableIds(items: FinishedCard[]): string[] {
  return items.filter(t => !t.archivedAt).map(t => t.id);
}

/** Text for the button's confirm step. */
export function archivePrompt(count: number, columnLabel: string): string {
  const what = count === 1 ? "1 ticket" : `${count} tickets`;
  return `Send ${what} in "${columnLabel}" to Archive? They stay in Archive, keep their history, and can be restored to the board in one click. Their open terminals are stopped.`;
}

export interface ArchiveAction {
  /** Button text. */
  label: string;
  /** true sends the ticket to Archive, false restores it to the board. */
  archive: boolean;
  /** Tooltip. */
  hint: string;
}

/**
 * The one-ticket Archive / Restore button in the ticket header. Only finished (done or
 * cancelled) tickets can be archived, and only by a click: open tickets get no button.
 */
export function archiveAction(t: Pick<Task, "archivedAt">, finished: boolean): ArchiveAction | null {
  if (!finished) return null;
  if (t.archivedAt) {
    return { label: "↩ Restore", archive: false, hint: "Put this ticket back on the board. It keeps its status." };
  }
  return { label: "🗄 Archive", archive: true, hint: "Send only this ticket to Archive and stop its terminal. Nothing is deleted; restore it from Archive or here." };
}
