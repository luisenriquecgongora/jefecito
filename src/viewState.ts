import type { ProjectStatus, Task, TaskApproval } from "./types";
import { priorityRank } from "./priority.ts";

function isEpicLikeTask(t: Pick<Task, "kind" | "childCount">): boolean {
  return t.kind === "epic" || (t.childCount || 0) > 0;
}

function collectDescendants(tasks: Task[], id: string): Set<string> {
  const out = new Set<string>();
  const queue = [id];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const c of tasks) {
      if (c.parentId === cur && !out.has(c.id)) {
        out.add(c.id);
        queue.push(c.id);
      }
    }
  }
  return out;
}

export type NavScope = "inbox" | "now" | "epics" | "tasks" | "delivery" | "hq" | "archive";
export type TaskLayout = "board" | "list" | "office";
export type BoardGroupBy = "none" | "epic";
export type EpicFilterValue = "all" | "__standalone__" | string;

export type StatusLike = Pick<ProjectStatus, "key" | "label" | "position" | "isDone" | "isCancelled">;

const TRIAGE_TOKENS = new Set([
  "backlog",
  "inbox",
  "triage",
  "intake",
  "icebox",
  "untriaged",
]);

const NOT_STARTED_TOKENS = new Set([
  ...TRIAGE_TOKENS,
  "ready",
  "todo",
  "to_do",
  "queued",
  "planned",
  "open",
]);

function normToken(raw?: string | null): string {
  return (raw || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
}

export function isTerminalStatus(st?: StatusLike | null): boolean {
  return Boolean(st?.isDone || st?.isCancelled);
}

/** Sent to Archive by a person: finished and off the board, never deleted. */
export function isArchivedTask(t: Pick<Task, "archivedAt">, st?: StatusLike | null): boolean {
  return Boolean(t.archivedAt) && isTerminalStatus(st);
}

export function isBlockedStatus(statusKey: string, st?: StatusLike | null): boolean {
  return /block/i.test(statusKey) || /block/i.test(st?.label || "");
}

export function isReviewStatus(statusKey: string, st?: StatusLike | null): boolean {
  return /review|qa|verif/i.test(statusKey) || /review|qa|verif/i.test(st?.label || "");
}

export function isTriageStatus(statusKey: string, st?: StatusLike | null): boolean {
  if (isTerminalStatus(st)) return false;
  return TRIAGE_TOKENS.has(normToken(statusKey)) || TRIAGE_TOKENS.has(normToken(st?.label));
}

export function isNotStartedStatus(statusKey: string, st?: StatusLike | null): boolean {
  if (isTerminalStatus(st)) return false;
  return NOT_STARTED_TOKENS.has(normToken(statusKey)) || NOT_STARTED_TOKENS.has(normToken(st?.label));
}

export function statusLookup(statuses: StatusLike[]): Record<string, StatusLike> {
  const m: Record<string, StatusLike> = {};
  for (const s of statuses) m[s.key] = s;
  return m;
}

function sortedActiveStatuses(statuses: StatusLike[]): StatusLike[] {
  return [...statuses]
    .filter(s => !isTerminalStatus(s))
    .sort((a, b) => a.position - b.position);
}

/** First non-triage queued/ready status, for quick triage from Inbox. */
export function pickReadyStatus(statuses: StatusLike[]): StatusLike | null {
  const active = sortedActiveStatuses(statuses);
  return (
    active.find(s => !isTriageStatus(s.key, s) && isNotStartedStatus(s.key, s)) ||
    active.find(s => !isTriageStatus(s.key, s) && !isBlockedStatus(s.key, s)) ||
    active[0] ||
    null
  );
}

/** First in-motion status (e.g. In Progress), for starting work directly from Inbox. */
export function pickInMotionStatus(statuses: StatusLike[]): StatusLike | null {
  const active = sortedActiveStatuses(statuses);
  return (
    active.find(s => !isNotStartedStatus(s.key, s) && !isBlockedStatus(s.key, s) && !isReviewStatus(s.key, s)) ||
    active.find(s => !isNotStartedStatus(s.key, s) && !isBlockedStatus(s.key, s)) ||
    pickReadyStatus(statuses)
  );
}

/** First cancelled (or done) status, for dismissing from Inbox. */
export function pickCancelStatus(statuses: StatusLike[]): StatusLike | null {
  const sorted = [...statuses].sort((a, b) => a.position - b.position);
  return sorted.find(s => s.isCancelled) || sorted.find(s => s.isDone) || null;
}

export type InboxReason = "gate" | "blocked" | "orphan" | "triage";

export interface InboxItem {
  task: Task;
  reasons: InboxReason[];
  pendingGates: TaskApproval[];
}

export interface PartitionedInbox {
  gates: InboxItem[];
  blocked: InboxItem[];
  triage: InboxItem[];
}

function pendingGatesByTask(approvals: TaskApproval[]): Map<string, TaskApproval[]> {
  const m = new Map<string, TaskApproval[]>();
  for (const a of approvals) {
    if (a.status !== "pending") continue;
    const list = m.get(a.taskId);
    if (list) list.push(a);
    else m.set(a.taskId, [a]);
  }
  return m;
}

function inboxWeight(reasons: InboxReason[]): number {
  if (reasons.includes("gate")) return 0;
  if (reasons.includes("blocked")) return 1;
  if (reasons.includes("orphan")) return 2;
  return 3;
}

function compareTasksByUrgency(a: Task, b: Task): number {
  const pr = priorityRank(a.priority) - priorityRank(b.priority);
  if (pr !== 0) return pr;
  return (b.updatedAt || "").localeCompare(a.updatedAt || "");
}

/**
 * Inbox = items needing human attention: pending confirmation gates, blocked
 * tickets, untriaged/backlog items, and tickets with an orphaned status key.
 */
export function buildInboxItems(
  tasks: Task[],
  statuses: StatusLike[],
  approvals: TaskApproval[],
): InboxItem[] {
  const smap = statusLookup(statuses);
  const gatesMap = pendingGatesByTask(approvals);
  const out: InboxItem[] = [];

  for (const task of tasks) {
    const st = smap[task.status];
    const pendingGates = gatesMap.get(task.id) || [];
    const reasons: InboxReason[] = [];

    if (pendingGates.length > 0) reasons.push("gate");
    if (!isTerminalStatus(st)) {
      if (!st) reasons.push("orphan");
      else if (isBlockedStatus(task.status, st)) reasons.push("blocked");
      else if (isTriageStatus(task.status, st)) reasons.push("triage");
    }

    if (reasons.length > 0) {
      out.push({ task, reasons, pendingGates });
    }
  }

  out.sort((a, b) => {
    const w = inboxWeight(a.reasons) - inboxWeight(b.reasons);
    if (w !== 0) return w;
    return compareTasksByUrgency(a.task, b.task);
  });
  return out;
}

/** Partition inbox items into mutually exclusive sections (highest priority bucket wins). */
export function partitionInbox(items: InboxItem[]): PartitionedInbox {
  const gates: InboxItem[] = [];
  const blocked: InboxItem[] = [];
  const triage: InboxItem[] = [];
  for (const item of items) {
    if (item.reasons.includes("gate")) gates.push(item);
    else if (item.reasons.includes("blocked")) blocked.push(item);
    else triage.push(item);
  }
  return { gates, blocked, triage };
}

/**
 * Now = work strictly in motion: non-terminal tasks that are in an active
 * status (excluding backlog/ready/todo), OR claimed by an agent/user, OR
 * awaiting a pending approval gate.
 */
export function isNowTask(
  task: Task,
  smap: Record<string, StatusLike | undefined>,
  pendingGateTaskIds: Set<string>,
): boolean {
  const st = smap[task.status];
  if (isTerminalStatus(st)) return false;
  if (pendingGateTaskIds.has(task.id)) return true;
  if (Boolean(task.claimedBy?.trim())) return true;
  if (!st) return false;
  return !isNotStartedStatus(task.status, st);
}

/** Columns shown on the Board when viewing `Now`. */
export function nowBoardStatuses(statuses: StatusLike[], nowTasks: Task[]): string[] {
  const active = sortedActiveStatuses(statuses);
  const activeTaskStatuses = new Set(nowTasks.map(t => t.status));
  const cols = active
    .filter(s => !isNotStartedStatus(s.key, s) || activeTaskStatuses.has(s.key))
    .map(s => s.key);
  return cols.length > 0 ? cols : active.map(s => s.key);
}

export function filterTasksByEpic(
  tasks: Task[],
  allTasks: Task[],
  epicFilter: EpicFilterValue,
): Task[] {
  if (!epicFilter || epicFilter === "all") return tasks;
  if (epicFilter === "__standalone__") {
    return tasks.filter(t => !t.parentId && !isEpicLikeTask(t));
  }
  const desc = collectDescendants(allTasks, epicFilter);
  return tasks.filter(t => t.id === epicFilter || desc.has(t.id));
}

export function filterTasksForScope(
  scope: NavScope,
  layout: TaskLayout,
  tasks: Task[],
  statuses: StatusLike[],
  approvals: TaskApproval[],
): Task[] {
  const smap = statusLookup(statuses);
  const pendingGateIds = new Set(approvals.filter(a => a.status === "pending").map(a => a.taskId));

  if (scope === "inbox") {
    return buildInboxItems(tasks, statuses, approvals).map(i => i.task);
  }
  if (scope === "now") {
    return tasks.filter(t => isNowTask(t, smap, pendingGateIds));
  }
  if (scope === "archive") {
    return tasks.filter(t => isTerminalStatus(smap[t.status]));
  }
  if (scope === "tasks") {
    if (layout === "list") {
      return tasks.filter(t => !isTerminalStatus(smap[t.status]));
    }
    return tasks.filter(t => !isArchivedTask(t, smap[t.status]));
  }
  return tasks;
}

export interface EpicStatusBreakdown {
  inMotion: number;
  review: number;
  blocked: number;
  queued: number;
  done: number;
  cancelled: number;
  claimed: number;
  pendingGates: number;
}

export interface EpicSummary {
  epic: Task;
  /** Direct children ordered by position, then createdAt. */
  children: Task[];
  /** Nested grandchildren keyed by direct child ID. */
  subtasksByParent: Record<string, Task[]>;
  doneCount: number;
  totalCount: number;
  pct: number;
  breakdown: EpicStatusBreakdown;
  repos: string[];
  isArchived: boolean;
}

function sortChildren(items: Task[]): Task[] {
  return [...items].sort((a, b) => {
    const pos = (a.position || 0) - (b.position || 0);
    if (pos !== 0) return pos;
    return (a.createdAt || "").localeCompare(b.createdAt || "");
  });
}

/**
 * Build portfolio summaries for all top-level epics in a project.
 * An epic is any task with `kind === "epic"` or at least one child.
 * Children that themselves have subtasks stay nested under their parent epic.
 */
export function buildEpicSummaries(
  allTasks: Task[],
  statuses: StatusLike[],
  approvals: TaskApproval[],
): EpicSummary[] {
  const smap = statusLookup(statuses);
  const byId = new Map(allTasks.map(t => [t.id, t]));
  const directChildren = new Map<string, Task[]>();
  for (const t of allTasks) {
    if (!t.parentId) continue;
    const list = directChildren.get(t.parentId);
    if (list) list.push(t);
    else directChildren.set(t.parentId, [t]);
  }

  const pendingGates = pendingGatesByTask(approvals);

  const isEpicNode = (t: Task) => isEpicLikeTask(t) || (directChildren.get(t.id)?.length || 0) > 0;

  const hasEpicAncestor = (t: Task): boolean => {
    const seen = new Set<string>();
    let cur = t.parentId;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const p = byId.get(cur);
      if (!p) break;
      if (isEpicNode(p)) return true;
      cur = p.parentId;
    }
    return false;
  };

  const epics = allTasks.filter(t => isEpicNode(t) && !hasEpicAncestor(t));

  const summaries: EpicSummary[] = epics.map(epic => {
    const children = sortChildren(directChildren.get(epic.id) || []);
    const subtasksByParent: Record<string, Task[]> = {};
    const descendants: Task[] = [];

    for (const c of children) {
      descendants.push(c);
      const subs = sortChildren(directChildren.get(c.id) || []);
      if (subs.length > 0) {
        subtasksByParent[c.id] = subs;
        descendants.push(...subs);
      }
    }

    const breakdown: EpicStatusBreakdown = {
      inMotion: 0,
      review: 0,
      blocked: 0,
      queued: 0,
      done: 0,
      cancelled: 0,
      claimed: 0,
      pendingGates: (pendingGates.get(epic.id) || []).length,
    };

    const repoSet = new Set<string>();
    if (epic.repoPath) repoSet.add(epic.repoPath);

    let nonCancelled = 0;
    for (const d of descendants) {
      if (d.repoPath) repoSet.add(d.repoPath);
      breakdown.pendingGates += (pendingGates.get(d.id) || []).length;
      if (d.claimedBy?.trim()) breakdown.claimed += 1;

      const st = smap[d.status];
      if (st?.isCancelled) {
        breakdown.cancelled += 1;
        continue;
      }
      nonCancelled += 1;
      if (st?.isDone) {
        breakdown.done += 1;
      } else if (isBlockedStatus(d.status, st)) {
        breakdown.blocked += 1;
      } else if (isReviewStatus(d.status, st)) {
        breakdown.review += 1;
      } else if (st && !isNotStartedStatus(d.status, st)) {
        breakdown.inMotion += 1;
      } else {
        breakdown.queued += 1;
      }
    }

    const totalCount = descendants.length > 0 ? nonCancelled : (epic.childCount || 0);
    const doneCount = descendants.length > 0 ? breakdown.done : Math.min(epic.childDone || 0, totalCount);
    const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

    return {
      epic,
      children,
      subtasksByParent,
      doneCount,
      totalCount,
      pct,
      breakdown,
      repos: [...repoSet].sort(),
      isArchived: isTerminalStatus(smap[epic.status]),
    };
  });

  summaries.sort((a, b) => {
    if (a.isArchived !== b.isArchived) return a.isArchived ? 1 : -1;
    if ((a.breakdown.pendingGates > 0) !== (b.breakdown.pendingGates > 0)) {
      return a.breakdown.pendingGates > 0 ? -1 : 1;
    }
    return compareTasksByUrgency(a.epic, b.epic);
  });

  return summaries;
}

export interface EpicSwimlane {
  id: string;
  label: string;
  epic: Task | null;
  doneCount: number;
  totalCount: number;
  pct: number;
  pendingGates: number;
  tasks: Task[];
}

/**
 * Group visible board tasks into horizontal swimlanes by top-level epic,
 * followed by a "Standalone tasks" lane for tasks with no epic.
 */
export function buildEpicSwimlanes(
  visibleTasks: Task[],
  allTasks: Task[],
  statuses: StatusLike[],
  approvals: TaskApproval[],
): EpicSwimlane[] {
  const summaries = buildEpicSummaries(allTasks, statuses, approvals);
  const byId = new Map(allTasks.map(t => [t.id, t]));
  const summaryById = new Map(summaries.map(s => [s.epic.id, s]));

  const rootEpicOf = (t: Task): string | null => {
    if (summaryById.has(t.id)) return t.id;
    const seen = new Set<string>();
    let cur = t.parentId;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      if (summaryById.has(cur)) return cur;
      cur = byId.get(cur)?.parentId;
    }
    return null;
  };

  const laneTasks = new Map<string, Task[]>();
  const epicSeenInVisible = new Set<string>();
  const standalone: Task[] = [];

  for (const t of visibleTasks) {
    const epicId = rootEpicOf(t);
    if (!epicId) {
      standalone.push(t);
      continue;
    }
    epicSeenInVisible.add(epicId);
    // Avoid duplicating the epic header card inside columns when the epic already has children.
    const summary = summaryById.get(epicId)!;
    if (t.id === epicId && summary.children.length > 0) continue;
    const list = laneTasks.get(epicId);
    if (list) list.push(t);
    else laneTasks.set(epicId, [t]);
  }

  const lanes: EpicSwimlane[] = [];
  for (const s of summaries) {
    const items = laneTasks.get(s.epic.id) || [];
    if (items.length === 0 && !epicSeenInVisible.has(s.epic.id)) continue;
    lanes.push({
      id: s.epic.id,
      label: s.epic.title,
      epic: s.epic,
      doneCount: s.doneCount,
      totalCount: s.totalCount,
      pct: s.pct,
      pendingGates: s.breakdown.pendingGates,
      tasks: items,
    });
  }

  if (standalone.length > 0) {
    lanes.push({
      id: "__standalone__",
      label: "Standalone tasks",
      epic: null,
      doneCount: 0,
      totalCount: standalone.length,
      pct: 0,
      pendingGates: 0,
      tasks: standalone,
    });
  }

  return lanes;
}

export interface RailCounts {
  inbox: number;
  inboxGates: number;
  now: number;
  epics: number;
  tasks: number;
  archive: number;
}

/** Dynamic per-project badge counts for the left navigation rail. */
/**
 * Workers at desks on the open board: its tickets with a live terminal (a running shell or a
 * terminal tail), the same rule officeState uses to give a ticket a desk. The left rail's HQ 3D
 * count uses it, so it matches the other per-board counts instead of every board's terminals.
 */
export function liveWorkersOnBoard(boardTaskIds: Iterable<string>, runningIds: Iterable<string>, tailIds: Iterable<string>): number {
  const live = new Set([...runningIds, ...tailIds]);
  let n = 0;
  for (const id of new Set(boardTaskIds)) if (live.has(id)) n += 1;
  return n;
}

export function computeRailCounts(
  tasks: Task[],
  statuses: StatusLike[],
  approvals: TaskApproval[],
): RailCounts {
  const smap = statusLookup(statuses);
  const pendingGateIds = new Set(approvals.filter(a => a.status === "pending").map(a => a.taskId));
  const inboxItems = buildInboxItems(tasks, statuses, approvals);
  const epicSummaries = buildEpicSummaries(tasks, statuses, approvals);

  let now = 0;
  let open = 0;
  let archive = 0;
  for (const t of tasks) {
    const st = smap[t.status];
    if (isTerminalStatus(st)) {
      archive += 1;
    } else {
      open += 1;
      if (isNowTask(t, smap, pendingGateIds)) now += 1;
    }
  }

  return {
    inbox: inboxItems.length,
    inboxGates: inboxItems.filter(i => i.reasons.includes("gate")).length,
    now,
    epics: epicSummaries.filter(e => !e.isArchived).length,
    tasks: open,
    archive,
  };
}
