/** Selecting several cards with Ctrl/⌘-click and Shift-click (pure helpers, tested on their own). */

/** Ctrl/⌘-click: adds or removes one card. The open ticket joins the selection the first time. */
export function toggleSelected(selected: string[], id: string, open: string | null): string[] {
  const base = selected.length === 0 && open && open !== id ? [open] : selected;
  return base.includes(id) ? base.filter(x => x !== id) : [...base, id];
}

/** Shift-click: every card between the anchor and this one, in the order they show on screen. */
export function rangeSelected(ordered: string[], anchor: string | null, id: string): string[] {
  const a = anchor ? ordered.indexOf(anchor) : -1;
  const b = ordered.indexOf(id);
  if (a < 0 || b < 0) return [id];
  return ordered.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** Right-click acts on the selection when the card is part of it, otherwise on that card alone. */
export function menuTargets(selected: string[], id: string): string[] {
  return selected.includes(id) ? selected : [id];
}

/** Archive is offered only when every target is finished (done or cancelled), like the column button. */
export function canArchiveAll(tasks: { status: string }[], finished: Set<string>): boolean {
  return tasks.length > 0 && tasks.every(t => finished.has(t.status));
}

/** The ticket a merge keeps by default: the oldest (usually the original; newer ones are the duplicates). */
export function defaultKeep(tasks: { id: string; createdAt: string }[]): string | null {
  return [...tasks].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))[0]?.id ?? null;
}
