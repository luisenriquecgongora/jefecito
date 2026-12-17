import test from "node:test";
import assert from "node:assert/strict";
import { shownProjects, undergroundCount } from "../src/underground.ts";

const boards = [
  { id: "A", hidden: false },
  { id: "S", hidden: true },
  { id: "B" },
];

test("Underground boards are left out until shown", () => {
  assert.deepEqual(shownProjects(boards, false, "A").map(p => p.id), ["A", "B"]);
  assert.deepEqual(shownProjects(boards, true, "A").map(p => p.id), ["A", "S", "B"], "shown in their saved order");
  assert.equal(undergroundCount(boards), 1);
});

test("the board you are on stays visible even when hidden", () => {
  assert.deepEqual(shownProjects(boards, false, "S").map(p => p.id), ["A", "S", "B"]);
});
