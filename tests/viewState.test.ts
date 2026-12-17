import test from "node:test";
import assert from "node:assert/strict";
import {
  buildEpicSummaries,
  buildEpicSwimlanes,
  buildInboxItems,
  computeRailCounts,
  liveWorkersOnBoard,
  filterTasksByEpic,
  filterTasksForScope,
  isNowTask,
  nowBoardStatuses,
  partitionInbox,
  pickCancelStatus,
  pickInMotionStatus,
  pickReadyStatus,
  statusLookup,
  type StatusLike,
} from "../src/viewState.ts";
import type { Task, TaskApproval } from "../src/types.ts";

const DEFAULT_STATUSES: StatusLike[] = [
  { key: "backlog", label: "Backlog", position: 0, isDone: false, isCancelled: false },
  { key: "ready", label: "To Do", position: 1, isDone: false, isCancelled: false },
  { key: "in_progress", label: "In Progress", position: 2, isDone: false, isCancelled: false },
  { key: "blocked", label: "Blocked", position: 3, isDone: false, isCancelled: false },
  { key: "review", label: "Review", position: 4, isDone: false, isCancelled: false },
  { key: "done", label: "Done", position: 5, isDone: true, isCancelled: false },
  { key: "cancelled", label: "Cancelled", position: 6, isDone: false, isCancelled: true },
];

const CUSTOM_STATUSES: StatusLike[] = [
  { key: "intake", label: "Intake", position: 0, isDone: false, isCancelled: false },
  { key: "queued", label: "Queued", position: 1, isDone: false, isCancelled: false },
  { key: "coding", label: "Coding", position: 2, isDone: false, isCancelled: false },
  { key: "stalled_blocked", label: "Blocked by Ops", position: 3, isDone: false, isCancelled: false },
  { key: "qa_verify", label: "QA Verification", position: 4, isDone: false, isCancelled: false },
  { key: "shipped", label: "Shipped", position: 5, isDone: true, isCancelled: false },
  { key: "wont_do", label: "Won't Do", position: 6, isDone: false, isCancelled: true },
];

const mkTask = (overrides: Partial<Task> & { id: string }): Task => ({
  projectId: "P1",
  title: overrides.id,
  description: "",
  status: "ready",
  priority: "P2",
  kind: "task",
  repoPath: "",
  branch: "",
  owner: "",
  sourceHarness: "",
  sessionId: "",
  acceptance: "",
  notes: "",
  claimedBy: "",
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
  parentId: null,
  position: 0,
  childCount: 0,
  childDone: 0,
  ...overrides,
});

const mkApproval = (taskId: string, status: "pending" | "approved" | "rejected" = "pending"): TaskApproval => ({
  id: `AP-${taskId}`,
  taskId,
  projectId: "P1",
  gateKey: "merge_prod",
  targetBranch: "master",
  commitSha: "abc1234",
  status,
  summary: "Ready for merge",
  diffStat: "",
  requestedBy: "agent",
  requestedHarness: "cli",
  decidedBy: "",
  decisionNote: "",
  createdAt: "2026-12-02T10:00:00Z",
});

test("Inbox prioritizes pending gates, then blocked, then untriaged backlog, and skips ready/done", () => {
  const tasks = [
    mkTask({ id: "T-BACK", status: "backlog", priority: "P1" }),
    mkTask({ id: "T-READY", status: "ready", priority: "P0" }),
    mkTask({ id: "T-BLOCK", status: "blocked", priority: "P2" }),
    mkTask({ id: "T-GATE", status: "review", priority: "P3" }),
    mkTask({ id: "T-DONE", status: "done", priority: "P0" }),
    mkTask({ id: "T-ORPHAN", status: "legacy_col", priority: "P2" }),
  ];
  const approvals = [mkApproval("T-GATE", "pending"), mkApproval("T-READY", "approved")];

  const items = buildInboxItems(tasks, DEFAULT_STATUSES, approvals);
  assert.deepEqual(items.map(i => i.task.id), ["T-GATE", "T-BLOCK", "T-ORPHAN", "T-BACK"]);

  const parts = partitionInbox(items);
  assert.deepEqual(parts.gates.map(i => i.task.id), ["T-GATE"]);
  assert.deepEqual(parts.blocked.map(i => i.task.id), ["T-BLOCK"]);
  assert.deepEqual(parts.triage.map(i => i.task.id), ["T-ORPHAN", "T-BACK"]);
});

test("Now excludes backlog and ready unless claimed or waiting on a pending gate", () => {
  const smap = statusLookup(DEFAULT_STATUSES);
  const gates = new Set(["T-READY-GATE"]);
  const tasks = [
    mkTask({ id: "T-BACK", status: "backlog" }),
    mkTask({ id: "T-READY", status: "ready" }),
    mkTask({ id: "T-READY-CLAIMED", status: "ready", claimedBy: "agent-1" }),
    mkTask({ id: "T-READY-GATE", status: "ready" }),
    mkTask({ id: "T-WIP", status: "in_progress" }),
    mkTask({ id: "T-BLOCK", status: "blocked" }),
    mkTask({ id: "T-REV", status: "review" }),
    mkTask({ id: "T-DONE", status: "done", claimedBy: "agent-1" }),
  ];

  const now = tasks.filter(t => isNowTask(t, smap, gates));
  assert.deepEqual(now.map(t => t.id), ["T-READY-CLAIMED", "T-READY-GATE", "T-WIP", "T-BLOCK", "T-REV"]);

  // Because a claimed task sits in "ready", nowBoardStatuses includes "ready" so the card stays visible.
  assert.deepEqual(nowBoardStatuses(DEFAULT_STATUSES, now), ["ready", "in_progress", "blocked", "review"]);
  // Without claimed/gated tasks in ready, Now only shows in-motion columns.
  assert.deepEqual(
    nowBoardStatuses(DEFAULT_STATUSES, now.filter(t => t.status !== "ready")),
    ["in_progress", "blocked", "review"],
  );
});

test("Custom workflow status keys work dynamically for Inbox, Now, quick picks, and Rail counts", () => {
  const tasks = [
    mkTask({ id: "C-1", status: "intake" }),
    mkTask({ id: "C-2", status: "queued" }),
    mkTask({ id: "C-3", status: "coding" }),
    mkTask({ id: "C-4", status: "stalled_blocked" }),
    mkTask({ id: "C-5", status: "qa_verify" }),
    mkTask({ id: "C-6", status: "shipped" }),
    mkTask({ id: "C-7", status: "wont_do" }),
  ];
  const approvals = [mkApproval("C-5", "pending")];

  assert.equal(pickReadyStatus(CUSTOM_STATUSES)?.key, "queued");
  assert.equal(pickInMotionStatus(CUSTOM_STATUSES)?.key, "coding");
  assert.equal(pickCancelStatus(CUSTOM_STATUSES)?.key, "wont_do");

  const counts = computeRailCounts(tasks, CUSTOM_STATUSES, approvals);
  assert.deepEqual(counts, {
    inbox: 3, // C-5 (gate), C-4 (blocked), C-1 (intake)
    inboxGates: 1,
    now: 3, // coding, stalled_blocked, qa_verify
    epics: 0,
    tasks: 5, // all non-terminal
    archive: 2, // shipped + wont_do
  });

  const listTasks = filterTasksForScope("tasks", "list", tasks, CUSTOM_STATUSES, approvals);
  assert.equal(listTasks.length, 5);
  const boardTasks = filterTasksForScope("tasks", "board", tasks, CUSTOM_STATUSES, approvals);
  assert.equal(boardTasks.length, 7);
});

test("buildEpicSummaries rolls up direct children, nested subtasks, gates, and excludes cancelled", () => {
  const tasks = [
    mkTask({ id: "E-1", kind: "epic", status: "in_progress", priority: "P1", repoPath: "repo/api" }),
    mkTask({ id: "C-1", parentId: "E-1", status: "done", position: 0, repoPath: "repo/api" }),
    mkTask({ id: "C-2", parentId: "E-1", status: "in_progress", position: 1, claimedBy: "claude", repoPath: "repo/web" }),
    mkTask({ id: "S-1", parentId: "C-2", status: "review", position: 0, repoPath: "repo/web" }),
    mkTask({ id: "C-3", parentId: "E-1", status: "cancelled", position: 2 }),
    mkTask({ id: "E-2", kind: "epic", status: "done", priority: "P0" }),
    mkTask({ id: "SOLO", status: "ready" }),
  ];
  const approvals = [mkApproval("S-1", "pending")];

  const summaries = buildEpicSummaries(tasks, DEFAULT_STATUSES, approvals);
  assert.deepEqual(summaries.map(s => s.epic.id), ["E-1", "E-2"]);

  const e1 = summaries[0];
  assert.equal(e1.isArchived, false);
  assert.deepEqual(e1.children.map(c => c.id), ["C-1", "C-2", "C-3"]);
  assert.deepEqual(e1.subtasksByParent["C-2"].map(s => s.id), ["S-1"]);
  // Non-cancelled descendants: C-1 (done), C-2 (in_progress), S-1 (review) => 1 of 3 = 33%
  assert.equal(e1.doneCount, 1);
  assert.equal(e1.totalCount, 3);
  assert.equal(e1.pct, 33);
  assert.equal(e1.breakdown.inMotion, 1);
  assert.equal(e1.breakdown.review, 1);
  assert.equal(e1.breakdown.cancelled, 1);
  assert.equal(e1.breakdown.claimed, 1);
  assert.equal(e1.breakdown.pendingGates, 1);
  assert.deepEqual(e1.repos, ["repo/api", "repo/web"]);

  assert.equal(summaries[1].isArchived, true);
});

test("filterTasksByEpic and buildEpicSwimlanes separate epic children from standalone tasks", () => {
  const tasks = [
    mkTask({ id: "E-1", kind: "epic", status: "in_progress", title: "Checkout" }),
    mkTask({ id: "C-1", parentId: "E-1", status: "ready", title: "API" }),
    mkTask({ id: "C-2", parentId: "E-1", status: "in_progress", title: "UI" }),
    mkTask({ id: "E-EMPTY", kind: "epic", status: "backlog", title: "Empty Epic" }),
    mkTask({ id: "SOLO", status: "ready", title: "Hotfix" }),
  ];

  assert.deepEqual(filterTasksByEpic(tasks, tasks, "E-1").map(t => t.id), ["E-1", "C-1", "C-2"]);
  assert.deepEqual(filterTasksByEpic(tasks, tasks, "__standalone__").map(t => t.id), ["SOLO"]);

  const lanes = buildEpicSwimlanes(tasks, tasks, DEFAULT_STATUSES, []);
  assert.deepEqual(lanes.map(l => l.id), ["E-1", "E-EMPTY", "__standalone__"]);
  // E-1 has children, so the epic itself isn't duplicated inside its lane columns.
  assert.deepEqual(lanes[0].tasks.map(t => t.id), ["C-1", "C-2"]);
  // E-EMPTY has no children, so it stays visible as a card in its own lane.
  assert.deepEqual(lanes[1].tasks.map(t => t.id), ["E-EMPTY"]);
  assert.deepEqual(lanes[2].tasks.map(t => t.id), ["SOLO"]);
});

test("archived finished tickets leave the board but stay in Archive", () => {
  const tasks = [
    mkTask({ id: "OPEN", status: "ready" }),
    mkTask({ id: "DONE", status: "done" }),
    mkTask({ id: "ARCH", status: "done", archivedAt: "2026-12-10T00:00:00Z" }),
    // A stale mark on a reopened ticket never hides it.
    mkTask({ id: "STALE", status: "ready", archivedAt: "2026-12-10T00:00:00Z" }),
  ];
  const board = filterTasksForScope("tasks", "board", tasks, DEFAULT_STATUSES, []).map(t => t.id);
  assert.deepEqual(board, ["OPEN", "DONE", "STALE"]);
  const archive = filterTasksForScope("archive", "board", tasks, DEFAULT_STATUSES, []).map(t => t.id);
  assert.deepEqual(archive, ["DONE", "ARCH"]);
});

test("HQ 3D counts this board's workers, not every board's terminals", () => {
  const board = ["Y-1", "Y-2", "Y-3"];
  const running = ["Y-1", "Y-2", "P-1", "P-2", "P-3"]; // other boards' shells too
  const tails = ["Y-2", "Y-3", "P-4"];
  assert.equal(liveWorkersOnBoard(board, running, tails), 3);
  assert.equal(liveWorkersOnBoard([], running, tails), 0);
  assert.equal(liveWorkersOnBoard(["Y-1", "Y-1"], ["Y-1"], []), 1, "a ticket is one worker");
});
