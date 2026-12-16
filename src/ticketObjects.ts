/**
 * Every ticket gets a small voxel object (a rocket, a mug, a duck...) picked from its ID.
 * The object sits on the agent's desk in the office and rides the factory belt in place of a
 * plain box, so a desk and its work on the production line are matched by shape, not only by
 * colour. The ticket colour still tints one part of each object.
 */
export type TicketObjectKind =
  | "rocket" | "mug" | "plant" | "star" | "heart" | "gem" | "key" | "bulb" | "duck" | "trophy"
  | "mushroom" | "cone" | "apple" | "bolt" | "book" | "robot" | "tree" | "ghost" | "house" | "crown";

/** One voxel: centre x/z and base y inside a 1×1×1 cell, size, colour ("T" = the ticket's colour). */
export type Voxel = [x: number, y: number, z: number, w: number, h: number, d: number, color: string];

const OBJECTS: Record<TicketObjectKind, { label: string; voxels: Voxel[] }> = {
  rocket: { label: "Rocket", voxels: [
    [0, 0, 0, 0.5, 0.12, 0.12, "T"], [0, 0, 0, 0.12, 0.12, 0.5, "T"],
    [0, 0.05, 0, 0.26, 0.6, 0.26, "#F8FAFC"], [0, 0.42, 0.135, 0.12, 0.12, 0.02, "#38BDF8"],
    [0, 0.65, 0, 0.18, 0.14, 0.18, "#EF4444"], [0, 0.79, 0, 0.08, 0.1, 0.08, "#EF4444"],
  ] },
  mug: { label: "Mug", voxels: [
    [0, 0, 0, 0.42, 0.5, 0.42, "T"], [0.27, 0.12, 0, 0.1, 0.28, 0.1, "T"],
    [0, 0.5, 0, 0.34, 0.02, 0.34, "#6B3F1D"], [0, 0.56, 0, 0.06, 0.16, 0.06, "rgba(226,232,240,0.7)"],
  ] },
  plant: { label: "Plant", voxels: [
    [0, 0, 0, 0.36, 0.3, 0.36, "#B45309"], [0, 0.3, 0, 0.5, 0.26, 0.5, "#16A34A"],
    [0, 0.56, 0, 0.32, 0.22, 0.32, "#22C55E"], [0, 0.78, 0, 0.12, 0.12, 0.12, "T"],
  ] },
  star: { label: "Star", voxels: [
    [0, 0.2, 0, 0.7, 0.2, 0.18, "#FACC15"], [0, 0, 0, 0.2, 0.62, 0.18, "#FACC15"],
    [0, 0.12, 0, 0.42, 0.16, 0.16, "#FDE047"], [0, 0.28, 0.1, 0.12, 0.12, 0.04, "T"],
  ] },
  heart: { label: "Heart", voxels: [
    [-0.16, 0.36, 0, 0.3, 0.3, 0.2, "#EF4444"], [0.16, 0.36, 0, 0.3, 0.3, 0.2, "#EF4444"],
    [0, 0.14, 0, 0.42, 0.28, 0.2, "#DC2626"], [0, 0, 0, 0.18, 0.16, 0.2, "#DC2626"], [0, 0, 0, 0.6, 0.04, 0.4, "T"],
  ] },
  gem: { label: "Gem", voxels: [
    [0, 0, 0, 0.16, 0.14, 0.16, "T"], [0, 0.14, 0, 0.36, 0.16, 0.36, "T"],
    [0, 0.3, 0, 0.52, 0.14, 0.52, "#A5F3FC"], [0, 0.44, 0, 0.36, 0.1, 0.36, "#E0F2FE"],
  ] },
  key: { label: "Key", voxels: [
    [-0.22, 0, 0, 0.3, 0.3, 0.1, "#EAB308"], [-0.22, 0.09, 0, 0.12, 0.12, 0.12, "T"],
    [0.12, 0.11, 0, 0.42, 0.08, 0.08, "#EAB308"], [0.28, 0, 0, 0.06, 0.12, 0.08, "#EAB308"], [0.2, 0, 0, 0.06, 0.1, 0.08, "#EAB308"],
  ] },
  bulb: { label: "Light bulb", voxels: [
    [0, 0, 0, 0.2, 0.16, 0.2, "#94A3B8"], [0, 0.16, 0, 0.3, 0.12, 0.3, "#FDE68A"],
    [0, 0.28, 0, 0.46, 0.3, 0.46, "#FDE047"], [0, 0.58, 0, 0.3, 0.12, 0.3, "#FEF9C3"], [0, 0.04, 0.11, 0.2, 0.05, 0.02, "T"],
  ] },
  duck: { label: "Rubber duck", voxels: [
    [0, 0, 0, 0.5, 0.28, 0.36, "#FACC15"], [0.12, 0.28, 0, 0.26, 0.24, 0.26, "#FACC15"],
    [0.3, 0.34, 0, 0.12, 0.07, 0.12, "#F97316"], [-0.26, 0.18, 0, 0.1, 0.14, 0.14, "#FACC15"], [0.14, 0.42, 0.13, 0.05, 0.05, 0.02, "#111827"],
    [0, 0, 0, 0.56, 0.03, 0.42, "T"],
  ] },
  trophy: { label: "Trophy", voxels: [
    [0, 0, 0, 0.4, 0.1, 0.3, "T"], [0, 0.1, 0, 0.1, 0.2, 0.1, "#CA8A04"],
    [0, 0.3, 0, 0.42, 0.3, 0.42, "#EAB308"], [-0.25, 0.4, 0, 0.08, 0.16, 0.08, "#EAB308"], [0.25, 0.4, 0, 0.08, 0.16, 0.08, "#EAB308"],
  ] },
  mushroom: { label: "Mushroom", voxels: [
    [0, 0, 0, 0.22, 0.3, 0.22, "#FEF3C7"], [0, 0.3, 0, 0.56, 0.18, 0.56, "#EF4444"],
    [0, 0.48, 0, 0.34, 0.1, 0.34, "#DC2626"], [0.14, 0.42, 0.2, 0.1, 0.1, 0.1, "#FFFFFF"], [-0.14, 0.42, -0.16, 0.08, 0.08, 0.1, "T"],
  ] },
  cone: { label: "Traffic cone", voxels: [
    [0, 0, 0, 0.56, 0.06, 0.56, "T"], [0, 0.06, 0, 0.4, 0.18, 0.4, "#F97316"],
    [0, 0.24, 0, 0.3, 0.1, 0.3, "#FFFFFF"], [0, 0.34, 0, 0.22, 0.2, 0.22, "#F97316"], [0, 0.54, 0, 0.12, 0.08, 0.12, "#F97316"],
  ] },
  apple: { label: "Apple", voxels: [
    [0, 0, 0, 0.4, 0.38, 0.4, "#DC2626"], [0, 0.08, 0, 0.48, 0.22, 0.48, "#EF4444"],
    [0, 0.38, 0, 0.05, 0.14, 0.05, "#78350F"], [0.08, 0.46, 0, 0.14, 0.05, 0.08, "#22C55E"], [0, 0, 0, 0.5, 0.03, 0.5, "T"],
  ] },
  bolt: { label: "Lightning bolt", voxels: [
    [0.08, 0.42, 0, 0.18, 0.3, 0.12, "#FACC15"], [0, 0.32, 0, 0.36, 0.12, 0.12, "#FACC15"],
    [-0.08, 0, 0, 0.18, 0.32, 0.12, "#FACC15"], [0, 0, 0, 0.5, 0.04, 0.3, "T"],
  ] },
  book: { label: "Book", voxels: [
    [0, 0, 0, 0.56, 0.08, 0.42, "T"], [0.02, 0.08, 0, 0.5, 0.14, 0.38, "#FEF3C7"],
    [0, 0.22, 0, 0.56, 0.08, 0.42, "T"], [-0.26, 0.04, 0, 0.06, 0.22, 0.42, "T"],
  ] },
  robot: { label: "Robot", voxels: [
    [0, 0, 0, 0.44, 0.4, 0.4, "#94A3B8"], [-0.1, 0.22, 0.205, 0.1, 0.08, 0.02, "T"], [0.1, 0.22, 0.205, 0.1, 0.08, 0.02, "T"],
    [0, 0.4, 0, 0.04, 0.16, 0.04, "#64748B"], [0, 0.56, 0, 0.1, 0.08, 0.1, "#EF4444"],
  ] },
  tree: { label: "Tree", voxels: [
    [0, 0, 0, 0.12, 0.22, 0.12, "#78350F"], [0, 0.22, 0, 0.5, 0.18, 0.5, "#15803D"],
    [0, 0.4, 0, 0.36, 0.16, 0.36, "#16A34A"], [0, 0.56, 0, 0.2, 0.14, 0.2, "#22C55E"], [0, 0.7, 0, 0.08, 0.08, 0.08, "T"],
  ] },
  ghost: { label: "Ghost", voxels: [
    [0, 0.08, 0, 0.44, 0.44, 0.36, "#F1F5F9"], [0, 0.52, 0, 0.32, 0.12, 0.3, "#F8FAFC"],
    [-0.15, 0, 0, 0.12, 0.1, 0.3, "#F1F5F9"], [0.15, 0, 0, 0.12, 0.1, 0.3, "#F1F5F9"],
    [-0.09, 0.36, 0.185, 0.07, 0.1, 0.02, "#111827"], [0.09, 0.36, 0.185, 0.07, 0.1, 0.02, "#111827"], [0, 0.2, 0.185, 0.14, 0.05, 0.02, "T"],
  ] },
  house: { label: "House", voxels: [
    [0, 0, 0, 0.5, 0.32, 0.44, "#FEF3C7"], [0, 0.32, 0, 0.58, 0.1, 0.52, "T"], [0, 0.42, 0, 0.4, 0.1, 0.36, "T"],
    [0, 0.52, 0, 0.2, 0.08, 0.2, "T"], [0.1, 0, 0.225, 0.12, 0.2, 0.02, "#78350F"],
  ] },
  crown: { label: "Crown", voxels: [
    [0, 0, 0, 0.5, 0.18, 0.4, "#EAB308"], [-0.19, 0.18, 0, 0.1, 0.18, 0.1, "#EAB308"], [0.19, 0.18, 0, 0.1, 0.18, 0.1, "#EAB308"],
    [0, 0.18, 0, 0.1, 0.24, 0.1, "#EAB308"], [0, 0.07, 0.205, 0.1, 0.08, 0.02, "T"],
  ] },
};

export const TICKET_OBJECT_KINDS = Object.keys(OBJECTS) as TicketObjectKind[];

/**
 * The ticket's object. A different hash from `ticketColor`, so two tickets that share a colour
 * almost never share an object as well. Depends only on the ID, so it never changes.
 */
export function ticketObject(taskId: string): TicketObjectKind {
  // FNV-1a with a final avalanche, so it is independent of ticketColor's simple 31-multiplier hash.
  let h = 0x811c9dc5;
  for (let i = 0; i < taskId.length; i++) h = Math.imul(h ^ taskId.charCodeAt(i), 0x01000193);
  h ^= h >>> 16;
  h = Math.imul(h, 0x45d9f3b);
  h ^= h >>> 16;
  return TICKET_OBJECT_KINDS[(h >>> 0) % TICKET_OBJECT_KINDS.length];
}

export function ticketObjectLabel(kind: TicketObjectKind): string {
  return OBJECTS[kind].label;
}

/** The voxels of an object, with "T" replaced by the ticket colour (exported for tests). */
export function objectVoxels(kind: TicketObjectKind, tint: string): Voxel[] {
  return OBJECTS[kind].voxels.map(v => [v[0], v[1], v[2], v[3], v[4], v[5], v[6] === "T" ? tint : v[6]] as Voxel);
}

/**
 * Gives each ticket on one floor an object no other ticket there has, so every worker's desk (and
 * its boxes on the belt) is told apart by shape. A ticket keeps the object it was given before when
 * that is still free; a new ticket takes its own preferred object (`ticketObject`), or the next one
 * along the list that nobody on the floor uses. Past 20 tickets objects repeat, the colour still differs.
 */
export function assignTicketObjects(
  taskIds: readonly string[],
  remembered: Readonly<Record<string, string>>,
): Record<string, TicketObjectKind> {
  const ids = [...new Set(taskIds)].sort();
  const out: Record<string, TicketObjectKind> = {};
  const used = new Set<TicketObjectKind>();
  for (const id of ids) {
    const kept = remembered[id] as TicketObjectKind | undefined;
    if (kept && kept in OBJECTS && !used.has(kept)) {
      out[id] = kept;
      used.add(kept);
    }
  }
  const n = TICKET_OBJECT_KINDS.length;
  for (const id of ids) {
    if (out[id]) continue;
    const preferred = ticketObject(id);
    const start = TICKET_OBJECT_KINDS.indexOf(preferred);
    let pick: TicketObjectKind = preferred;
    for (let k = 0; k < n; k++) {
      const cand = TICKET_OBJECT_KINDS[(start + k) % n];
      if (!used.has(cand)) { pick = cand; break; }
    }
    out[id] = pick;
    used.add(pick);
  }
  return out;
}

export const TICKET_OBJECTS_KEY = "jefecito.ticketObjects";
const MAX_REMEMBERED = 2000;
type Store = Pick<Storage, "getItem" | "setItem">;

/** Objects given out so far on this device (taskId → object), shared by the office, the belt and tooltips. */
let given: Record<string, TicketObjectKind> = {};
let loaded = false;

function load(store?: Store): void {
  if (loaded || !store) return;
  loaded = true;
  try {
    const v = JSON.parse(store.getItem(TICKET_OBJECTS_KEY) || "{}");
    if (v && typeof v === "object") given = v;
  } catch { /* unreadable: start over */ }
}

/** Assigns objects floor by floor (one array of ticket IDs per floor) and remembers them. */
export function giveTicketObjects(floors: readonly (readonly string[])[], store?: Store): void {
  load(store);
  let changed = false;
  for (const ids of floors) {
    const mine = assignTicketObjects(ids, given);
    for (const [id, kind] of Object.entries(mine)) {
      if (given[id] !== kind) {
        delete given[id];
        given[id] = kind;
        changed = true;
      }
    }
  }
  if (!changed || !store) return;
  const keys = Object.keys(given);
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_REMEMBERED))) delete given[old];
  try { store.setItem(TICKET_OBJECTS_KEY, JSON.stringify(given)); } catch { /* storage full: they just are not remembered */ }
}

/** The object a ticket shows: the one given to it, or its preferred one before anything was given. */
export function objectFor(taskId: string): TicketObjectKind {
  return given[taskId] ?? ticketObject(taskId);
}
