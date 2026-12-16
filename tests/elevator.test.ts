import test from "node:test";
import assert from "node:assert/strict";
import { boardMoves, carHeight, elevatorDoor, elevatorTrip, WALK_SPEED } from "../src/elevator.ts";

test("the elevator door is inside the left wall, behind the entrance", () => {
  assert.deepEqual(elevatorDoor(12, 14), { x: -5.25, z: 5.1 });
});

test("a trip is the walk to the door plus a ride that grows with the floors", () => {
  const door = { x: 0, z: 0 };
  const one = elevatorTrip({ x: 3, z: 4 }, door, 1);
  assert.equal(one.walkSecs, 5 / WALK_SPEED);
  assert.equal(one.rideSecs, 1.6);
  assert.equal(elevatorTrip({ x: 0, z: 0 }, door, -3).rideSecs, 1.0 + 0.6 * 3, "down counts like up");
  assert.equal(elevatorTrip({ x: 0, z: 0 }, door, 0).rideSecs, 1.6, "at least one floor");
});

test("only tickets that changed board are moves", () => {
  const before = new Map([["A", "P1"], ["B", "P1"], ["C", "P2"]]);
  const now = new Map([["A", "P2"], ["B", "P1"], ["D", "P1"]]);
  assert.deepEqual(boardMoves(before, now), [{ taskId: "A", from: "P1", to: "P2" }]);
});

test("the car eases from floor to floor and parks", () => {
  assert.equal(carHeight(0, 10, 0, 2), 0);
  assert.equal(carHeight(0, 10, 1, 2), 5);
  assert.equal(carHeight(0, 10, 2, 2), 10);
  assert.equal(carHeight(0, 10, 9, 2), 10);
  assert.ok(carHeight(0, 10, 0.4, 2) < 2, "starts slowly");
});
