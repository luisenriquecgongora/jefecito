/** Width of the ticket side panel, which the user can drag (pure helpers, tested on their own). */

export const DEFAULT_PANEL_WIDTH = 390;
export const MIN_PANEL_WIDTH = 320;
const MAX_PANEL_WIDTH = 1000;
/** The narrowest board worth keeping beside the panel; the left rail's own width is added on top. */
const MIN_BOARD_WIDTH = 360;
const DEFAULT_RAIL = 180;
/** At or below this window width the panel sits under the board instead of beside it (matches styles.css). */
export const STACKED_MAX_WIDTH = 900;
export const PANEL_WIDTH_KEY = "jefecito.detailPanelWidth";

/** Keeps the panel between its minimum and what leaves the board usable in a window this wide. */
export function clampPanelWidth(width: number, windowWidth: number, railWidth = DEFAULT_RAIL): number {
  const max = Math.max(MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, windowWidth - railWidth - MIN_BOARD_WIDTH));
  if (!Number.isFinite(width)) return DEFAULT_PANEL_WIDTH;
  return Math.round(Math.min(max, Math.max(MIN_PANEL_WIDTH, width)));
}

/** Panel width while dragging its left edge: the distance from the pointer to the layout's right edge. */
export function widthFromPointer(pointerX: number, layoutRight: number, windowWidth: number, railWidth = DEFAULT_RAIL): number {
  return clampPanelWidth(layoutRight - pointerX, windowWidth, railWidth);
}

/** A width saved earlier, or the default when nothing (or garbage) was saved. */
export function parseSavedWidth(raw: string | null, windowWidth: number, railWidth = DEFAULT_RAIL): number {
  const n = raw === null ? NaN : Number(raw);
  return clampPanelWidth(Number.isFinite(n) && n > 0 ? n : DEFAULT_PANEL_WIDTH, windowWidth, railWidth);
}

/* Narrow windows stack the panel under the board; then its height is what gets dragged. */

export const MIN_PANEL_HEIGHT = 160;
/** Board rows always kept visible above the stacked panel. */
const MIN_BOARD_HEIGHT = 140;
export const PANEL_HEIGHT_KEY = "jefecito.detailPanelHeight";

/** The stacked panel's starting height: 40% of the layout, as before it could be dragged. */
export function defaultPanelHeight(layoutHeight: number): number {
  return clampPanelHeight(layoutHeight * 0.4, layoutHeight);
}

/** Keeps the stacked panel between its minimum and what leaves some board above it. */
export function clampPanelHeight(height: number, layoutHeight: number): number {
  const max = Math.max(MIN_PANEL_HEIGHT, layoutHeight - MIN_BOARD_HEIGHT);
  if (!Number.isFinite(height)) return Math.round(Math.min(max, Math.max(MIN_PANEL_HEIGHT, layoutHeight * 0.4)));
  return Math.round(Math.min(max, Math.max(MIN_PANEL_HEIGHT, height)));
}

/** Stacked panel height while dragging its top edge: the distance from the pointer to the layout's bottom. */
export function heightFromPointer(pointerY: number, layoutBottom: number, layoutHeight: number): number {
  return clampPanelHeight(layoutBottom - pointerY, layoutHeight);
}

/** A height saved earlier, or the default when nothing (or garbage) was saved. */
export function parseSavedHeight(raw: string | null, layoutHeight: number): number {
  const n = raw === null ? NaN : Number(raw);
  return Number.isFinite(n) && n > 0 ? clampPanelHeight(n, layoutHeight) : defaultPanelHeight(layoutHeight);
}
