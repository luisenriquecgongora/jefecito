import type { ProjectStatus, TaskEvent } from "./types";

export interface CloseAction {
  /** Button text. */
  label: string;
  /** Column the ticket moves to. */
  status: string;
  /** Tooltip. */
  hint: string;
  /** True when the ticket is closed and the action reopens it. */
  reopen: boolean;
}

/**
 * The one-click close / reopen action shown in the ticket header.
 * Closing is always a person's action (tickets never close on their own), so it has to be
 * easy to find: an open ticket gets "Close ticket" (moves it to the board's Done column), a
 * closed or cancelled one gets "Reopen" (back to the column it was in before closing).
 */
export function closeAction(status: string, statuses: ProjectStatus[], events: TaskEvent[]): CloseAction | null {
  const ordered = [...statuses].sort((a, b) => a.position - b.position);
  const current = ordered.find(s => s.key === status);
  const closed = !!current && (current.isDone || current.isCancelled);
  if (!closed) {
    const done = ordered.find(s => s.isDone);
    if (!done) return null;
    return { label: "✓ Close ticket", status: done.key, hint: `Move to ${done.label} and stop its terminal. It stays in Archive and can be reopened.`, reopen: false };
  }
  const open = new Set(ordered.filter(s => !s.isDone && !s.isCancelled).map(s => s.key));
  const before = [...events]
    .filter(e => e.eventType === "status_changed" && e.toStatus === status && e.fromStatus && open.has(e.fromStatus))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : b.id - a.id))[0]?.fromStatus;
  const target = before || ordered.find(s => open.has(s.key))?.key;
  if (!target) return null;
  const label = ordered.find(s => s.key === target)?.label || target;
  return { label: "↺ Reopen", status: target, hint: `Move back to ${label}.`, reopen: true };
}
