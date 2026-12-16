import type { AppMode } from "./appMode";
import type { DetailTab } from "./types";

/**
 * "new plan" / "new shots" / "new update" chips on board cards.
 * The backend gives each ticket the id of its latest plan, screenshot and note event made outside the app
 * (an agent or the CLI). This device remembers, per ticket and tab, the latest id the user has seen there.
 * A chip shows while the ticket's id is newer than both that and the baseline taken on first run,
 * so an existing board does not light up with chips the first time this ships.
 */
export type ChipKind = "plan" | "screens" | "updates";

export const CHIP_KEY = "jefecito.seenActivity";
const MAX_TICKETS = 500;

export interface ActivityIds {
  id: string;
  planEventId?: number;
  screenEventId?: number;
  updateEventId?: number;
}

type Seen = Partial<Record<ChipKind, number>>;
interface SeenState { baseline: number; seen: Record<string, Seen> }
type Store = Pick<Storage, "getItem" | "setItem">;

export const CHIPS: { kind: ChipKind; tab: DetailTab; label: string; title: string }[] = [
  { kind: "plan", tab: "plan", label: "new plan", title: "The plan is new or changed since you last opened the Plan tab" },
  { kind: "screens", tab: "screens", label: "new shots", title: "New screenshots since you last opened the Screens tab" },
  { kind: "updates", tab: "updates", label: "new update", title: "New notes since you last opened the Updates tab" },
];

/**
 * The chip a detail tab clears, if any. Updates are notes agents post while they work, and the
 * Terminal is where the user watches that work, so opening the Terminal clears "new update" too.
 */
export function chipForTab(tab: DetailTab): ChipKind | null {
  if (tab === "terminal") return "updates";
  return CHIPS.find(c => c.tab === tab)?.kind ?? null;
}

export function eventIdFor(t: ActivityIds, kind: ChipKind): number {
  const v = kind === "plan" ? t.planEventId : kind === "screens" ? t.screenEventId : t.updateEventId;
  return typeof v === "number" && v > 0 ? v : 0;
}

function maxId(t: ActivityIds): number {
  return Math.max(eventIdFor(t, "plan"), eventIdFor(t, "screens"), eventIdFor(t, "updates"));
}

export function readSeen(store: Store): SeenState | null {
  try {
    const v = JSON.parse(store.getItem(CHIP_KEY) || "null");
    if (!v || typeof v !== "object" || typeof v.baseline !== "number") return null;
    return { baseline: v.baseline, seen: v.seen && typeof v.seen === "object" ? v.seen : {} };
  } catch {
    return null;
  }
}

function write(store: Store, state: SeenState): void {
  const ids = Object.keys(state.seen);
  for (const old of ids.slice(0, Math.max(0, ids.length - MAX_TICKETS))) delete state.seen[old];
  try { store.setItem(CHIP_KEY, JSON.stringify(state)); } catch { /* storage full or blocked: chips just stay */ }
}

/** First run on this device: everything already on the board counts as seen. Returns the state to use. */
export function ensureBaseline(store: Store, tasks: readonly ActivityIds[]): SeenState {
  const cur = readSeen(store);
  if (cur) return cur;
  const state = { baseline: tasks.reduce((m, t) => Math.max(m, maxId(t)), 0), seen: {} };
  write(store, state);
  return state;
}

/** Records that the user has looked at a ticket's tab. Returns true when something changed. */
export function markSeen(store: Store, task: ActivityIds, kind: ChipKind): boolean {
  const id = eventIdFor(task, kind);
  const state = readSeen(store) ?? { baseline: 0, seen: {} };
  const prev = state.seen[task.id] || {};
  if (id <= Math.max(state.baseline, prev[kind] ?? 0)) return false;
  delete state.seen[task.id];
  state.seen[task.id] = { ...prev, [kind]: id };
  write(store, state);
  return true;
}

/** Chips a card shows. Light mode keeps plan and update chips; screenshot chips are a developer signal. */
export function cardChips(
  state: SeenState | null,
  task: ActivityIds,
  opts: { mode: AppMode; plan: boolean; screens: boolean },
): typeof CHIPS {
  if (!state) return [];
  const seen = state.seen[task.id] || {};
  return CHIPS.filter(c => {
    if (c.kind === "plan" && !opts.plan) return false;
    if (c.kind === "screens" && (!opts.screens || opts.mode === "light")) return false;
    return eventIdFor(task, c.kind) > Math.max(state.baseline, seen[c.kind] ?? 0);
  });
}
