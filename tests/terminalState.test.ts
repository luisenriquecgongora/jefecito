import test from "node:test";
import assert from "node:assert/strict";
import { chunksAfterSnapshot, HARNESS_LAUNCHERS, launchKeystrokes, withRunning } from "../src/terminalState.ts";

test("chunks already in the snapshot are dropped, later ones kept in order", () => {
  const pending = [
    { taskId: "T", offset: 10, data: "b" },
    { taskId: "T", offset: 0, data: "a" },
    { taskId: "T", offset: 12, data: "c" },
    { taskId: "U", offset: 20, data: "other ticket" },
  ];
  assert.deepEqual(chunksAfterSnapshot("T", 10, pending).map(c => c.data), ["b", "c"]);
  assert.deepEqual(chunksAfterSnapshot("T", 0, pending).map(c => c.data), ["a", "b", "c"]);
  assert.deepEqual(chunksAfterSnapshot("T", 99, pending), []);
});

test("launching a harness types its command and Enter", () => {
  assert.equal(launchKeystrokes(" claude "), "claude\r");
  assert.ok(HARNESS_LAUNCHERS.some(h => h.key === "agy" && h.command.includes("--mode auto")));
});

test("running set adds once and removes", () => {
  assert.deepEqual(withRunning([], "T", true), ["T"]);
  assert.deepEqual(withRunning(["T"], "T", true), ["T"]);
  assert.deepEqual(withRunning(["T", "U"], "T", false), ["U"]);
});
