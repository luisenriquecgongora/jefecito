import test from "node:test";
import assert from "node:assert/strict";
import { columnBrief, columnSummary } from "../src/columnBrief.ts";
import { briefForOtherTicket } from "../src/terminalState.ts";

const t = (id: string, title: string, branch = ""): any => ({ id, title, branch, projectId: "PRJ-1", status: "review" });
const pr = (n: number, checks: string | null): any => ({ repo: "web", number: n, title: "", state: "OPEN", draft: false, url: `https://x/${n}`, branch: "b", checks, updatedAt: "" });
const gate = (id: string, taskId: string, status = "pending"): any => ({ id, taskId, status, gateKey: "merge_prod", targetBranch: "main", summary: "ok" });

const tickets = [t("JEF-AAAAAAAA", "First", "feat/a"), t("JEF-BBBBBBBB", "Second"), t("JEF-CCCCCCCC", "Third")];
const prs = { "JEF-AAAAAAAA": pr(1, "SUCCESS"), "JEF-CCCCCCCC": pr(3, "FAILURE") };
const approvals = [gate("APR-1", "JEF-CCCCCCCC"), gate("APR-2", "JEF-AAAAAAAA", "approved")];

test("the column summary puts tickets with a gate waiting first and counts what needs attention", () => {
  const s = columnSummary(tickets, approvals, prs);
  assert.equal(s.rows[0].task.id, "JEF-CCCCCCCC");
  assert.deepEqual([s.pendingGates, s.failing, s.noPr], [1, 1, 1]);
  assert.equal(s.rows.find(r => r.task.id === "JEF-AAAAAAAA")!.pending.length, 0, "decided gates are not waiting");
});

test("the column brief lists every ticket, the merge procedure, and forbids self-approval", () => {
  const col = t("JEF-C0100001", "Column · Review");
  const text = columnBrief(col, "Review", columnSummary(tickets, approvals, prs), { name: "Web", protectedBranches: "master, main" } as any);
  for (const x of tickets) assert.ok(text.includes(`${x.id}: ${x.title}`), x.id);
  assert.ok(text.includes("PR web#3 (open CI failure)") && text.includes("[gate waiting: merge_prod -> main]"));
  assert.ok(text.includes("branch feat/a") === false && text.includes("PR web#1"), "a PR wins over the bare branch");
  assert.ok(text.includes("jefecito gate request <ID> --gate merge_prod --branch master"), "first protected branch is the target");
  assert.ok(text.includes("Never approve or reject a gate yourself"));
  assert.ok(text.includes("Never merge a ticket whose gate is not approved"));
  assert.deepEqual(briefForOtherTicket(text, col.id), [], "the terminal accepts it: it names its own column ticket");
});
