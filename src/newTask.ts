import type { ProjectStatus, Task } from "./types.ts";

export interface NewTaskDraft {
  title: string;
  description: string;
  acceptance: string;
  priority: string;
  status: string;
  repo: string;
}

export interface NewTaskContext {
  projectId: string;
  statuses: Pick<ProjectStatus, "key">[];
  repoFilter: string;
  primaryPath?: string;
}

/**
 * Turn the new-task modal's draft into a `create_task` input.
 * Returns null when the title is blank, so callers can skip the request.
 */
export function buildNewTaskInput(
  draft: NewTaskDraft,
  ctx: NewTaskContext,
): (Partial<Task> & { title: string }) | null {
  const title = draft.title.trim();
  if (!title) return null;
  const status = ctx.statuses.some(s => s.key === draft.status)
    ? draft.status
    : (ctx.statuses[0]?.key || "ready");
  const repoPath = draft.repo.trim()
    || (ctx.repoFilter !== "all" ? ctx.repoFilter : "")
    || ctx.primaryPath
    || "";
  const description = draft.description.trim();
  const acceptance = draft.acceptance.trim();
  return {
    title,
    ...(description ? { description } : {}),
    ...(acceptance ? { acceptance } : {}),
    priority: draft.priority as Task["priority"],
    status,
    repoPath,
    projectId: ctx.projectId,
  };
}

/** The free-text part of the modal that survives closing it (kept in localStorage). */
export interface StoredNewTaskDraft {
  title: string;
  description: string;
  acceptance: string;
}

export const NEW_TASK_DRAFT_KEY = "jefecito.newTaskDraft";
export const NEW_TASK_CREATE_MORE_KEY = "jefecito.newTaskCreateMore";

export const EMPTY_STORED_DRAFT: StoredNewTaskDraft = { title: "", description: "", acceptance: "" };

/** Parse a stored draft; anything missing, malformed or of the wrong type becomes empty. */
export function parseStoredDraft(raw: string | null | undefined): StoredNewTaskDraft {
  if (!raw) return { ...EMPTY_STORED_DRAFT };
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== "object") return { ...EMPTY_STORED_DRAFT };
    const str = (x: unknown) => (typeof x === "string" ? x : "");
    return { title: str(v.title), description: str(v.description), acceptance: str(v.acceptance) };
  } catch {
    return { ...EMPTY_STORED_DRAFT };
  }
}

export function hasDraftText(d: StoredNewTaskDraft): boolean {
  return Boolean(d.title.trim() || d.description.trim() || d.acceptance.trim());
}
