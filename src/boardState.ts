// Logic behind a ticket's Board tab (BoardPanel.tsx), kept free of React and
// Excalidraw so it can be tested: when to save, and where dropped-in
// screenshots go on the canvas.

/** Wait this long after the last change before saving the board. */
export const SAVE_DELAY_MS = 800;

/** Widest a screenshot is placed on the board; the user can resize it after. */
export const IMAGE_MAX_WIDTH = 480;
export const IMAGE_GAP = 40;

/**
 * Fingerprint of what is on the board. Excalidraw calls onChange on every
 * pointer move and selection; the board is saved only when this changes.
 */
export function boardKey(elementsVersion: number, fileIds: string[]): string {
  return `${elementsVersion}:${[...fileIds].sort().join(",")}`;
}

export function needsSave(lastSavedKey: string | null, key: string): boolean {
  return lastSavedKey !== key;
}

export interface Box { x: number; y: number; width: number; height: number }

/** Smallest box around the drawn elements, or null on an empty board. */
export function contentBounds(elements: readonly Box[]): Box | null {
  if (!elements.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const e of elements) {
    // Lines and arrows can have negative sizes: their box runs from x to x+width either way.
    const x1 = Math.min(e.x, e.x + e.width), x2 = Math.max(e.x, e.x + e.width);
    const y1 = Math.min(e.y, e.y + e.height), y2 = Math.max(e.y, e.y + e.height);
    minX = Math.min(minX, x1); minY = Math.min(minY, y1);
    maxX = Math.max(maxX, x2); maxY = Math.max(maxY, y2);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * Where to put new screenshots: in one row below whatever is already on the
 * board (so nothing is covered), each scaled down to IMAGE_MAX_WIDTH.
 */
export function placeImages(existing: Box | null, sizes: { width: number; height: number }[]): Box[] {
  let x = existing ? existing.x : 0;
  const y = existing ? existing.y + existing.height + IMAGE_GAP * 2 : 0;
  return sizes.map(s => {
    const scale = s.width > IMAGE_MAX_WIDTH ? IMAGE_MAX_WIDTH / s.width : 1;
    const box = { x, y, width: Math.round(s.width * scale), height: Math.round(s.height * scale) };
    x += box.width + IMAGE_GAP;
    return box;
  });
}

/** Screenshots not on the board yet: a screenshot's file id on the board is its screen id. */
export function screensToAdd<T extends { id: string }>(screens: T[], fileIdsOnBoard: Iterable<string>): T[] {
  const have = new Set(fileIdsOnBoard);
  return screens.filter(s => !have.has(s.id));
}

export type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "saved"; at: number } | { kind: "error"; message: string };

export function saveLabel(s: SaveState): string {
  switch (s.kind) {
    case "idle": return "";
    case "saving": return "Saving…";
    case "saved": return "Saved";
    case "error": return `Not saved: ${s.message}`;
  }
}
