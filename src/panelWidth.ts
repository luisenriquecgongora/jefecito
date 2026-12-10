/** Width of the ticket side panel, which the user can drag (pure helpers, tested on their own). */

export const DEFAULT_PANEL_WIDTH = 390;
export const MIN_PANEL_WIDTH = 320;
const MAX_PANEL_WIDTH = 1000;
/** The left rail (180px) plus the narrowest board worth keeping (360px). */
const RESERVED_FOR_BOARD = 540;
export const PANEL_WIDTH_KEY = "jefecito.detailPanelWidth";

/** Keeps the panel between its minimum and what leaves the board usable in a window this wide. */
export function clampPanelWidth(width: number, windowWidth: number): number {
  const max = Math.max(MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, windowWidth - RESERVED_FOR_BOARD));
  if (!Number.isFinite(width)) return DEFAULT_PANEL_WIDTH;
  return Math.round(Math.min(max, Math.max(MIN_PANEL_WIDTH, width)));
}

/** Panel width while dragging its left edge: the distance from the pointer to the layout's right edge. */
export function widthFromPointer(pointerX: number, layoutRight: number, windowWidth: number): number {
  return clampPanelWidth(layoutRight - pointerX, windowWidth);
}

/** A width saved earlier, or the default when nothing (or garbage) was saved. */
export function parseSavedWidth(raw: string | null, windowWidth: number): number {
  const n = raw === null ? NaN : Number(raw);
  return Number.isFinite(n) && n > 0 ? clampPanelWidth(n, windowWidth) : clampPanelWidth(DEFAULT_PANEL_WIDTH, windowWidth);
}
