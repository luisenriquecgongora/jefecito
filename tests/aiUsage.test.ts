import test from "node:test";
import assert from "node:assert/strict";
import { shortTokens, summarizeUsage, windowLabel, type SessionUsage } from "../src/aiUsage.ts";

const row = (p: Partial<SessionUsage>): SessionUsage => ({ taskId: "T", harness: "claude", sessionId: "s", updatedAt: "", model: null, contextTokens: null, contextWindow: null, limits: [], ...p });
const tail = (harness: string | null, state: any = "working") => ({ lines: [], state, quietSecs: 0, harness });

test("claude shows tokens without a percent; codex gets a percent and limits", () => {
  const out = summarizeUsage([
    row({ taskId: "A", contextTokens: 50_000 }),
    row({ taskId: "B", contextTokens: 208_000 }),
    row({ taskId: "C", harness: "codex", contextTokens: 129_200, contextWindow: 258_400, updatedAt: "2026-12-10T08:00:00Z", limits: [{ usedPercent: 26, windowMinutes: 300, resetsAt: null }, { usedPercent: 40, windowMinutes: 10080, resetsAt: null }] }),
  ], { A: tail("Claude"), C: tail("Codex", "limit") });
  assert.deepEqual(out.map(r => r.key), ["claude", "codex"]);
  assert.deepEqual(out[0].context, { taskId: "B", tokens: 208_000, percent: null });
  assert.equal(out[0].running, 1);
  assert.deepEqual(out[1].context, { taskId: "C", tokens: 129_200, percent: 50 });
  assert.equal(out[1].atLimit, 1);
  assert.equal(out[1].limit?.usedPercent, 40);
});

test("antigravity appears from the terminal only, and idle harnesses are left out", () => {
  const out = summarizeUsage([], { X: tail("Gemini", "limit"), Y: tail(null) });
  assert.deepEqual(out.map(r => [r.key, r.running, r.atLimit, r.context]), [["agy", 1, 1, null]]);
  assert.deepEqual(summarizeUsage([], {}), []);
});

test("labels", () => {
  assert.equal(shortTokens(208_000), "208k");
  assert.equal(shortTokens(1_500_000), "1.5M");
  assert.equal(shortTokens(950), "950");
  assert.equal(windowLabel(300), "5-h");
  assert.equal(windowLabel(10080), "weekly");
  assert.equal(windowLabel(43200), "30-day");
  assert.equal(windowLabel(null), "limit");
});

test("each harness lists its running tickets, the ones needing attention first", () => {
  const t = (harness: string, state: "working" | "waiting" | "limit" | "idle") => ({ lines: [], state, quietSecs: 0, harness });
  const [claude] = summarizeUsage([], { B: t("Claude", "idle"), A: t("Claude", "working"), C: t("Claude", "waiting"), Z: t("Codex", "working") });
  assert.equal(claude.running, 3);
  assert.deepEqual(claude.live, [
    { taskId: "C", state: "waiting" },
    { taskId: "A", state: "working" },
    { taskId: "B", state: "idle" },
  ]);
});

test("a ticket handed from Claude to Codex counts only under Codex", () => {
  const rows = [
    row({ taskId: "PLA-1", harness: "claude", updatedAt: "2026-12-10T16:25:00Z", contextTokens: 150000, contextWindow: 200000 }),
    row({ taskId: "PLA-2", harness: "claude", updatedAt: "2026-12-10T15:00:00Z", contextTokens: 40000, contextWindow: 200000 }),
  ];
  const out = summarizeUsage(rows, { "PLA-1": tail("Codex") });
  const claude = out.find(r => r.key === "claude")!;
  const codex = out.find(r => r.key === "codex")!;
  assert.equal(claude.context?.taskId, "PLA-2", "the handed-off ticket's old context is no longer Claude's");
  assert.deepEqual(codex.live.map(l => l.taskId), ["PLA-1"]);
});

test("with no terminal open, a ticket belongs to the harness of its newest session", () => {
  const rows = [
    row({ taskId: "T", harness: "claude", updatedAt: "2026-12-10T10:00:00Z", contextTokens: 9000 }),
    row({ taskId: "T", harness: "codex", updatedAt: "2026-12-10T12:00:00Z", contextTokens: 5000 }),
  ];
  const out = summarizeUsage(rows, {});
  assert.equal(out.find(r => r.key === "codex")?.context?.taskId, "T");
  assert.equal(out.find(r => r.key === "claude"), undefined, "Claude has nothing left to show");
});

test("OpenCode and Grok terminals get their own rows", () => {
  const out = summarizeUsage([], { A: tail("OpenCode"), B: tail("Grok", "waiting") });
  assert.deepEqual(out.map(r => [r.label, r.running]), [["OpenCode", 1], ["Grok", 1]]);
});

test("on one board, only its tickets count, but the account's limit still shows", () => {
  const rows = [
    row({ taskId: "A-1", harness: "codex", updatedAt: "2026-12-10T10:00:00Z", contextTokens: 9000, limits: [{ usedPercent: 40, windowMinutes: 300, resetsAt: null }] }),
    row({ taskId: "B-1", harness: "codex", updatedAt: "2026-12-10T11:00:00Z", contextTokens: 5000, limits: [{ usedPercent: 55, windowMinutes: 300, resetsAt: null }] }),
  ];
  const tails = { "A-1": tail("Codex"), "B-1": tail("Codex"), "B-2": tail("Claude") };
  const board = summarizeUsage(rows, tails, new Set(["B-1", "B-2"]));
  const codex = board.find(r => r.key === "codex")!;
  assert.deepEqual(codex.live.map(l => l.taskId), ["B-1"]);
  assert.equal(codex.context?.taskId, "B-1");
  assert.equal(codex.limit?.usedPercent, 55, "newest account limit");
  assert.deepEqual(board.find(r => r.key === "claude")?.live.map(l => l.taskId), ["B-2"]);
  assert.equal(summarizeUsage(rows, tails).find(r => r.key === "codex")!.running, 2, "all boards");
  assert.equal(summarizeUsage(rows, tails, new Set(["Z-9"])).length, 0, "nothing on this board");
});

test("the scope is this board unless all was saved", async () => {
  const { parseUsageScope } = await import("../src/aiUsage.ts");
  assert.equal(parseUsageScope(null), "board");
  assert.equal(parseUsageScope("all"), "all");
  assert.equal(parseUsageScope("weird"), "board");
});
