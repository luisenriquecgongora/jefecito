/** Width of the left rail, which the user can drag (pure helpers, tested on their own). */

export const DEFAULT_RAIL_WIDTH = 180;
export const MIN_RAIL_WIDTH = 140;
export const MAX_RAIL_WIDTH = 360;
export const RAIL_WIDTH_KEY = "jefecito.railWidth";

/** Keeps the rail between its minimum and maximum width. */
export function clampRailWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_RAIL_WIDTH;
  return Math.round(Math.min(MAX_RAIL_WIDTH, Math.max(MIN_RAIL_WIDTH, width)));
}

/** Rail width while dragging its right edge: the distance from the layout's left edge to the pointer. */
export function railWidthFromPointer(pointerX: number, layoutLeft: number): number {
  return clampRailWidth(pointerX - layoutLeft);
}

/** A width saved earlier, or the default when nothing (or garbage) was saved. */
export function parseSavedRailWidth(raw: string | null): number {
  const n = raw === null ? NaN : Number(raw);
  return Number.isFinite(n) && n > 0 ? clampRailWidth(n) : DEFAULT_RAIL_WIDTH;
}
