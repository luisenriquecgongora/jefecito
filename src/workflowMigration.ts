import type { ProjectStatus, Task } from "./types";

export interface ColumnMigrationItem {
  fromKey: string;
  fromLabel: string;
  fromColor: string;
  ticketCount: number;
  sampleTicketIds: string[];
  suggestedToKey: string;
  isRemoved: boolean;
}

export function normalizeWorkflowStatuses(draft: ProjectStatus[]): ProjectStatus[] {
  const seen = new Set<string>();
  const out: ProjectStatus[] = [];
  for (const s of draft) {
    const key = (s.key || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "");
    const label = (s.label || "").trim() || key;
    if (!key || !label || seen.has(key)) continue;
    seen.add(key);
    out.push({
      ...s,
      key,
      label,
      description: (s.description || "").trim(),
      color: (s.color || "").trim() || "#7A7F87",
      wipLimit: Math.max(0, Number(s.wipLimit) || 0),
      isDone: Boolean(s.isDone),
      isCancelled: Boolean(s.isCancelled) && !Boolean(s.isDone),
      position: out.length,
    });
  }
  return out;
}

export function suggestTargetStatusKey(
  oldStatus: ProjectStatus | undefined,
  oldKey: string,
  nextStatuses: ProjectStatus[],
): string {
  if (nextStatuses.length === 0) return "";

  // 1. Exact label match (case-insensitive)
  if (oldStatus?.label) {
    const lowerLabel = oldStatus.label.trim().toLowerCase();
    const byLabel = nextStatuses.find(s => s.label.trim().toLowerCase() === lowerLabel);
    if (byLabel) return byLabel.key;
  }

  // 2. Semantic terminal match (isDone / isCancelled)
  if (oldStatus?.isDone) {
    const doneTarget = nextStatuses.find(s => s.isDone);
    if (doneTarget) return doneTarget.key;
  }
  if (oldStatus?.isCancelled) {
    const cancelTarget = nextStatuses.find(s => s.isCancelled);
    if (cancelTarget) return cancelTarget.key;
  }

  // 3. Common workflow alias match
  const aliasGroups: string[][] = [
    ["backlog", "triage", "inbox", "icebox"],
    ["ready", "todo", "to_do", "open", "queued"],
    ["in_progress", "doing", "active", "wip", "working"],
    ["blocked", "on_hold", "waiting", "stuck"],
    ["review", "qa", "testing", "verify", "verification"],
    ["done", "completed", "closed", "shipped"],
    ["cancelled", "canceled", "wont_do", "dropped"],
  ];
  const oldKeyLower = oldKey.toLowerCase();
  const group = aliasGroups.find(g => g.includes(oldKeyLower));
  if (group) {
    const byAlias = nextStatuses.find(s => group.includes(s.key.toLowerCase()));
    if (byAlias) return byAlias.key;
  }

  // 4. Nearest non-terminal column by position, else first column
  const nonTerminal = nextStatuses.filter(s => !s.isDone && !s.isCancelled);
  if (nonTerminal.length > 0) {
    if (oldStatus && typeof oldStatus.position === "number") {
      const idx = Math.min(Math.max(0, oldStatus.position), nonTerminal.length - 1);
      return nonTerminal[idx].key;
    }
    return nonTerminal[0].key;
  }

  return nextStatuses[0].key;
}

export function computeColumnMigrations(
  projectTasks: Task[],
  currentStatuses: ProjectStatus[],
  nextStatuses: ProjectStatus[],
  includeAllOccupied = false,
): ColumnMigrationItem[] {
  const nextKeys = new Set(nextStatuses.map(s => s.key));
  const currentMap: Record<string, ProjectStatus> = {};
  for (const s of currentStatuses) currentMap[s.key] = s;

  const grouped = new Map<string, Task[]>();
  for (const t of projectTasks) {
    if (!includeAllOccupied && nextKeys.has(t.status)) continue;
    const list = grouped.get(t.status);
    if (list) list.push(t);
    else grouped.set(t.status, [t]);
  }

  const items: ColumnMigrationItem[] = [];
  for (const [fromKey, list] of grouped.entries()) {
    if (list.length === 0) continue;
    const oldMeta = currentMap[fromKey];
    const isRemoved = !nextKeys.has(fromKey);
    items.push({
      fromKey,
      fromLabel: oldMeta?.label || fromKey,
      fromColor: oldMeta?.color || "#9AA3AD",
      ticketCount: list.length,
      sampleTicketIds: list.slice(0, 4).map(t => t.id),
      suggestedToKey: isRemoved ? suggestTargetStatusKey(oldMeta, fromKey, nextStatuses) : fromKey,
      isRemoved,
    });
  }

  // Order affected columns by removed-first, then original board position
  items.sort((a, b) => {
    if (a.isRemoved !== b.isRemoved) return a.isRemoved ? -1 : 1;
    const posA = currentMap[a.fromKey]?.position ?? 9999;
    const posB = currentMap[b.fromKey]?.position ?? 9999;
    if (posA !== posB) return posA - posB;
    return a.fromKey.localeCompare(b.fromKey);
  });

  return items;
}

/**
 * Move the item at `from` so it lands before the item currently at `insertBefore`
 * (use `list.length` to move it to the end). Returns a new array; out-of-range
 * or no-op moves return a copy in the original order.
 */
export function moveWorkflowStatus<T>(list: T[], from: number, insertBefore: number): T[] {
  const out = [...list];
  if (from < 0 || from >= out.length) return out;
  const target = Math.max(0, Math.min(insertBefore, out.length));
  if (target === from || target === from + 1) return out;
  const [item] = out.splice(from, 1);
  out.splice(target > from ? target - 1 : target, 0, item);
  return out;
}
