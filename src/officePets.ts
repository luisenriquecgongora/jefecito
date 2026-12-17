/**
 * Office pets: a dog and a cat that live on each office floor (pure behaviour, tested on its own;
 * officeScene.ts only draws them).
 *
 * They copy what pets do in real offices, and react to what the team is doing:
 * - The dog greets people as they arrive and keeps someone company when they are stuck. Office dogs
 *   are linked to lower stress and more talk between coworkers.
 * - The cat naps on quiet desks, sits on the keyboard of whoever has been working without a break
 *   (a real office cat's "take a break" signal), and lies in the sun by the window.
 * - At night both sleep in their bed.
 */

export type PetKind = "dog" | "cat";
export type PetActivity = "wander" | "greet" | "comfort" | "visit" | "kitchen" | "nap" | "keyboard" | "window" | "sleep" | "walk";

/** What a pet needs to know about a desk. */
export interface PetDesk {
  taskId: string;
  title: string;
  x: number;
  z: number;
  /** A worker sits here (a terminal runs for the ticket). */
  occupied: boolean;
  /** Waiting for the user: an approval gate, a question, or a usage limit. */
  needsYou: boolean;
  /** The agent is actively doing something (editing, building, testing, thinking...). */
  busy: boolean;
  /** Seconds since the terminal last printed anything. */
  quietSecs: number;
}

/** Landmarks of one floor, in its world coordinates (floor centre = 0,0). */
export interface PetRoom {
  width: number;
  depth: number;
  night: boolean;
  door: { x: number; z: number };
  kitchen: { x: number; z: number };
  bed: { x: number; z: number };
  window: { x: number; z: number };
  /** The park across the street (outside.ts), when the floor has one: pets go there for walks. */
  park?: { x0: number; x1: number; z0: number; z1: number };
}

export interface Pet {
  kind: PetKind;
  name: string;
  x: number;
  z: number;
  /** Where it is heading. */
  tx: number;
  tz: number;
  activity: PetActivity;
  /** Short caption, e.g. "Byte is keeping JEF-1 company". */
  label: string;
  /** The desk it is busy with, if any. */
  targetId: string | null;
  /** Seconds left to stay once it arrives. */
  dwell: number;
  /** -1 faces left, 1 faces right (for drawing). */
  facing: 1 | -1;
  walking: boolean;
}

export const PET_NAMES: Record<PetKind, string> = { dog: "Byte", cat: "Pixel" };
/** World units per second; the cat strolls, the dog trots. */
export const PET_SPEED: Record<PetKind, number> = { dog: 1.6, cat: 0.9 };
/** A desk quiet this long counts as a nap spot for the cat. */
export const NAP_QUIET_SECS = 120;

type Rand = () => number;

interface Goal {
  x: number;
  z: number;
  activity: PetActivity;
  label: string;
  targetId: string | null;
  dwell: number;
}

const short = (title: string) => (title.length > 22 ? `${title.slice(0, 21)}…` : title);
const pick = <T,>(items: readonly T[], rand: Rand): T => items[Math.min(items.length - 1, Math.floor(rand() * items.length))];

/** A random free spot inside the room, away from the walls. */
function randomSpot(room: PetRoom, rand: Rand): { x: number; z: number } {
  const hw = room.width / 2 - 1.2;
  const hd = room.depth / 2 - 1.2;
  return { x: -hw + rand() * hw * 2, z: -hd + rand() * hd * 2 };
}

/** A random spot in the park, away from its edges. */
function parkSpotFor(park: NonNullable<PetRoom["park"]>, rand: Rand): { x: number; z: number } {
  const m = 0.6;
  return { x: park.x0 + m + rand() * Math.max(0, park.x1 - park.x0 - 2 * m), z: park.z0 + m + rand() * Math.max(0, park.z1 - park.z0 - 2 * m) };
}

/** The next thing a pet decides to do, given the floor right now. */
export function petGoal(kind: PetKind, desks: readonly PetDesk[], room: PetRoom, rand: Rand = Math.random): Goal {
  const name = PET_NAMES[kind];
  if (room.night) {
    return { ...room.bed, activity: "sleep", label: `${name} is asleep`, targetId: null, dwell: 30 };
  }
  const seated = desks.filter(d => d.occupied);
  if (kind === "dog") {
    const stuck = seated.filter(d => d.needsYou);
    if (stuck.length > 0) {
      const d = pick(stuck, rand);
      return { x: d.x + 0.75, z: d.z + 0.55, activity: "comfort", label: `${name} keeps ${short(d.title)} company until you answer`, targetId: d.taskId, dwell: 14 };
    }
    const roll = rand();
    if (roll < 0.3 && seated.length > 0) {
      const d = pick(seated, rand);
      return { x: d.x + 0.75, z: d.z + 0.55, activity: "visit", label: `${name} says hi to ${short(d.title)}`, targetId: d.taskId, dwell: 6 };
    }
    if (roll < 0.5) {
      return { ...room.kitchen, activity: "kitchen", label: `${name} is hoping for snacks`, targetId: null, dwell: 8 };
    }
    if (roll < 0.65 && room.park) {
      return { ...parkSpotFor(room.park, rand), activity: "walk", label: `${name} is out for a walk in the park`, targetId: null, dwell: 12 };
    }
    return { ...randomSpot(room, rand), activity: "wander", label: `${name} is sniffing around`, targetId: null, dwell: 3 };
  }
  // Cat
  const roll = rand();
  const grinding = seated.filter(d => d.busy && d.quietSecs < 30);
  if (roll < 0.35 && grinding.length > 0) {
    const d = pick(grinding, rand);
    return { x: d.x, z: d.z - 0.15, activity: "keyboard", label: `${name} sits on ${short(d.title)}'s keyboard: time for a break?`, targetId: d.taskId, dwell: 12 };
  }
  const napSpots = seated.filter(d => !d.busy && !d.needsYou && d.quietSecs >= NAP_QUIET_SECS);
  if (roll < 0.7 && napSpots.length > 0) {
    const d = pick(napSpots, rand);
    return { x: d.x, z: d.z - 0.15, activity: "nap", label: `${name} naps on ${short(d.title)}'s quiet desk`, targetId: d.taskId, dwell: 25 };
  }
  if (roll < 0.85) {
    return { ...room.window, activity: "window", label: `${name} is sunbathing by the window`, targetId: null, dwell: 20 };
  }
  if (roll < 0.92 && room.park) {
    return { ...parkSpotFor(room.park, rand), activity: "walk", label: `${name} is chasing leaves in the park`, targetId: null, dwell: 10 };
  }
  return { ...randomSpot(room, rand), activity: "wander", label: `${name} is on patrol`, targetId: null, dwell: 4 };
}

function aim(pet: Pet, g: Goal): Pet {
  const dx = g.x - pet.x;
  return {
    ...pet,
    tx: g.x,
    tz: g.z,
    activity: g.activity,
    label: g.label,
    targetId: g.targetId,
    dwell: g.dwell,
    walking: Math.hypot(dx, g.z - pet.z) > 0.05,
    facing: Math.abs(dx) > 0.01 ? (dx > 0 ? 1 : -1) : pet.facing,
  };
}

/** A new pet, sitting in its bed until its first decision. */
export function newPet(kind: PetKind, room: PetRoom): Pet {
  const off = kind === "dog" ? -0.35 : 0.35;
  return { kind, name: PET_NAMES[kind], x: room.bed.x + off, z: room.bed.z, tx: room.bed.x + off, tz: room.bed.z, activity: "sleep", label: `${PET_NAMES[kind]} is waking up`, targetId: null, dwell: kind === "dog" ? 1 : 2.5, facing: 1, walking: false };
}

/** The dog trots to the door to greet someone who just arrived. Cats do not do this. */
export function greetArrival(pet: Pet, room: PetRoom, who: string): Pet {
  if (pet.kind !== "dog" || room.night) return pet;
  return aim(pet, { x: room.door.x + 0.6, z: room.door.z - 0.4, activity: "greet", label: `${pet.name} runs to greet ${short(who)}`, targetId: null, dwell: 4 });
}

/**
 * Advances a pet by dt seconds: walk toward the target, stay for its dwell time, then decide again.
 * A pet comforting or napping at a desk gives up early if that desk no longer fits (answered, busy, gone).
 */
export function stepPet(pet: Pet, dt: number, desks: readonly PetDesk[], room: PetRoom, rand: Rand = Math.random): Pet {
  if (room.night && pet.activity !== "sleep") return aim(pet, petGoal(pet.kind, desks, room, rand));
  if (pet.targetId && !pet.walking) {
    const d = desks.find(x => x.taskId === pet.targetId);
    const stillFits = d && d.occupied && (
      pet.activity === "comfort" ? d.needsYou
      : pet.activity === "nap" ? !d.busy && !d.needsYou
      : true
    );
    if (!stillFits) return aim(pet, petGoal(pet.kind, desks, room, rand));
  }
  if (pet.walking) {
    const dx = pet.tx - pet.x;
    const dz = pet.tz - pet.z;
    const dist = Math.hypot(dx, dz);
    const step = PET_SPEED[pet.kind] * dt;
    if (dist <= step) return { ...pet, x: pet.tx, z: pet.tz, walking: false };
    return { ...pet, x: pet.x + (dx / dist) * step, z: pet.z + (dz / dist) * step, facing: Math.abs(dx) > 0.01 ? (dx > 0 ? 1 : -1) : pet.facing };
  }
  const dwell = pet.dwell - dt;
  if (dwell > 0) return { ...pet, dwell };
  return aim(pet, petGoal(pet.kind, desks, room, rand));
}

/** Landmarks for a floor of this size, matching where officeScene.ts draws the door, kitchen, bed and window. */
export function petRoomFor(width: number, depth: number, night: boolean): PetRoom {
  const hw = width / 2;
  const hd = depth / 2;
  return {
    width,
    depth,
    night,
    door: { x: -hw + 1.15, z: hd - 0.9 },
    kitchen: { x: -hw + 1.25, z: -hd + 2.6 },
    // Back-right corner of the chill & game room (chillRoom.ts), clear of the sofa.
    bed: { x: hw - 0.8, z: hd - 3.4 + 0.8 },
    // Below the back-wall window, which spans x = 0.5 .. hw - 1.7.
    window: { x: Math.max(0.9, (hw - 1.2) / 2), z: -hd + 0.85 },
  };
}
