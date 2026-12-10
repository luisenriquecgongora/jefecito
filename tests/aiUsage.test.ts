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
