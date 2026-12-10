/** Screenshot thumbnails on board cards (pure helpers, tested on their own). */

/** Off, the newest screenshot only, or the newest before fading into the newest after on hover. */
export type CardScreensMode = "off" | "thumb" | "compare";
export const CARD_SCREENS_CHOICES: { value: CardScreensMode; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "thumb", label: "Thumbnail" },
  { value: "compare", label: "Before → after" },
];
const KEY = (board: string) => `jefecito.cardScreens.${board}`;

export function loadCardScreens(store: Pick<Storage, "getItem">, board: string): CardScreensMode {
  const v = store.getItem(KEY(board));
  return v === "off" || v === "thumb" || v === "compare" ? v : "compare";
}

export function saveCardScreens(store: Pick<Storage, "setItem">, board: string, mode: CardScreensMode): void {
  store.setItem(KEY(board), mode);
}

/** What a card shows: its picture, plus a before to fade from when there is a real pair. */
export function cardThumbIds(
  t: { cardScreenId?: string | null; beforeScreenId?: string | null },
  mode: CardScreensMode,
): { main: string; before: string | null } | null {
  if (mode === "off" || !t.cardScreenId) return null;
  const pair = mode === "compare" && !!t.beforeScreenId && t.beforeScreenId !== t.cardScreenId;
  return { main: t.cardScreenId, before: pair ? t.beforeScreenId! : null };
}

/** Width and height of a thumbnail that fits in max x max, never enlarged. */
export const THUMB_MAX = 240;
export function thumbSize(width: number, height: number, max = THUMB_MAX): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: max, height: max };
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
