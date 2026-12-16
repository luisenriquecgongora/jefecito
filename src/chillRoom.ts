/**
 * Chill & game room along the front of every office floor (pure layout and seating, tested on
 * its own; officeState.ts makes room for it and officeScene.ts draws it and walks workers there).
 *
 * Who goes there comes from the real state of each ticket's terminal:
 * - an agent at its usage limit recharges on the sofa until the limit resets,
 * - an agent idle for a while plays at an arcade machine,
 * - a finished (Done, not yet archived) ticket celebrates at the party table.
 * When the state changes (the limit resets, the agent gets busy, the ticket is archived) the
 * worker walks back to the desk or leaves. Spots are limited; anyone without one stays at the desk.
 */

/** Extra floor depth added at the front for the room. */
export const CHILL_ROOM_DEPTH = 3.4;
/** Width kept free on the left of the room for the entrance corridor and door mat. */
const CORRIDOR = 2.8;
/** An agent this long without output counts as idle and takes a break. */
export const BREAK_AFTER_QUIET_SECS = 300;

export type ChillSpotKind = "sofa" | "arcade" | "party";

export interface ChillSpot {
  kind: ChillSpotKind;
  /** Where the worker stands or sits. */
  x: number;
  z: number;
}

export interface ChillRoomLayout {
  /** Room rectangle in floor coordinates. */
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** Centre line of the room. */
  zMid: number;
  spots: ChillSpot[];
  /** Furniture positions for drawing. */
  arcades: { x: number; z: number }[];
  sofa: { x: number; z: number; width: number };
  table: { x: number; z: number };
}

/** The room's rectangle, furniture and spots for a floor of this size. */
export function chillRoomLayout(width: number, depth: number): ChillRoomLayout {
  const hw = width / 2;
  const hd = depth / 2;
  const x0 = -hw + CORRIDOR;
  const x1 = hw - 0.4;
  const z0 = hd - CHILL_ROOM_DEPTH;
  const z1 = hd;
  const zMid = (z0 + z1) / 2;
  const arcades = [{ x: x0 + 0.6, z: z0 + 0.5 }, { x: x0 + 1.6, z: z0 + 0.5 }];
  const sofaSeats = [x1 - 1.6, x1 - 2.2, x1 - 2.8];
  const sofa = { x: x1 - 2.2, z: zMid + 0.95, width: 2.1 };
  const table = { x: (x0 + 2.4 + (x1 - 3.4)) / 2, z: zMid - 0.1 };
  const spots: ChillSpot[] = [
    ...sofaSeats.map(x => ({ kind: "sofa" as const, x, z: zMid + 0.45 })),
    ...arcades.map(a => ({ kind: "arcade" as const, x: a.x, z: a.z + 0.7 })),
    { kind: "party", x: table.x - 0.75, z: table.z },
    { kind: "party", x: table.x + 0.75, z: table.z },
    { kind: "party", x: table.x, z: table.z + 0.75 },
  ];
  return { x0, x1, z0, z1, zMid, spots, arcades, sofa, table };
}

/** What the room needs to know about a desk. */
export interface BreakDesk {
  taskId: string;
  occupied: boolean;
  done?: boolean;
  /** The desk's activity kind (officeState.ts DeskActivity.kind). */
  kind: string;
  quietSecs: number;
}

export interface BreakSeat extends ChillSpot {
  label: string;
}

/** Which spot a desk's worker would want, if any. */
export function breakWanted(d: BreakDesk): ChillSpotKind | null {
  if (d.done) return "party";
  if (!d.occupied) return null;
  if (d.kind === "limit") return "sofa";
  if (d.kind === "idle" && d.quietSecs >= BREAK_AFTER_QUIET_SECS) return "arcade";
  return null;
}

const LABELS: Record<ChillSpotKind, string> = {
  sofa: "🔋 Recharging until the limit resets",
  arcade: "🎮 On a break",
  party: "🎉 Celebrating",
};

/**
 * Seats workers in the room: ticket IDs in sorted order get the free spots of the kind they want,
 * so the same worker keeps the same seat between refreshes. Returns taskId → seat.
 */
export function assignBreaks(desks: readonly BreakDesk[], layout: ChillRoomLayout): Map<string, BreakSeat> {
  const free: Record<ChillSpotKind, ChillSpot[]> = { sofa: [], arcade: [], party: [] };
  for (const s of layout.spots) free[s.kind].push(s);
  const out = new Map<string, BreakSeat>();
  for (const d of [...desks].sort((a, b) => a.taskId.localeCompare(b.taskId))) {
    const want = breakWanted(d);
    if (!want) continue;
    const spot = free[want].shift();
    if (spot) out.set(d.taskId, { ...spot, label: LABELS[want] });
  }
  return out;
}
