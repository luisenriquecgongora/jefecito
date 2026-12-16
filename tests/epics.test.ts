import test from "node:test";
import assert from "node:assert/strict";
import { depthOf, descendantIds, heightOf, isEpicLike, parentCandidates, progress, projectMovePlan } from "../src/epics.ts";
import { groupByEpic, rollupState } from "../src/matrixState.ts";
import type { MatrixRow, Task } from "../src/types.ts";

const task = (id: string, parentId: string | null = null, projectId = "P", kind = "task"): Task => ({
  id, projectId, title: id, description: "", status: "backlog", priority: "P2", kind, repoPath: "", branch: "", owner: "",
  sourceHarness: "", sessionId: "", acceptance: "", notes: "", claimedBy: "", createdAt: "", updatedAt: "",
  parentId, position: 0, childCount: 0, childDone: 0,
});

// E > A > S, E > B, X top-level, F in another project
const tasks = [task("E", null, "P", "epic"), task("A", "E"), task("S", "A"), task("B", "E"), task("X"), task("F", null, "Q")];

test("progress ignores tickets without children and clamps done", () => {
  assert.equal(progress({ childCount: 0, childDone: 0 }), null);
  assert.deepEqual(progress({ childCount: 4, childDone: 1 }), { done: 1, total: 4, pct: 25 });
  assert.equal(isEpicLike({ kind: "task", childCount: 2 }), true);
  assert.equal(isEpicLike({ kind: "task", childCount: 0 }), false);
});

test("tree helpers: descendants, depth, height", () => {
  assert.deepEqual([...descendantIds(tasks, "E")].sort(), ["A", "B", "S"]);
  assert.equal(depthOf(tasks, "S"), 3);
  assert.equal(heightOf(tasks, "E"), 3);
  assert.equal(heightOf(tasks, "B"), 1);
});

test("parent candidates exclude self, descendants, other projects and too-deep spots", () => {
  assert.deepEqual(parentCandidates(tasks, tasks[4]).map(t => t.id), ["E", "A", "B"], "X can go under E, A or B but not S (depth 4)");
  assert.deepEqual(parentCandidates(tasks, tasks[0]).map(t => t.id), [], "E has height 3: nothing above it fits");
  assert.deepEqual(parentCandidates(tasks, tasks[1]).map(t => t.id), ["E", "X"], "A has height 2: B (depth 2) would make 4 levels");
});

const row = (taskId: string, ...present: boolean[]): MatrixRow => ({
  taskId, branchIn: [], lastSeen: "",
  cells: present.map((p, i) => ({ stage: ["dev", "master"][i], presentIn: p ? ["api"] : [], expectedIn: ["api"] })),
});

test("rollup: full only when every child is full", () => {
  assert.equal(rollupState(["full", "full"]), "full");
  assert.equal(rollupState(["full", "none"]), "partial");
  assert.equal(rollupState(["none", "na"]), "none");
  assert.equal(rollupState(["na"]), "na");
});

test("groupByEpic groups children under the epic and counts untraced children as none", () => {
  const rows = [row("X", true, false), row("A", true, true), row("B", true, false)];
  const parentOf = (id: string) => tasks.find(t => t.id === id)?.parentId;
  const children = (id: string) => tasks.filter(t => t.parentId === id).map(t => t.id);
  const items = groupByEpic(rows, ["dev", "master"], parentOf, children);
  assert.equal(items.length, 2);
  assert.equal(items[0].kind, "row");
  const g = items[1];
  assert.ok(g.kind === "epic");
  assert.equal(g.epicId, "E");
  assert.deepEqual(g.members.map(m => m.taskId), ["A", "B"]);
  assert.deepEqual(g.states, ["full", "partial"], "dev: A and B full; master: only A");
  const onlyA = groupByEpic([row("A", true, true)], ["dev", "master"], parentOf, children);
  assert.ok(onlyA[0].kind === "epic");
  assert.deepEqual(onlyA[0].untraced, ["B"]);
  assert.deepEqual(onlyA[0].states, ["partial", "partial"], "B has no commits yet, so the epic is not fully in dev");
});

test("a project move takes subtrees along and skips tickets under another selected one", () => {
  const tasks = [task("E"), task("S", "E"), task("U", "S"), task("D", "E"), task("X")];
  assert.deepEqual(projectMovePlan(tasks, ["E"]), { roots: ["E"], total: 4 });
  assert.deepEqual(projectMovePlan(tasks, ["U", "E", "X"]), { roots: ["E", "X"], total: 5 }, "U follows E");
  assert.deepEqual(projectMovePlan(tasks, ["S"]), { roots: ["S"], total: 2 });
  assert.deepEqual(projectMovePlan(tasks, ["X"]), { roots: ["X"], total: 1 });
});
