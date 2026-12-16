import type { ProjectStatus, Task } from "./types.ts";

export interface NewTaskDraft {
  title: string;
  description: string;
  acceptance: string;
  priority: string;
  status: string;
  repo: string;
  /** Epic (or parent ticket) to create it under; empty for top level. */
  parentId?: string;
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
  const parentId = (draft.parentId || "").trim();
  return {
    title,
    ...(description ? { description } : {}),
    ...(acceptance ? { acceptance } : {}),
    priority: draft.priority as Task["priority"],
    status,
    repoPath,
    projectId: ctx.projectId,
    ...(parentId ? { parentId } : {}),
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

/** An image waiting in the New task dialog; it is saved to the ticket's Screens tab on create. */
export interface PendingImage {
  name: string;
  dataUrl: string;
  bytes: number;
}

export const NEW_TASK_MAX_IMAGES = 10;
/** Same cap as the backend's screenshot store (20 MB). */
export const NEW_TASK_MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/** Every image file in a paste or drop (a drop can carry several). */
export function imageFiles(items: ArrayLike<{ kind: string; type: string; getAsFile(): File | null }>): File[] {
  const out: File[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.kind === "file" && it.type.startsWith("image/")) {
      const f = it.getAsFile();
      if (f) out.push(f);
    }
  }
  return out;
}

/** Adds an image unless it is a duplicate, too big, or the list is full; says why when it is refused. */
export function addPendingImage(list: PendingImage[], img: PendingImage): { list: PendingImage[]; error: string } {
  if (list.some(x => x.dataUrl === img.dataUrl)) return { list, error: "" };
  if (img.bytes > NEW_TASK_MAX_IMAGE_BYTES) return { list, error: `${img.name || "Image"} is over 20 MB` };
  if (list.length >= NEW_TASK_MAX_IMAGES) return { list, error: `At most ${NEW_TASK_MAX_IMAGES} images per new task` };
  return { list: [...list, img], error: "" };
}

/**
 * Epic the New task dialog starts with: the open ticket when it is an epic, or the
 * open ticket's epic when it is one of its children. Empty means top level.
 */
export function defaultNewTaskParent(
  selected: Pick<Task, "id" | "kind" | "parentId" | "projectId"> | null,
  byId: Map<string, Pick<Task, "kind" | "projectId">>,
  projectId: string,
): string {
  if (!selected || selected.projectId !== projectId) return "";
  if (selected.kind === "epic") return selected.id;
  const parent = selected.parentId ? byId.get(selected.parentId) : undefined;
  return parent?.kind === "epic" && selected.parentId ? selected.parentId : "";
}
