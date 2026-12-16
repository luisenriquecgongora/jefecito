import test from "node:test";
import assert from "node:assert/strict";
import { assignBreaks, BREAK_AFTER_QUIET_SECS, breakWanted, CHILL_ROOM_DEPTH, chillRoomLayout, type BreakDesk } from "../src/chillRoom.ts";

const desk = (over: Partial<BreakDesk>): BreakDesk => ({ taskId: "JEF-1", occupied: true, kind: "edit", quietSecs: 0, ...over });

test("the room runs along the front of the floor, right of the entrance corridor", () => {
  const r = chillRoomLayout(12, 12);
  assert.equal(r.z1, 6);
  assert.equal(r.z0, 6 - CHILL_ROOM_DEPTH);
  assert.equal(r.x0, -6 + 2.8, "door corridor stays free");
  for (const s of r.spots) {
    assert.ok(s.x > r.x0 && s.x < r.x1 && s.z > r.z0 && s.z < r.z1, `${s.kind} spot outside the room`);
  }
  assert.deepEqual(r.spots.map(s => s.kind).sort(), ["arcade", "arcade", "party", "party", "party", "sofa", "sofa", "sofa"]);
});

test("limit → sofa, long idle → arcade, done → party; working stays at the desk", () => {
  assert.equal(breakWanted(desk({ kind: "limit" })), "sofa");
  assert.equal(breakWanted(desk({ kind: "idle", quietSecs: BREAK_AFTER_QUIET_SECS })), "arcade");
  assert.equal(breakWanted(desk({ kind: "idle", quietSecs: 60 })), null, "a short pause is not a break");
  assert.equal(breakWanted(desk({ done: true, occupied: false, kind: "idle" })), "party");
  assert.equal(breakWanted(desk({ kind: "waiting" })), null, "waiting on you: stays put");
  assert.equal(breakWanted(desk({ occupied: false, kind: "empty" })), null);
});

test("seats are stable by ticket ID and limited; extras stay at their desks", () => {
  const r = chillRoomLayout(12, 12);
  const desks = ["C", "A", "B"].map(id => desk({ taskId: id, kind: "idle", quietSecs: 900 }));
  const seats = assignBreaks(desks, r);
  assert.deepEqual([...seats.keys()].sort(), ["A", "B"], "two arcade machines");
  assert.equal(seats.get("A")!.kind, "arcade");
  assert.equal(seats.get("A")!.label, "🎮 On a break");
  const again = assignBreaks([...desks].reverse(), r);
  assert.deepEqual(again.get("A"), seats.get("A"), "same seat whatever the order");
  const mixed = assignBreaks([desk({ taskId: "L", kind: "limit" }), desk({ taskId: "D", done: true, occupied: false, kind: "idle" })], r);
  assert.equal(mixed.get("L")!.kind, "sofa");
  assert.equal(mixed.get("D")!.kind, "party");
});
