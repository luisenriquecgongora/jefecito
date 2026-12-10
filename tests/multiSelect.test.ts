import test from "node:test";
import assert from "node:assert/strict";
import { canArchiveAll, defaultKeep, menuTargets, rangeSelected, toggleSelected } from "../src/multiSelect.ts";

test("ctrl-click adds and removes; the open ticket joins the first time", () => {
  assert.deepEqual(toggleSelected([], "B", "A"), ["A", "B"]);
  assert.deepEqual(toggleSelected([], "A", "A"), ["A"]);
  assert.deepEqual(toggleSelected(["A", "B"], "C", "A"), ["A", "B", "C"]);
  assert.deepEqual(toggleSelected(["A", "B"], "A", "A"), ["B"]);
  assert.deepEqual(toggleSelected([], "B", null), ["B"]);
});

test("shift-click selects everything between the anchor and the card, either direction", () => {
  const order = ["A", "B", "C", "D"];
  assert.deepEqual(rangeSelected(order, "B", "D"), ["B", "C", "D"]);
  assert.deepEqual(rangeSelected(order, "D", "B"), ["B", "C", "D"]);
  assert.deepEqual(rangeSelected(order, null, "C"), ["C"]);
  assert.deepEqual(rangeSelected(order, "Z", "C"), ["C"]);
});

test("right-click acts on the selection only when the card is in it", () => {
  assert.deepEqual(menuTargets(["A", "B"], "B"), ["A", "B"]);
  assert.deepEqual(menuTargets(["A", "B"], "C"), ["C"]);
});

test("archive needs every target finished; merge keeps the oldest by default", () => {
  const fin = new Set(["done", "cancelled"]);
  assert.equal(canArchiveAll([{ status: "done" }, { status: "cancelled" }], fin), true);
  assert.equal(canArchiveAll([{ status: "done" }, { status: "ready" }], fin), false);
  assert.equal(canArchiveAll([], fin), false);
  assert.equal(defaultKeep([{ id: "B", createdAt: "2" }, { id: "A", createdAt: "1" }]), "A");
  assert.equal(defaultKeep([]), null);
});
