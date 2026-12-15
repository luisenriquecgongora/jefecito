import test from "node:test";
import assert from "node:assert/strict";
import {
  focusAlignmentSummary,
  hydratePriorityItems,
  nextFocusCap,
  nudgePriorityId,
  parseFocusCap,
  reorderPriorityIds,
  searchImportableTickets,
} from "../src/priorityBoard.ts";
import type { PriorityGoal, PriorityItem, Project, Task } from "../src/types.ts";

const makeProject = (id: string, name: string, prefix: string): Project => ({
  id,
  name,
  description: "",
  ticketPrefix: prefix,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  paths: [],
  statuses: [
    { key: "ready", label: "To Do", color: "#999", description: "", position: 0, isDone: false, isCancelled: false, wipLimit: 0 },
    { key: "in_progress", label: "Doing", color: "#EA6A35", description: "", position: 1, isDone: false, isCancelled: false, wipLimit: 0 },
    { key: "done", label: "Done", color: "#2F7A4F", description: "", position: 2, isDone: true, isCancelled: false, wipLimit: 0 },
  ],
});

const makeTask = (id: string, projectId: string, title: string, status = "in_progress", archivedAt?: string | null): Task => ({
  id,
  projectId,
  title,
  description: "",
  status,
  priority: "normal",
  kind: "task",
  repoPath: "",
  branch: "",
  owner: "",
  sourceHarness: "ui",
  sessionId: "",
  acceptance: "",
  notes: "",
  claimedBy: "",
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  archivedAt: archivedAt ?? null,
});

const makeItem = (id: string, position: number, overrides: Partial<PriorityItem> = {}): PriorityItem => ({
  id,
  kind: "freeform",
  taskId: null,
  title: id,
  note: "",
  goalId: null,
  position,
  completed: false,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  ...overrides,
});

test("focus cap parsing and cycling defaults to Cowan Top-3 sweet spot", () => {
  assert.equal(parseFocusCap(null), 3);
  assert.equal(parseFocusCap("5"), 5);
  assert.equal(parseFocusCap("0"), 0);
  assert.equal(nextFocusCap(3), 5);
  assert.equal(nextFocusCap(5), 0);
  assert.equal(nextFocusCap(0), 3);
});

test("hydratePriorityItems enforces 1..N ranking, syncs live ticket titles/done state, and tracks goal alignment", () => {
  const projects = [makeProject("P1", "PlaatoOS", "PLA"), makeProject("P2", "Jefecito", "JEF")];
  const goals: PriorityGoal[] = [
    { id: "G1", title: "Launch PlaatoOS", color: "#0EA5E9", position: 1, createdAt: "", updatedAt: "" },
  ];
  const tasks = [
    makeTask("PLA-1", "P1", "Live ticket title", "in_progress"),
    makeTask("JEF-2", "P2", "Finished ticket", "done"),
  ];
  const items: PriorityItem[] = [
    makeItem("PRI-1", 1, { title: "Gym & finance check", goalId: "G1" }),
    makeItem("PRI-2", 2, { kind: "ticket", taskId: "PLA-1", title: "Stale title", goalId: "G1" }),
    makeItem("PRI-3", 3, { kind: "ticket", taskId: "JEF-2", title: "Finished ticket" }),
    makeItem("PRI-4", 4, { title: "Read research paper" }),
  ];

  const { active, completed } = hydratePriorityItems(items, goals, tasks, projects);
  assert.deepEqual(active.map(h => [h.rank, h.item.id, h.displayTitle]), [
    [1, "PRI-1", "Gym & finance check"],
    [2, "PRI-2", "Live ticket title"],
    [3, "PRI-4", "Read research paper"],
  ]);
  assert.equal(active[1].projectName, "PlaatoOS");
  assert.equal(active[1].statusLabel, "Doing");
  assert.equal(completed.length, 1);
  assert.equal(completed[0].item.id, "PRI-3");
  assert.equal(completed[0].effectiveDone, true);

  assert.deepEqual(focusAlignmentSummary(active, 3), { focusCount: 3, alignedCount: 2 });
});

test("reorderPriorityIds and nudgePriorityId maintain strict forced ranking", () => {
  assert.deepEqual(reorderPriorityIds(["A", "B", "C", "D"], "D", "B", "before"), ["A", "D", "B", "C"]);
  assert.deepEqual(reorderPriorityIds(["A", "B", "C", "D"], "A", "C", "after"), ["B", "C", "A", "D"]);
  assert.deepEqual(nudgePriorityId(["A", "B", "C"], "C", "top"), ["C", "A", "B"]);
  assert.deepEqual(nudgePriorityId(["A", "B", "C"], "B", "up"), ["B", "A", "C"]);
  assert.deepEqual(nudgePriorityId(["A", "B", "C"], "B", "down"), ["A", "C", "B"]);
});

test("searchImportableTickets searches across all boards and omits already-pinned or finished tickets", () => {
  const projects = [makeProject("P1", "PlaatoOS", "PLA"), makeProject("P2", "Jefecito", "JEF")];
  const tasks = [
    makeTask("PLA-1", "P1", "Fix checkout", "in_progress"),
    makeTask("JEF-2", "P2", "Build priority board", "ready"),
    makeTask("JEF-3", "P2", "Done task", "done"),
    makeTask("JEF-4", "P2", "Archived task", "in_progress", "2026-12-14T00:00:00Z"),
  ];
  const results = searchImportableTickets(tasks, projects, new Set(["PLA-1"]), "jef");
  assert.equal(results.length, 1);
  assert.equal(results[0].task.id, "JEF-2");
  assert.equal(results[0].projectName, "Jefecito");
});
