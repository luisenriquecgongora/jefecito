import test from "node:test";
import assert from "node:assert/strict";
import { highlightSet, layoutGraph } from "../src/graphLayout.ts";

const c = (hash: string, ...parents: string[]) => ({ hash, parents });

test("linear history stays in one lane", () => {
  const { rows, width } = layoutGraph([c("c", "b"), c("b", "a"), c("a")]);
  assert.equal(width, 1);
  assert.deepEqual(rows.map(r => r.col), [0, 0, 0]);
  assert.deepEqual(rows[0].edges, [{ from: 0, to: 0, lane: 0 }]);
  assert.deepEqual(rows[2].edges, [], "root commit has no line below");
});

test("merge opens a second lane that rejoins at the fork point", () => {
  // m = merge(d, f); f on a feature branch off b; d on main off b
  const { rows, width } = layoutGraph([c("m", "d", "f"), c("f", "b"), c("d", "b"), c("b")]);
  assert.equal(width, 2);
  assert.deepEqual(rows.map(r => r.col), [0, 1, 0, 0]);
  assert.deepEqual(rows[0].edges.sort((x, y) => x.to - y.to), [{ from: 0, to: 0, lane: 0 }, { from: 0, to: 1, lane: 1 }], "merge fans out to both parents");
  // After d, both lanes wait for b: lane 1 converges into b's column.
  assert.deepEqual(rows[2].edges.sort((x, y) => x.lane - y.lane), [{ from: 0, to: 0, lane: 0 }, { from: 1, to: 0, lane: 1 }]);
});

test("two branch tips get separate columns and free lanes are reused", () => {
  const { rows, width } = layoutGraph([c("x", "a"), c("y", "a"), c("a", "r"), c("z", "r"), c("r")]);
  assert.deepEqual(rows.map(r => r.col), [0, 1, 0, 1, 0]);
  assert.equal(width, 2, "z reuses the lane freed when y joined a");
});

test("merge whose second parent is already in a lane draws a cross edge", () => {
  const { rows } = layoutGraph([c("t", "p"), c("m", "q", "p"), c("p", "q"), c("q")]);
  assert.ok(rows[1].edges.some(e => e.from === 1 && e.to === 0), "m links over to p's existing lane");
});

test("history cut by the limit keeps lines running off the bottom", () => {
  const { rows } = layoutGraph([c("b", "a")]);
  assert.deepEqual(rows[0].edges, [{ from: 0, to: 0, lane: 0 }]);
});

test("highlight includes an epic's descendants", () => {
  const parent: Record<string, string> = { A: "E", S: "A", B: "E" };
  const set = highlightSet("E", id => parent[id], ["A", "S", "B", "X"]);
  assert.deepEqual([...set].sort(), ["A", "B", "E", "S"]);
  assert.equal(highlightSet("", id => parent[id], ["A"]).size, 0);
});
