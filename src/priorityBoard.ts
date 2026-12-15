import type { PriorityGoal, PriorityItem, Project, Task } from "./types";

export type FocusCap = 3 | 5 | 0;

export const PRIORITY_DOCK_OPEN_KEY = "jefecito.priorityBoard.open";
export const PRIORITY_FOCUS_CAP_KEY = "jefecito.priorityBoard.focusCap";

export const GOAL_COLORS = [
  "#EA6A35", // Terracotta
  "#0EA5E9", // Sky
  "#10B981", // Emerald
  "#8B5CF6", // Violet
  "#F59E0B", // Amber
  "#EC4899", // Rose
] as const;

export function parseFocusCap(raw: string | null | undefined): FocusCap {
  if (raw === "5") return 5;
  if (raw === "0") return 0;
  return 3;
}

export function nextFocusCap(cap: FocusCap): FocusCap {
  if (cap === 3) return 5;
  if (cap === 5) return 0;
  return 3;
}

export interface HydratedPriorityItem {
  item: PriorityItem;
  /** 1-based rank among active (uncompleted) items; null when completed. */
  rank: number | null;
  /** True when the item is done (either manually checked or linked ticket is closed/archived). */
  effectiveDone: boolean;
  /** Live linked task when kind === "ticket" and the task exists. */
  task: Task | null;
  /** Live project name / prefix when linked to a ticket. */
  projectName: string | null;
  projectPrefix: string | null;
  /** Live human-readable status label for linked tickets. */
  statusLabel: string | null;
  /** Matched North Star goal, if assigned. */
  goal: PriorityGoal | null;
  /** Effective display title (live ticket title when linked, else stored freeform title). */
  displayTitle: string;
}

function isTaskFinished(task: Task, project?: Project): boolean {
  if (task.archivedAt) return true;
  const st = project?.statuses?.find(s => s.key === task.status);
  if (st?.isDone || st?.isCancelled) return true;
  const k = (task.status || "").toLowerCase();
  return k === "done" || k === "cancelled" || k === "canceled";
}

/**
 * Hydrates stored priority items against live cross-board tasks and goals.
 * Preserves forced 1..N rank ordering for active items and pushes completed items cleanly below.
 */
export function hydratePriorityItems(
  items: readonly PriorityItem[],
  goals: readonly PriorityGoal[],
  allTasks: readonly Task[],
  projects: readonly Project[],
): { active: HydratedPriorityItem[]; completed: HydratedPriorityItem[] } {
  const goalById = new Map(goals.map(g => [g.id, g]));
  const taskById = new Map(allTasks.map(t => [t.id, t]));
  const projectById = new Map(projects.map(p => [p.id, p]));

  const sorted = [...items].sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt));
  const active: HydratedPriorityItem[] = [];
  const completed: HydratedPriorityItem[] = [];

  for (const item of sorted) {
    const task = item.taskId ? (taskById.get(item.taskId) || null) : null;
    const proj = task ? projectById.get(task.projectId) : undefined;
    const st = task && proj?.statuses ? proj.statuses.find(s => s.key === task.status) : undefined;
    const effectiveDone = item.completed || Boolean(task && isTaskFinished(task, proj));
    const hydrated: HydratedPriorityItem = {
      item,
      rank: null,
      effectiveDone,
      task,
      projectName: proj?.name || null,
      projectPrefix: proj?.ticketPrefix || null,
      statusLabel: st?.label || task?.status || null,
      goal: item.goalId ? (goalById.get(item.goalId) || null) : null,
      displayTitle: task?.title || item.title,
    };
    if (effectiveDone) completed.push(hydrated);
    else active.push(hydrated);
  }

  active.forEach((h, i) => { h.rank = i + 1; });
  return { active, completed };
}

/** Pure forced-ranking reorder: moves `dragId` before or after `targetId` in an ordered ID array. */
export function reorderPriorityIds(
  ids: readonly string[],
  dragId: string,
  targetId: string,
  side: "before" | "after" = "before",
): string[] {
  if (dragId === targetId) return [...ids];
  const from = ids.indexOf(dragId);
  const toRaw = ids.indexOf(targetId);
  if (from < 0 || toRaw < 0) return [...ids];
  const next = ids.filter(id => id !== dragId);
  const targetIdx = next.indexOf(targetId);
  const insertAt = side === "after" ? targetIdx + 1 : targetIdx;
  next.splice(insertAt, 0, dragId);
  return next;
}

/** Moves an item up/down by one slot or straight to rank #1. */
export function nudgePriorityId(ids: readonly string[], id: string, dir: "up" | "down" | "top"): string[] {
  const idx = ids.indexOf(id);
  if (idx < 0) return [...ids];
  if (dir === "top") return [id, ...ids.filter(x => x !== id)];
  const nextIdx = dir === "up" ? idx - 1 : idx + 1;
  if (nextIdx < 0 || nextIdx >= ids.length) return [...ids];
  const next = [...ids];
  [next[idx], next[nextIdx]] = [next[nextIdx], next[idx]];
  return next;
}

/** Computes how many items in the current Focus Zone (top `focusCap`) are aligned to a North Star goal. */
export function focusAlignmentSummary(active: readonly HydratedPriorityItem[], focusCap: FocusCap): {
  focusCount: number;
  alignedCount: number;
} {
  const slice = focusCap > 0 ? active.slice(0, focusCap) : active;
  return {
    focusCount: slice.length,
    alignedCount: slice.filter(h => Boolean(h.goal)).length,
  };
}

/** Filters cross-board tickets for the "+ Import ticket" picker (excluding already-pinned & finished tickets). */
export function searchImportableTickets(
  allTasks: readonly Task[],
  projects: readonly Project[],
  pinnedTaskIds: ReadonlySet<string>,
  query: string,
  limit = 24,
): Array<{ task: Task; projectName: string; statusLabel: string }> {
  const q = query.trim().toLowerCase();
  const projById = new Map(projects.map(p => [p.id, p]));
  const out: Array<{ task: Task; projectName: string; statusLabel: string }> = [];
  for (const task of allTasks) {
    if (pinnedTaskIds.has(task.id)) continue;
    const proj = projById.get(task.projectId);
    if (isTaskFinished(task, proj)) continue;
    const projectName = proj?.name || "Board";
    const statusLabel = proj?.statuses?.find(s => s.key === task.status)?.label || task.status;
    if (q) {
      const hay = `${task.id} ${task.title} ${projectName} ${statusLabel}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    out.push({ task, projectName, statusLabel });
    if (out.length >= limit) break;
  }
  return out;
}
