/** Pure helpers for the Trash panel (tested on their own). */

/** "deleted just now / 5 min ago / 3 h ago / 2 d ago" from an ISO time. */
export function trashAge(deletedAt: string, nowMs: number): string {
  const t = Date.parse(deletedAt);
  if (Number.isNaN(t)) return "deleted";
  const mins = Math.max(0, Math.floor((nowMs - t) / 60000));
  if (mins < 1) return "deleted just now";
  if (mins < 60) return `deleted ${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `deleted ${hours} h ago`;
  return `deleted ${Math.floor(hours / 24)} d ago`;
}
