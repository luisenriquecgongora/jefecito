/** Pure maths for a horizontally scrolling tab bar and the ticket full view (tested on their own). */

/** Which edges hide tabs, so the bar can fade them. 1px of slack absorbs rounding. */
export function edgeFades(scrollLeft: number, scrollWidth: number, clientWidth: number): { left: boolean; right: boolean } {
  return { left: scrollLeft > 1, right: scrollLeft + clientWidth < scrollWidth - 1 };
}

/**
 * How far a wheel event should scroll the bar sideways. Most mice only have a vertical wheel,
 * so the larger of the two deltas wins. Returns 0 when the bar is already at that end, so the
 * event can fall through and scroll the panel instead.
 */
export function wheelScroll(deltaX: number, deltaY: number, scrollLeft: number, scrollWidth: number, clientWidth: number): number {
  const delta = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
  const max = Math.max(0, scrollWidth - clientWidth);
  const next = Math.min(max, Math.max(0, scrollLeft + delta));
  return next - scrollLeft;
}

/** The scrollLeft that brings a tab fully into view (with `margin` px to spare), or the current one if it already is. */
export function scrollToReveal(tabLeft: number, tabWidth: number, scrollLeft: number, clientWidth: number, margin = 24): number {
  if (tabLeft - margin < scrollLeft) return Math.max(0, tabLeft - margin);
  if (tabLeft + tabWidth + margin > scrollLeft + clientWidth) return tabLeft + tabWidth + margin - clientWidth;
  return scrollLeft;
}

/**
 * Whether Esc should leave the ticket full view. It must not when Esc belongs to something else:
 * the terminal (vim, claude and other programs use Esc), a field being edited, or an overlay
 * (plan full view, image viewer, expanded terminal) that closes first.
 */
export function escLeavesFullView(ctx: { inTerminal: boolean; inEditable: boolean; overlayOpen: boolean }): boolean {
  return !ctx.inTerminal && !ctx.inEditable && !ctx.overlayOpen;
}

/** The name to save when an inline tab rename ends, or null when nothing should change (blank or same). */
export function tabRenameTarget(draft: string, current: string): string | null {
  const name = draft.replace(/\s+/g, " ").trim();
  return name && name !== current ? name : null;
}
