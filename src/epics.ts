import type { Task } from "./types";

/** Epic › task › subtask; same limit as MAX_TASK_DEPTH in db.rs. */
export const MAX_TASK_DEPTH = 3;

export const TASK_KINDS = ["task", "epic", "story", "bug", "subtask"] as const;

export interface Progress { done: number; total: number; pct: number }

/** Done / total children (cancelled excluded, calculated by the backend). */
export function progress(t: Pick<Task, "childCount" | "childDone">): Progress | null {
  const total = t.childCount || 0;
  if (total === 0) return null;
  const done = Math.min(t.childDone || 0, total);
  return { done, total, pct: Math.round((done / total) * 100) };
}

/** A ticket shows as an epic when it is typed as one or has children. */
export function isEpicLike(t: Pick<Task, "kind" | "childCount">): boolean {
  return t.kind === "epic" || (t.childCount || 0) > 0;
}

function childrenOf(tasks: Task[], id: string): Task[] {
  return tasks.filter(t => t.parentId === id);
}

/** IDs of every descendant of `id` within `tasks`. */
export function descendantIds(tasks: Task[], id: string): Set<string> {
  const out = new Set<string>();
  const queue = [id];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const c of childrenOf(tasks, cur)) if (!out.has(c.id)) { out.add(c.id); queue.push(c.id); }
  }
  return out;
}

/** Levels from the top (1 = top-level ticket). */
export function depthOf(tasks: Task[], id: string): number {
  const byId = new Map(tasks.map(t => [t.id, t]));
  let depth = 1;
  let cur = byId.get(id)?.parentId;
  const seen = new Set<string>();
  while (cur && !seen.has(cur) && depth < 64) { seen.add(cur); depth++; cur = byId.get(cur)?.parentId; }
  return depth;
}

/** Levels in the subtree rooted at `id` (1 for a leaf). */
export function heightOf(tasks: Task[], id: string): number {
  const kids = childrenOf(tasks, id);
  return 1 + kids.reduce((m, k) => Math.max(m, heightOf(tasks, k.id)), 0);
}

/**
 * Tickets that `task` may be moved under: same project, not itself or a
 * descendant (cycle), and within the depth limit. The backend enforces the same.
 */
export function parentCandidates(tasks: Task[], task: Task): Task[] {
  const banned = descendantIds(tasks, task.id);
  banned.add(task.id);
  const h = heightOf(tasks, task.id);
  return tasks.filter(t =>
    t.projectId === task.projectId && !banned.has(t.id) && depthOf(tasks, t.id) + h <= MAX_TASK_DEPTH,
  );
}
