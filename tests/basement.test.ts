import test from "node:test";
import assert from "node:assert/strict";
import { BASEMENT_DEPTH, basementLabel, basementLayout, serverLights, trashPiles, type SystemHealth } from "../src/basement.ts";

const health: SystemHealth = { apiOk: true, apiPort: 47621, daemonOk: false, dbOk: true, dbBytes: 3 * 1024 * 1024, tickets: 40, trash: 2, hiddenBoards: 1, checkedAt: "x" };

test("basement rooms fill the office's front band, left to right, without gaps", () => {
  const l = basementLayout(14, 12);
  assert.equal(l.z1, 6);
  assert.equal(l.z1 - l.z0, BASEMENT_DEPTH);
  assert.deepEqual(l.rooms.map(r => r.kind), ["stairs", "underground", "trash", "server"]);
  assert.equal(l.rooms[0].x0, -7);
  assert.equal(l.rooms[3].x1, 7);
  for (let i = 1; i < l.rooms.length; i++) assert.equal(l.rooms[i].x0, l.rooms[i - 1].x1);
});

test("a shallow office keeps the band inside its depth", () => {
  const l = basementLayout(10, 3);
  assert.equal(l.z0, -1.5);
});

test("server lights follow the health check, unknown until it answers", () => {
  assert.deepEqual(serverLights(null).map(l => l.ok), [null, null, null]);
  const lights = serverLights(health);
  assert.deepEqual(lights.map(l => l.ok), [true, false, true]);
  assert.equal(lights[0].label, "API :47621 up");
  assert.equal(lights[2].label, "DB 3.0 MB ok");
});

test("room signs carry the counts", () => {
  assert.equal(basementLabel("trash", health), "🗑 Trash · 2");
  assert.equal(basementLabel("underground", health), "⛏ Underground · 1 board");
  assert.equal(basementLabel("server", health), "🖥 Server room · 1 down");
  assert.equal(basementLabel("server", { ...health, daemonOk: true }), "🖥 Server room · all up");
  assert.equal(basementLabel("trash", null), "🗑 Trash");
});

test("trash piles are capped", () => {
  assert.equal(trashPiles(0), 0);
  assert.equal(trashPiles(3), 3);
  assert.equal(trashPiles(40), 8);
});
