/**
 * The building's elevator: when a ticket moves to another board (project), its worker walks to the
 * elevator next to the entrance, rides it to the other board's floor, and walks to the new desk
 * (pure rules, tested on their own; officeScene.ts draws the shaft, the car and the walks).
 */

/** Walking speed of workers in officeScene.ts (world units per second). */
export const WALK_SPEED = 3.4;
const RIDE_BASE_SECS = 1.0;
const RIDE_SECS_PER_FLOOR = 0.6;

/** Where a worker stands to get in or out: just inside the left wall, behind the entrance mat. */
export function elevatorDoor(width: number, depth: number): { x: number; z: number } {
  return { x: -width / 2 + 0.75, z: depth / 2 - 1.9 };
}

/** How long the walk to the elevator and the ride take. */
export function elevatorTrip(from: { x: number; z: number }, door: { x: number; z: number }, floorsApart: number): { walkSecs: number; rideSecs: number } {
  return {
    walkSecs: Math.hypot(door.x - from.x, door.z - from.z) / WALK_SPEED,
    rideSecs: RIDE_BASE_SECS + RIDE_SECS_PER_FLOOR * Math.max(1, Math.abs(floorsApart)),
  };
}

export interface BoardMove {
  taskId: string;
  from: string;
  to: string;
}

/** Tickets that were on one board before and are on another now (taskId → projectId maps). */
export function boardMoves(before: ReadonlyMap<string, string>, now: ReadonlyMap<string, string>): BoardMove[] {
  const out: BoardMove[] = [];
  for (const [taskId, to] of now) {
    const from = before.get(taskId);
    if (from && from !== to) out.push({ taskId, from, to });
  }
  return out.sort((a, b) => a.taskId.localeCompare(b.taskId));
}

/** Height of the elevator car at `elapsed` seconds into a ride from `fromY` to `toY` (eased; parked at the end). */
export function carHeight(fromY: number, toY: number, elapsed: number, rideSecs: number): number {
  const k = Math.min(1, Math.max(0, elapsed / rideSecs));
  const eased = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
  return fromY + (toY - fromY) * eased;
}
