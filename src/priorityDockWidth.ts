/** Width of the right-side Priority Board, which the user can drag (pure helpers, tested on their own). */

export const DEFAULT_DOCK_WIDTH = 296;
export const MIN_DOCK_WIDTH = 220;
export const MAX_DOCK_WIDTH = 640;
/** The dock never takes more than this share of the window, so the board stays usable. */
const MAX_DOCK_SHARE = 0.45;
export const DOCK_WIDTH_KEY = "jefecito.priorityDockWidth";
/** One arrow-key press on the resize handle. */
export const DOCK_KEY_STEP = 16;

/** Keeps the dock between its minimum and what still leaves room for the board in a window this wide. */
export function clampDockWidth(width: number, windowWidth: number): number {
  if (!Number.isFinite(width)) return DEFAULT_DOCK_WIDTH;
  const max = Math.max(MIN_DOCK_WIDTH, Math.min(MAX_DOCK_WIDTH, Math.floor(windowWidth * MAX_DOCK_SHARE)));
  return Math.round(Math.min(max, Math.max(MIN_DOCK_WIDTH, width)));
}

/** Dock width while dragging its left edge: the distance from the pointer to the window's right edge. */
export function dockWidthFromPointer(pointerX: number, windowWidth: number): number {
  return clampDockWidth(windowWidth - pointerX, windowWidth);
}

/** A width saved earlier, or the default when nothing (or garbage) was saved. */
export function parseSavedDockWidth(raw: string | null, windowWidth: number): number {
  const n = raw === null ? NaN : Number(raw);
  return clampDockWidth(Number.isFinite(n) && n > 0 ? n : DEFAULT_DOCK_WIDTH, windowWidth);
}

/** Arrow keys on the handle: left widens the dock (its edge moves left), right narrows it. */
export function dockWidthFromKey(key: string, width: number, windowWidth: number): number | null {
  if (key === "ArrowLeft") return clampDockWidth(width + DOCK_KEY_STEP, windowWidth);
  if (key === "ArrowRight") return clampDockWidth(width - DOCK_KEY_STEP, windowWidth);
  if (key === "Home") return clampDockWidth(DEFAULT_DOCK_WIDTH, windowWidth);
  return null;
}
