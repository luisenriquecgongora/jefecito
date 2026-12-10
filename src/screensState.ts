/** Pure helpers for the ticket Screens tab (kept apart from the component so they can be tested). */
import type { TaskScreen } from "./types";

export type ScreenKind = "before" | "after" | "other";

export const SCREEN_KINDS: { key: ScreenKind; label: string }[] = [
  { key: "before", label: "Before" },
  { key: "after", label: "After" },
  { key: "other", label: "Other" },
];

export interface ScreenGroups {
  before: TaskScreen[];
  after: TaskScreen[];
  other: TaskScreen[];
  /** True when there is something on both sides, so the tab shows them side by side. */
  compare: boolean;
}

/** Splits a ticket's screenshots by kind, oldest first within each. */
export function groupScreens(screens: TaskScreen[]): ScreenGroups {
  const sorted = [...screens].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const before = sorted.filter(s => s.kind === "before");
  const after = sorted.filter(s => s.kind === "after");
  const other = sorted.filter(s => s.kind !== "before" && s.kind !== "after");
  return { before, after, other, compare: before.length > 0 && after.length > 0 };
}

/** Rows that pair the n-th before shot with the n-th after shot; the shorter side is padded with null. */
export function pairRows(g: ScreenGroups): Array<[TaskScreen | null, TaskScreen | null]> {
  const n = Math.max(g.before.length, g.after.length);
  return Array.from({ length: n }, (_, i) => [g.before[i] ?? null, g.after[i] ?? null]);
}

/** The first image among clipboard or drop items, if any. */
export function firstImageFile(items: ArrayLike<{ kind: string; type: string; getAsFile(): File | null }>): File | null {
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.kind === "file" && it.type.startsWith("image/")) return it.getAsFile();
  }
  return null;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const HOW: Record<string, string> = {
  "ui-paste": "Pasted in the app",
  "ui-drop": "Dropped in the app",
  "ui-file": "Added from a file in the app",
  "ui-new-task": "Attached when the ticket was created",
  ui: "Added in the app",
};

/** "3 h ago" style age; empty when the time cannot be read. */
export function timeAgo(then: Date, now: Date): string {
  const ms = now.getTime() - then.getTime();
  if (isNaN(ms)) return "";
  const min = Math.floor(ms / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.floor(h / 24)} d ago`;
}

/** How, by whom and when a shot was attached, in plain words: "Pasted in the app by you · 10 Dec 2026, 08:12 · 3 h ago". */
export function describeAttach(shot: Pick<TaskScreen, "createdBy" | "harness" | "createdAt">, now: Date): string {
  const who = !shot.createdBy || shot.createdBy === "user" ? "you" : shot.createdBy;
  const how = HOW[shot.harness]
    ? `${HOW[shot.harness]} by ${who}`
    : `Added by ${who}${shot.harness ? ` via ${shot.harness === "cli" ? "the CLI" : shot.harness}` : ""}`;
  const when = new Date(shot.createdAt);
  if (isNaN(when.getTime())) return shot.createdAt ? `${how} · ${shot.createdAt}` : how;
  const stamp = when.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  return `${how} · ${stamp} · ${timeAgo(when, now)}`;
}
