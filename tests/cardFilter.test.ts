import test from "node:test";
import assert from "node:assert/strict";
import { byIdMap, cardKind, filterByKind, filterTopLevel, loadShowKinds, loadTopLevelOnly, parentLabel, saveShowKinds, saveTopLevelOnly, SHOW_ALL, subtasksOf } from "../src/cardFilter.ts";

const all = [
  { id: "E1", kind: "epic", title: "Course setup", status: "todo" },
  { id: "T1", kind: "task", parentId: "E1", title: "Install the environment for week one", status: "doing" },
  { id: "T2", kind: "task", title: "Read chapter 1", status: "todo" },
  { id: "S1", kind: "task", parentId: "T1", title: "Install Python", status: "done" },
  { id: "S2", kind: "task", parentId: "T1", title: "Install Jupyter", status: "todo" },
  { id: "O1", kind: "task", parentId: "GONE", title: "Orphan", status: "todo" },
];
const byId = byIdMap(all);

test("tickets under an epic are tasks, tickets under a task are subtasks", () => {
  assert.deepEqual(all.map(t => cardKind(t, byId)), ["epic", "task", "task", "subtask", "subtask", "task"]);
});

test("unticked kinds leave the board", () => {
  const ids = (show: typeof SHOW_ALL) => filterByKind(all, all, show).map(t => t.id);
  assert.deepEqual(ids(SHOW_ALL), all.map(t => t.id));
  assert.deepEqual(ids({ epic: true, task: true, subtask: false }), ["E1", "T1", "T2", "O1"]);
  assert.deepEqual(ids({ epic: false, task: false, subtask: true }), ["S1", "S2"]);
});

test("a task's subtasks and how many are done", () => {
  const r = subtasksOf("T1", all, s => s === "done");
  assert.deepEqual(r.items.map(t => t.id), ["S1", "S2"]);
  assert.equal(r.done, 1);
  assert.equal(subtasksOf("T2", all, () => true).items.length, 0);
  assert.equal(subtasksOf("E1", all, () => true).items.length, 1, "an epic's children are its tasks, not epics");
});

test("cards name their parent by title, shortened", () => {
  assert.equal(parentLabel(all[3], byId), "in: Install the environment for wee…");
  assert.equal(parentLabel(all[1], byId, 40), "in: Course setup");
  assert.equal(parentLabel(all[5], byId), "in: GONE");
  assert.equal(parentLabel(all[2], byId), null);
});

test("the choice is saved per board and defaults to everything", () => {
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  assert.deepEqual(loadShowKinds("P1", storage), SHOW_ALL);
  saveShowKinds("P1", { epic: true, task: true, subtask: false }, storage);
  assert.deepEqual(loadShowKinds("P1", storage), { epic: true, task: true, subtask: false });
  assert.deepEqual(loadShowKinds("P2", storage), SHOW_ALL, "other boards keep their own");
  data.set("jefecito.show-kinds.P1", "{bad");
  assert.deepEqual(loadShowKinds("P1", storage), SHOW_ALL);
});

test("top level only keeps epics and standalone tasks, hides anything with a parent", () => {
  const all = [
    { id: "E", kind: "epic" },
    { id: "E-EMPTY", kind: "epic" },
    { id: "T-IN-E", kind: "task", parentId: "E" },
    { id: "SUB", kind: "task", parentId: "T-IN-E" },
    { id: "SOLO", kind: "task" },
    { id: "ORPHAN", kind: "task", parentId: "GONE" },
  ];
  assert.deepEqual(filterTopLevel(all, all, true).map(t => t.id), ["E", "E-EMPTY", "SOLO", "ORPHAN"]);
  assert.equal(filterTopLevel(all, all, false).length, all.length, "off shows everything");
});

test("top level only is saved per board", () => {
  const data: Record<string, string> = {};
  const storage = { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => { data[k] = v; } };
  assert.equal(loadTopLevelOnly("P1", storage), false);
  saveTopLevelOnly("P1", true, storage);
  assert.equal(loadTopLevelOnly("P1", storage), true);
  assert.equal(loadTopLevelOnly("P2", storage), false);
});
