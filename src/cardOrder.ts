import type { Task } from "./types";

export type DropSide = "before" | "after";

/** Upper half of a card drops before it; lower half drops after it. */
export function dropSide(clientY: number, rect: { top: number; height: number }): DropSide {
  return clientY < rect.top + rect.height / 2 ? "before" : "after";
}

/**
 * Full destination-column ticket order after dropping `draggedId` into `targetStatus`
 * (relative to `targetId` on `side`, or appended to the end when `targetId` is omitted).
 * Built from the project's full task list so cards hidden by filters keep their spots.
 * Returns null for a no-op drop onto the card itself.
 */
export function computeColumnOrder(
  projectTasks: readonly Pick<Task, "id" | "status">[],
  targetStatus: string,
  draggedId: string,
  targetId?: string,
  side: DropSide = "after",
): string[] | null {
  if (targetId && targetId === draggedId) return null;
  const ordered = projectTasks
    .filter(t => t.status === targetStatus && t.id !== draggedId)
    .map(t => t.id);
  let at = ordered.length;
  if (targetId) {
    const idx = ordered.indexOf(targetId);
    if (idx >= 0) at = side === "before" ? idx : idx + 1;
  }
  ordered.splice(at, 0, draggedId);
  return ordered;
}

/**
 * Optimistically moves `draggedId` in a task array so the card appears in its new
 * spot immediately before the backend reload finishes. Updates `boardPosition` for
 * cards in `targetStatus` from `orderedIds` when provided.
 */
export function applyCardMove<T extends Pick<Task, "id" | "status" | "updatedAt" | "boardPosition">>(
  list: readonly T[],
  targetStatus: string,
  draggedId: string,
  targetId?: string,
  side: DropSide = "after",
  orderedIds?: readonly string[],
  nowIso: string = new Date().toISOString(),
): T[] {
  if (targetId && targetId === draggedId) return [...list];
  const from = list.findIndex(t => t.id === draggedId);
  if (from < 0) return [...list];
  const next = [...list];
  const [card] = next.splice(from, 1);
  const statusChanged = card.status !== targetStatus;
  const moved: T = statusChanged ? { ...card, status: targetStatus, updatedAt: nowIso } : card;
  const tIdx = targetId ? next.findIndex(t => t.id === targetId) : -1;
  if (tIdx < 0) next.push(moved);
  else next.splice(side === "before" ? tIdx : tIdx + 1, 0, moved);
  if (!orderedIds) return next;
  const posById = new Map<string, number>();
  orderedIds.forEach((id, i) => posById.set(id, i));
  return next.map(t => {
    if (t.status !== targetStatus) return t;
    const pos = posById.get(t.id);
    return pos === undefined || t.boardPosition === pos ? t : { ...t, boardPosition: pos };
  });
}
