import test from "node:test";
import assert from "node:assert/strict";
import { formatTaskCopyText } from "../src/ticketUpdates.ts";

const task: any = { id: "PLA-1", title: "Tips per worker", description: "", status: "ready", priority: "normal", projectId: "P", repoPath: "C:/repo", branch: "", acceptance: "", notes: "", createdAt: "", updatedAt: "" };
const ctx: any = { project: null, statusMap: {}, events: [], gitHistory: [], approvals: [] };

test("agent prompts ask for before/after screenshots on UI changes", () => {
  for (const mode of ["prompt", "continuation", "handoff", "coordinator"] as const) {
    const text = formatTaskCopyText(task, mode, ctx);
    assert.ok(text.includes("jefecito shot add PLA-1 <before.png> --before"), mode);
    assert.ok(text.includes("jefecito shot add PLA-1 <after.png> --after"), mode);
  }
  assert.ok(!formatTaskCopyText(task, "ref", ctx).includes("jefecito shot"), "ref has no agent instructions");
});
