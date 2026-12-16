import test from "node:test";
import assert from "node:assert/strict";
import { currentStepId, moveStep, nextStepStatus, stepChip, stepProgress } from "../src/stepsState.ts";

test("clicking a node cycles todo, doing, done", () => {
  assert.equal(nextStepStatus("todo"), "doing");
  assert.equal(nextStepStatus("doing"), "done");
  assert.equal(nextStepStatus("done"), "todo");
  assert.equal(nextStepStatus("skipped"), "todo");
});

test("progress leaves skipped steps out", () => {
  assert.deepEqual(stepProgress([{ status: "done" }, { status: "todo" }, { status: "skipped" }]), { done: 1, total: 2 });
  assert.deepEqual(stepProgress([]), { done: 0, total: 0 });
});

test("the current step is the one in progress, else the first not started", () => {
  const s = (id: string, status: "todo" | "doing" | "done" | "skipped") => ({ id, status });
  assert.equal(currentStepId([s("a", "done"), s("b", "todo"), s("c", "doing")]), "c");
  assert.equal(currentStepId([s("a", "done"), s("b", "skipped"), s("c", "todo")]), "c");
  assert.equal(currentStepId([s("a", "done"), s("b", "skipped")]), null);
});

test("moving a step swaps it with its neighbour and stops at the ends", () => {
  assert.deepEqual(moveStep(["a", "b", "c"], "b", -1), ["b", "a", "c"]);
  assert.deepEqual(moveStep(["a", "b", "c"], "b", 1), ["a", "c", "b"]);
  assert.deepEqual(moveStep(["a", "b", "c"], "a", -1), ["a", "b", "c"]);
  assert.deepEqual(moveStep(["a", "b", "c"], "c", 1), ["a", "b", "c"]);
  assert.deepEqual(moveStep(["a"], "x", 1), ["a"]);
});

test("cards show steps done out of total, or nothing", () => {
  assert.equal(stepChip({ stepCount: 5, stepDone: 2 }), "◇ 2/5");
  assert.equal(stepChip({ stepCount: 0, stepDone: 0 }), null);
  assert.equal(stepChip({}), null);
});
