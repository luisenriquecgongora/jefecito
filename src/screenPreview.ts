/** Slides of the screenshot preview opened from a card thumbnail (pure helpers, tested on their own). */
import type { TaskScreen } from "./types";

export type PreviewSlide =
  | { type: "compare"; before: TaskScreen; after: TaskScreen }
  | { type: "shot"; shot: TaskScreen };

const newestFirst = (a: TaskScreen, b: TaskScreen) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);

/**
 * With a before and an after, the preview opens on the two compared (newest of each); then every
 * screenshot on its own: afters, others, befores, newest first in each.
 */
export function previewSlides(screens: TaskScreen[]): PreviewSlide[] {
  const of = (kind: string) => screens.filter(s => (kind === "other" ? s.kind !== "before" && s.kind !== "after" : s.kind === kind)).sort(newestFirst);
  const after = of("after"), other = of("other"), before = of("before");
  const slides: PreviewSlide[] = [];
  if (before.length && after.length) slides.push({ type: "compare", before: before[0], after: after[0] });
  for (const shot of [...after, ...other, ...before]) slides.push({ type: "shot", shot });
  return slides;
}

/** Next or previous slide, wrapping around. */
export function stepSlide(index: number, delta: number, count: number): number {
  if (count <= 0) return 0;
  return (((index + delta) % count) + count) % count;
}
