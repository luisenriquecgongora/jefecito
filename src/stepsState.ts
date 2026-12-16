/** Pure helpers for a ticket's steps (nodes); the Steps panel and cards use them. Tested in tests/stepsState.test.ts. */
import type { StepStatus, TaskStep } from "./types.ts";

type StepLike = Pick<TaskStep, "id" | "status">;

/** Clicking a node advances it: todo → doing → done → todo. Skipped comes back as todo. */
export function nextStepStatus(s: StepStatus): StepStatus {
  return s === "todo" ? "doing" : s === "doing" ? "done" : "todo";
}

/** Done / counted steps; skipped steps are left out, like the backend's stepCount. */
export function stepProgress(steps: Pick<TaskStep, "status">[]): { done: number; total: number } {
  const counted = steps.filter(s => s.status !== "skipped");
  return { done: counted.filter(s => s.status === "done").length, total: counted.length };
}

/** The step to work on now: the first one in progress, else the first not started. Null when all are finished. */
export function currentStepId(steps: StepLike[]): string | null {
  return (steps.find(s => s.status === "doing") || steps.find(s => s.status === "todo"))?.id ?? null;
}

/** Ids after moving `id` one place up (-1) or down (+1); unchanged at the ends or when the id is unknown. */
export function moveStep(ids: string[], id: string, dir: -1 | 1): string[] {
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return ids;
  const next = ids.slice();
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** Card chip text, or null when the ticket has no steps. */
export function stepChip(t: { stepCount?: number; stepDone?: number }): string | null {
  const total = t.stepCount || 0;
  if (!total) return null;
  return `◇ ${Math.min(t.stepDone || 0, total)}/${total}`;
}
