import test from "node:test";
import assert from "node:assert/strict";
import { applyCardMove, computeColumnOrder, dropSide } from "../src/cardOrder.ts";

const task = (id: string, status: string, boardPosition = 0) => ({
  id,
  status,
  boardPosition,
  updatedAt: "2026-12-14T00:00:00Z",
});

test("dropSide splits a card cleanly at its vertical midpoint", () => {
  assert.equal(dropSide(100, { top: 100, height: 80 }), "before");
  assert.equal(dropSide(139, { top: 100, height: 80 }), "before");
  assert.equal(dropSide(140, { top: 100, height: 80 }), "after");
  assert.equal(dropSide(179, { top: 100, height: 80 }), "after");
});

test("computeColumnOrder reorders cards within the same column", () => {
  const all = [task("A", "backlog"), task("B", "backlog"), task("C", "backlog")];
  assert.deepEqual(computeColumnOrder(all, "backlog", "C", "A", "before"), ["C", "A", "B"]);
  assert.deepEqual(computeColumnOrder(all, "backlog", "A", "B", "after"), ["B", "A", "C"]);
  assert.deepEqual(computeColumnOrder(all, "backlog", "A"), ["B", "C", "A"]);
  assert.equal(computeColumnOrder(all, "backlog", "B", "B", "before"), null);
});

test("computeColumnOrder preserves relative spots of filtered-out cards", () => {
  // B is hidden by a UI filter, A and C are visible; dragging C before A must keep B after A.
  const all = [task("A", "backlog"), task("B", "backlog"), task("C", "backlog"), task("D", "ready")];
  assert.deepEqual(computeColumnOrder(all, "backlog", "C", "A", "before"), ["C", "A", "B"]);
  // Dragging A after C keeps B at the top where it was relative to C.
  assert.deepEqual(computeColumnOrder(all, "backlog", "A", "C", "after"), ["B", "C", "A"]);
});

test("computeColumnOrder moves a card from another column into a precise slot", () => {
  const all = [task("A", "backlog"), task("B", "backlog"), task("X", "ready")];
  assert.deepEqual(computeColumnOrder(all, "backlog", "X", "B", "before"), ["A", "X", "B"]);
  assert.deepEqual(computeColumnOrder(all, "backlog", "X", "B", "after"), ["A", "B", "X"]);
  assert.deepEqual(computeColumnOrder(all, "backlog", "X"), ["A", "B", "X"]);
});

test("applyCardMove updates array order, status and boardPosition optimistically", () => {
  const all = [task("A", "backlog", 0), task("B", "backlog", 1), task("X", "ready", 3)];
  const ordered = computeColumnOrder(all, "backlog", "X", "B", "before")!;
  const moved = applyCardMove(all, "backlog", "X", "B", "before", ordered, "2026-12-14T10:00:00Z");

  assert.deepEqual(moved.map(t => `${t.id}:${t.status}:${t.boardPosition}`), [
    "A:backlog:0",
    "X:backlog:1",
    "B:backlog:2",
  ]);
  assert.equal(moved[1].updatedAt, "2026-12-14T10:00:00Z");
  assert.equal(moved[0].updatedAt, "2026-12-14T00:00:00Z");
});

test("applyCardMove within same column keeps updatedAt intact", () => {
  const all = [task("A", "backlog", 0), task("B", "backlog", 1), task("C", "backlog", 2)];
  const ordered = computeColumnOrder(all, "backlog", "C", "A", "before")!;
  const moved = applyCardMove(all, "backlog", "C", "A", "before", ordered, "2026-12-14T10:00:00Z");

  assert.deepEqual(moved.map(t => `${t.id}:${t.boardPosition}`), ["C:0", "A:1", "B:2"]);
  assert.equal(moved[0].updatedAt, "2026-12-14T00:00:00Z");
});
