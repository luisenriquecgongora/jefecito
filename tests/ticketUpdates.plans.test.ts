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
