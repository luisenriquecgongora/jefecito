import test from "node:test";
import assert from "node:assert/strict";
import {
  computeColumnMigrations,
  moveWorkflowStatus,
  normalizeWorkflowStatuses,
  suggestTargetStatusKey,
} from "../src/workflowMigration.ts";
import type { ProjectStatus, Task } from "../src/types.ts";

function makeStatus(key: string, label: string, position: number, extra: Partial<ProjectStatus> = {}): ProjectStatus {
  return {
    key,
    label,
    color: "#7A7F87",
    description: "",
    position,
    isDone: false,
    isCancelled: false,
    wipLimit: 0,
    ...extra,
  };
}

function makeTask(id: string, status: string): Task {
  return {
    id,
    projectId: "PRJ-1",
    title: `Task ${id}`,
    description: "",
    status,
    priority: "P2",
    kind: "task",
    repoPath: "",
    branch: "",
    owner: "",
    sourceHarness: "ui",
    sessionId: "",
    acceptance: "",
    notes: "",
    claimedBy: "",
    leaseExpiresAt: null,
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
    startedAt: null,
    completedAt: null,
  };
}

test("computeColumnMigrations only includes removed/changed columns that actually have tickets", () => {
  const current = [
    makeStatus("backlog", "Backlog", 0),
    makeStatus("ready", "To Do", 1),
    makeStatus("qa", "QA Review", 2),
    makeStatus("done", "Done", 3, { isDone: true }),
  ];
  const next = [
    makeStatus("todo", "To Do", 0),
    makeStatus("doing", "Doing", 1),
    makeStatus("completed", "Completed", 2, { isDone: true }),
  ];
  const tasks = [
    makeTask("JEF-1", "ready"),
    makeTask("JEF-2", "qa"),
    makeTask("JEF-3", "qa"),
    makeTask("JEF-4", "done"),
    // Note: "backlog" has 0 tickets -> should NOT appear in migration modal
  ];

  const migrations = computeColumnMigrations(tasks, current, next);
  assert.deepEqual(
    migrations.map(m => [m.fromKey, m.ticketCount, m.suggestedToKey]),
    [
      ["ready", 1, "todo"],        // matched by label "To Do"
      ["qa", 2, "doing"],          // matched by position/non-terminal
      ["done", 1, "completed"],    // matched by isDone semantic flag
    ],
  );
  assert.equal(migrations.some(m => m.fromKey === "backlog"), false);
});

test("computeColumnMigrations returns empty array when all ticket statuses remain valid", () => {
  const current = [
    makeStatus("ready", "To Do", 0),
    makeStatus("unused", "Unused", 1),
    makeStatus("done", "Done", 2, { isDone: true }),
  ];
  const next = [
    makeStatus("ready", "To Do", 0),
    makeStatus("done", "Done", 1, { isDone: true }),
  ];
  const tasks = [makeTask("JEF-1", "ready"), makeTask("JEF-2", "done")];

  const migrations = computeColumnMigrations(tasks, current, next);
  assert.equal(migrations.length, 0);
});

test("normalizeWorkflowStatuses deduplicates keys and normalizes order", () => {
  const cleaned = normalizeWorkflowStatuses([
    makeStatus(" In Progress ", "In Progress", 5),
    makeStatus("in_progress", "Duplicate", 6),
    makeStatus("   ", "", 7),
    makeStatus("done", "Done", 8, { isDone: true, isCancelled: true }),
  ]);
  assert.equal(cleaned.length, 2);
  assert.equal(cleaned[0].key, "in_progress");
  assert.equal(cleaned[0].position, 0);
  assert.equal(cleaned[1].key, "done");
  assert.equal(cleaned[1].position, 1);
  assert.equal(cleaned[1].isDone, true);
  assert.equal(cleaned[1].isCancelled, false);
});

test("suggestTargetStatusKey matches aliases like in_progress -> doing", () => {
  const next = [
    makeStatus("todo", "Queue", 0),
    makeStatus("doing", "Building", 1),
    makeStatus("shipped", "Shipped", 2, { isDone: true }),
  ];
  assert.equal(suggestTargetStatusKey(makeStatus("in_progress", "Working", 1), "in_progress", next), "doing");
});

test("computeColumnMigrations includeAllOccupied includes kept columns that have tickets for immediate remapping", () => {
  const current = [
    makeStatus("backlog", "Backlog", 0),
    makeStatus("ready", "To Do", 1),
    makeStatus("review", "Review", 2),
    makeStatus("done", "Done", 3, { isDone: true }),
  ];
  const copied = [
    makeStatus("backlog", "Backlog", 0),
    makeStatus("ready", "To Do", 1),
    makeStatus("review", "Review", 2),
    makeStatus("review_in_local", "Review in Local Dev", 3),
    makeStatus("done", "Done", 4, { isDone: true }),
  ];
  const tasks = [
    makeTask("JEF-1", "backlog"),
    makeTask("JEF-2", "review"),
    makeTask("JEF-3", "done"),
    // ready has 0 tickets -> excluded
  ];

  const items = computeColumnMigrations(tasks, current, copied, true);
  assert.deepEqual(
    items.map(i => [i.fromKey, i.ticketCount, i.suggestedToKey, i.isRemoved]),
    [
      ["backlog", 1, "backlog", false],
      ["review", 1, "review", false],
      ["done", 1, "done", false],
    ],
  );
  assert.equal(items.some(i => i.fromKey === "ready"), false);
});

test("moveWorkflowStatus moves a column down, before the target row", () => {
  assert.deepEqual(moveWorkflowStatus(["a", "b", "c", "d"], 0, 3), ["b", "c", "a", "d"]);
});

test("moveWorkflowStatus moves a column up, before the target row", () => {
  assert.deepEqual(moveWorkflowStatus(["a", "b", "c", "d"], 3, 1), ["a", "d", "b", "c"]);
});

test("moveWorkflowStatus moves a column to the end", () => {
  assert.deepEqual(moveWorkflowStatus(["a", "b", "c"], 0, 3), ["b", "c", "a"]);
});

test("moveWorkflowStatus leaves order unchanged for no-op and out-of-range moves", () => {
  const list = ["a", "b", "c"];
  assert.deepEqual(moveWorkflowStatus(list, 1, 1), list);
  assert.deepEqual(moveWorkflowStatus(list, 1, 2), list);
  assert.deepEqual(moveWorkflowStatus(list, 5, 0), list);
  assert.notStrictEqual(moveWorkflowStatus(list, 1, 1), list);
});
