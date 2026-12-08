/** Stored priority keys, most urgent first (P0-P3 are accepted as input aliases). */
export type Priority = "urgent" | "high" | "normal" | "low";

/** Display names for the stored priority keys. */
export const PRIORITY_LABELS: Record<Priority, string> = {
  urgent: "Urgent",
  high: "High",
  normal: "Normal",
  low: "Low",
};

const ALIASES: Record<Priority, string[]> = {
  urgent: ["urgent", "p0", "0", "critical", "blocker", "sev0", "sev1", "highest"],
  high: ["high", "p1", "1", "important", "major"],
  normal: ["normal", "p2", "2", "medium", "med", "default", "moderate"],
  low: ["low", "p3", "3", "minor", "trivial", "lowest"],
};

/** The priority key for `raw` (P0-P3 and common synonyms accepted), or null if it is not one. */
export function priorityKey(raw: unknown): Priority | null {
  const s = String(raw ?? "").trim().toLowerCase();
  for (const key of Object.keys(ALIASES) as Priority[]) {
    if (ALIASES[key].includes(s)) return key;
  }
  return null;
}

/** Sort rank, most urgent first; anything unknown ranks as normal. */
export function priorityRank(raw?: string | null): number {
  return ["urgent", "high", "normal", "low"].indexOf(priorityKey(raw) ?? "normal");
}

export function priorityLabel(raw?: string | null): string {
  const key = priorityKey(raw);
  return key ? PRIORITY_LABELS[key] : String(raw ?? "");
}

/** Lists show a badge only when priority differs from the default, so Normal stays quiet. */
export function showPriorityBadge(raw?: string | null): boolean {
  return (priorityKey(raw) ?? "normal") !== "normal";
}
