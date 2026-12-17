import test from "node:test";
import assert from "node:assert/strict";
import { formatTaskCopyText } from "../src/ticketUpdates.ts";

const task: any = { id: "PLA-1", title: "Tips per worker", description: "", status: "ready", priority: "normal", projectId: "P", repoPath: "C:/repo", branch: "", acceptance: "", notes: "", createdAt: "", updatedAt: "" };
const ctx: any = { project: null, statusMap: {}, events: [], gitHistory: [], approvals: [] };

test("agent prompts ask to save plans to the ticket's Plan tab", () => {
  for (const mode of ["prompt", "continuation", "handoff", "coordinator"] as const) {
    const text = formatTaskCopyText(task, mode, ctx);
    assert.ok(text.includes("jefecito plan PLA-1 --file <plan.md>"), mode);
  }
  assert.ok(!formatTaskCopyText(task, "ref", ctx).includes("jefecito plan"), "ref has no agent instructions");
});

test("agent prompts ask for a reason and amend vs new version on every plan save", () => {
  const text = formatTaskCopyText(task, "prompt", ctx);
  assert.ok(text.includes('jefecito plan PLA-1 --file <plan.md> --reason "<why>"'));
  assert.ok(text.includes("--amend") && text.includes("--new-version"));
});

test("agent prompts tell the agent to work through the ticket's steps", () => {
  for (const mode of ["prompt", "continuation"] as const) {
    assert.ok(formatTaskCopyText(task, mode, ctx).includes('jefecito step add PLA-1 "<step>"'), `${mode}: no steps yet`);
    const withSteps = formatTaskCopyText({ ...task, stepCount: 3, stepDone: 1 }, mode, ctx);
    assert.ok(withSteps.includes("This ticket has 3 steps (1 done)"), mode);
    assert.ok(withSteps.includes("jefecito step list PLA-1"), mode);
  }
  assert.ok(!formatTaskCopyText(task, "ref", ctx).includes("jefecito step"), "ref has no agent instructions");
});

test("agent prompts mention the Research room only when the board's curiosity switch is on", () => {
  for (const mode of ["prompt", "continuation"] as const) {
    assert.ok(!formatTaskCopyText(task, mode, ctx).includes("jefecito propose"), `${mode}: off by default`);
    const project = { id: "P", name: "Lab", curiosityEnabled: true, curiosityBudget: 2, curiosityTopics: "perf\n\nsecurity" };
    const text = formatTaskCopyText(task, mode, { ...ctx, project });
    assert.ok(text.includes('jefecito propose "<title>"') && text.includes("--project P"), mode);
    assert.ok(text.includes("never start, branch, commit or merge") && text.includes("At most 2 per day"), mode);
    assert.ok(text.includes("Topics this board cares about: perf; security"), mode);
  }
});
