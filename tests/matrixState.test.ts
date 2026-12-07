import test from "node:test";
import assert from "node:assert/strict";
import { cellState, fullyPromoted, furthestStage, hasPartial } from "../src/matrixState.ts";
import type { MatrixCell, MatrixRow } from "../src/types.ts";

const cell = (stage: string, presentIn: string[], expectedIn: string[]): MatrixCell => ({ stage, presentIn, expectedIn });
const row = (cells: MatrixCell[], branchIn: string[] = []): MatrixRow => ({ taskId: "PLA-1234ABCD", branchIn, cells, lastSeen: "" });

test("cell is full, partial, none or not applicable", () => {
  assert.equal(cellState(cell("dev", ["api", "web"], ["api", "web"])), "full");
  assert.equal(cellState(cell("master", ["api"], ["api", "web"])), "partial");
  assert.equal(cellState(cell("master", [], ["api"])), "none");
  assert.equal(cellState(cell("main", [], [])), "na");
});

test("presence outside the expected repos does not make a cell full", () => {
  assert.equal(cellState(cell("dev", ["other"], ["api"])), "none");
});

test("row helpers: furthest stage, fully promoted, half-promoted", () => {
  const partial = row([cell("dev", ["api", "web"], ["api", "web"]), cell("master", ["api"], ["api", "web"]), cell("main", [], [])]);
  assert.equal(furthestStage(partial), "dev");
  assert.equal(hasPartial(partial), true);
  assert.equal(fullyPromoted(partial), false);
  const done = row([cell("dev", ["api"], ["api"]), cell("master", ["api"], ["api"]), cell("main", [], [])]);
  assert.equal(furthestStage(done), "master");
  assert.equal(fullyPromoted(done), true, "na stages are ignored");
  const branchOnly = row([cell("dev", [], ["api"]), cell("master", [], ["api"])], ["api"]);
  assert.equal(furthestStage(branchOnly), "");
  assert.equal(fullyPromoted(branchOnly), false);
});
