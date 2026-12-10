/** How often the board checks whether anyone else changed its data (agents via CLI/API). */
export const LIVE_REFRESH_MS = 3000;

/**
 * What to do with a new data fingerprint: reload the board, wait (the user is typing in a
 * field the reload could overwrite) or nothing (no change, or the first reading).
 */
export function liveRefreshAction(previous: string | null, next: string, userIsTyping: boolean): "reload" | "defer" | "none" {
  if (previous === null || previous === next) return "none";
  return userIsTyping ? "defer" : "reload";
}

/** True when focus is in a form field the user is editing; the terminal's own input does not count. */
export function isEditingField(el: { tagName?: string; isContentEditable?: boolean; closest?: (sel: string) => unknown } | null): boolean {
  if (!el || !el.tagName) return false;
  if (el.closest && el.closest(".xterm")) return false;
  const tag = el.tagName.toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !!el.isContentEditable;
}
