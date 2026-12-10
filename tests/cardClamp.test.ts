import test from "node:test";
import assert from "node:assert/strict";
import { CARD_SUBTASKS_MAX, visibleSubtasks } from "../src/cardClamp.ts";

test("an expanded card lists at most five subtasks and counts the rest", () => {
  const items = Array.from({ length: 8 }, (_, i) => i);
  assert.deepEqual(visibleSubtasks(items), { shown: [0, 1, 2, 3, 4], hidden: 3 });
  assert.equal(CARD_SUBTASKS_MAX, 5);
});

test("short lists are shown whole and odd limits are safe", () => {
  assert.deepEqual(visibleSubtasks([1, 2]), { shown: [1, 2], hidden: 0 });
  assert.deepEqual(visibleSubtasks([], 3), { shown: [], hidden: 0 });
  assert.deepEqual(visibleSubtasks([1, 2], -1), { shown: [], hidden: 2 });
});
