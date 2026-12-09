import test from "node:test";
import assert from "node:assert/strict";
import { buildRestorePlan, dismissKey, loadDismissed, restoreActions, resumeLine, saveDismissed } from "../src/restoreState.ts";
import type { TaskInfo } from "../src/restoreState.ts";

const session = (taskId: string, harness = "claude", sessionId = "abc-1", cwd = "C:/repo") =>
  ({ taskId, harness, sessionId, cwd, startedAt: "", updatedAt: "", source: "launched" });
const tasks = new Map<string, TaskInfo>([
  ["T-1", { title: "Running one", closed: false }],
  ["T-2", { title: "Ended one", closed: false }],
  ["T-3", { title: "Finished", closed: true }],
  ["T-4", { title: "Dismissed", closed: false }],
]);

test("running shells come first, ended conversations only when worth resuming", () => {
  const plan = buildRestorePlan(
    ["T-1"],
    [session("T-1"), session("T-2", "agy"), session("T-3"), session("T-4"), session("T-9"), session("T-2b", "bash")],
    tasks,
    new Set([dismissKey(session("T-4"))]),
  );
  assert.deepEqual(plan.map(i => [i.taskId, i.kind, i.checked]), [["T-1", "running", true], ["T-2", "ended", true]]);
  assert.equal(plan[0].title, "Running one");
  assert.equal(plan[1].harness, "agy");
});

test("an unknown running ticket is still listed, by its id", () => {
  assert.equal(buildRestorePlan(["X-1"], [], tasks, new Set())[0].title, "X-1");
});

test("continue stops unticked shells, resumes ticked ended ones, forgets unticked ended ones", () => {
  const plan = buildRestorePlan(["T-1"], [session("T-2"), session("T-4", "codex", "zz")], tasks, new Set());
  plan[0].checked = false;
  plan[2].checked = false;
  const a = restoreActions(plan);
  assert.deepEqual(a.stop, ["T-1"]);
  assert.deepEqual(a.resume.map(i => i.taskId), ["T-2"]);
  assert.deepEqual(a.dismiss, ["T-4:zz"]);
});

test("the resume line moves to the conversation's folder when the shell starts elsewhere", () => {
  const [item] = buildRestorePlan([], [session("T-2", "claude", "abc-1", "C:/wt/feature")], tasks, new Set());
  assert.equal(resumeLine(item, "pwsh.exe", "C:/wt/feature/"), "claude --resume abc-1");
  assert.equal(resumeLine(item, "powershell.exe", "C:/repo"), "Set-Location -LiteralPath 'C:/wt/feature'; claude --resume abc-1");
  assert.equal(resumeLine({ ...item, cwd: "/home/x/it's" }, "/bin/bash", "/home/x"), "cd '/home/x/it'\\''s'; claude --resume abc-1");
  assert.equal(resumeLine({ ...item, harness: "bash" }, "pwsh.exe", "C:/repo"), null);
});

test("dismissed conversations are remembered, newest last, without duplicates", () => {
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  saveDismissed(["A:1", "B:2"], storage);
  saveDismissed(["A:1"], storage);
  assert.deepEqual([...loadDismissed(storage)], ["B:2", "A:1"]);
  data.set("jefecito.restore.dismissed", "not json");
  assert.equal(loadDismissed(storage).size, 0);
});
