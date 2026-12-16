import test from "node:test";
import assert from "node:assert/strict";
import { cardChips, chipForTab, ensureBaseline, markSeen, readSeen } from "../src/ticketChips.ts";

function memStore() {
  const data: Record<string, string> = {};
  return { data, getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => { data[k] = v; } };
}
const ALL = { mode: "advanced" as const, plan: true, screens: true };
const labels = (s: ReturnType<typeof readSeen>, t: Parameters<typeof cardChips>[1], o = ALL) => cardChips(s, t, o).map(c => c.label);

test("first run takes a baseline so existing activity shows no chips", () => {
  const s = memStore();
  const old = { id: "A", planEventId: 5, screenEventId: 7, updateEventId: 9 };
  const state = ensureBaseline(s, [old, { id: "B" }]);
  assert.equal(state.baseline, 9);
  assert.deepEqual(labels(state, old), []);
  // A second call keeps the stored baseline.
  assert.equal(ensureBaseline(s, [{ id: "C", planEventId: 50 }]).baseline, 9);
});

test("events after the baseline show chips until their tab is opened", () => {
  const s = memStore();
  ensureBaseline(s, [{ id: "A", planEventId: 3 }]);
  const t = { id: "A", planEventId: 10, screenEventId: 11, updateEventId: 12 };
  assert.deepEqual(labels(readSeen(s), t), ["new plan", "new shots", "new update"]);

  assert.equal(markSeen(s, t, "plan"), true);
  assert.equal(markSeen(s, t, "plan"), false, "nothing newer to record");
  assert.deepEqual(labels(readSeen(s), t), ["new shots", "new update"]);

  // A changed plan brings the chip back.
  assert.deepEqual(labels(readSeen(s), { ...t, planEventId: 20 }), ["new plan", "new shots", "new update"]);
});

test("Light mode hides shot chips; switched-off features hide theirs", () => {
  const s = memStore();
  ensureBaseline(s, []);
  const t = { id: "A", planEventId: 1, screenEventId: 2, updateEventId: 3 };
  assert.deepEqual(labels(readSeen(s), t, { ...ALL, mode: "light" }), ["new plan", "new update"]);
  assert.deepEqual(labels(readSeen(s), t, { ...ALL, plan: false, screens: false }), ["new update"]);
});

test("tabs map to the chip they clear", () => {
  assert.equal(chipForTab("plan"), "plan");
  assert.equal(chipForTab("screens"), "screens");
  assert.equal(chipForTab("updates"), "updates");
  assert.equal(chipForTab("terminal"), "updates", "watching the agent's terminal counts as seeing its updates");
  assert.equal(chipForTab("git"), null);
});

test("broken storage reads as no state", () => {
  const s = memStore();
  s.data["jefecito.seenActivity"] = "{oops";
  assert.equal(readSeen(s), null);
  assert.deepEqual(cardChips(null, { id: "A", planEventId: 9 }, ALL), []);
});
