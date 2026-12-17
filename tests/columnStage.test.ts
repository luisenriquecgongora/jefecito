import test from "node:test";
import assert from "node:assert/strict";
import { columnStage, patrolPhase } from "../src/columnStage.ts";

const st = (index: number, key: string, hasLocal: boolean, hasCloud: boolean): any => ({ index, key, label: key, x: index * 4, hasLocal, hasCloud, isFinalLocal: false, isCloudOnly: !hasLocal });
const stations = [st(0, "dev", true, true), st(1, "main", true, true), st(2, "prod", false, true)];

test("a column maps to the stage it names, on the ground for local and the cloud for remote", () => {
  assert.deepEqual(columnStage("Review on local dev", "review_in_local_dev", stations), { stationIndex: 0, layer: "ground" });
  assert.deepEqual(columnStage("On origin/main", "origin_main", stations), { stationIndex: 1, layer: "cloud" });
  assert.deepEqual(columnStage("Local main", "local_main", stations), { stationIndex: 1, layer: "ground" });
  assert.deepEqual(columnStage("Released to production", "released", stations), { stationIndex: 2, layer: "cloud" }, "prod station has only a cloud platform");
});

test("a column that names no stage has no patrol; stage words must match whole words", () => {
  assert.equal(columnStage("Backlog", "backlog", stations), null);
  assert.equal(columnStage("Devices", "devices", stations), null, "'devices' is not 'dev'");
});

test("the patrol goes back and forth between 0 and 1", () => {
  for (let t = 0; t < 30; t += 0.7) {
    const p = patrolPhase(t, "JEF-1");
    assert.ok(p >= 0 && p <= 1, String(p));
  }
  assert.notEqual(patrolPhase(1, "JEF-1"), patrolPhase(1, "JEF-2"), "agents are spread out");
});
