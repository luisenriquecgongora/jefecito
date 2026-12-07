import type { MatrixCell, MatrixRow, PromotionMatrix, Task } from "./types";

/**
 * full    = in this stage in every repo that touches the ticket and has the stage
 * partial = in some of those repos only ("half-promoted")
 * none    = in none yet
 * na      = no repo touching the ticket has this stage branch
 */
export type CellState = "full" | "partial" | "none" | "na";

export function cellState(cell: MatrixCell): CellState {
  const want = cell.expectedIn.length;
  if (want === 0) return "na";
  const have = cell.expectedIn.filter(r => cell.presentIn.includes(r)).length;
  return have >= want ? "full" : have > 0 ? "partial" : "none";
}

/** Last stage (in column order) the ticket fully reached, or "" if none. */
export function furthestStage(row: MatrixRow): string {
  let out = "";
  for (const c of row.cells) if (cellState(c) === "full") out = c.stage;
  return out;
}

/** True when every applicable stage is full: nothing left to promote. */
export function fullyPromoted(row: MatrixRow): boolean {
  const states = row.cells.map(cellState).filter(s => s !== "na");
  return states.length > 0 && states.every(s => s === "full");
}

export function hasPartial(row: MatrixRow): boolean {
  return row.cells.some(c => cellState(c) === "partial");
}

/**
 * An epic's stage state from its children: full only when every child is full
 * there (the epic is "in master" when all of its work is), partial when some
 * child reached it, none otherwise. Children with no git trace count as none.
 */
export function rollupState(states: CellState[]): CellState {
  const applicable = states.filter(s => s !== "na");
  if (applicable.length === 0) return "na";
  if (applicable.every(s => s === "full")) return "full";
  return applicable.some(s => s === "full" || s === "partial") ? "partial" : "none";
}

export interface EpicGroup {
  kind: "epic";
  epicId: string;
  /** Rollup per stage, in column order. */
  states: CellState[];
  /** Matrix rows of the epic itself (if it has commits) and its children. */
  members: MatrixRow[];
  /** Children (not cancelled) with no git trace yet. */
  untraced: string[];
}
export type MatrixItem = EpicGroup | { kind: "row"; row: MatrixRow };

/**
 * Group matrix rows under their parent epic, keeping the matrix order (newest
 * first) by the first member seen. `children(epicId)` returns the epic's
 * non-cancelled child IDs; `parentOf(id)` returns a ticket's parent ID.
 */
export function groupByEpic(
  rows: MatrixRow[],
  stages: string[],
  parentOf: (id: string) => string | null | undefined,
  children: (epicId: string) => string[],
): MatrixItem[] {
  const byId = new Map(rows.map(r => [r.taskId, r]));
  const epicOf = (id: string): string | null => {
    const p = parentOf(id);
    if (p) return p;
    return children(id).length > 0 ? id : null;
  };
  const out: MatrixItem[] = [];
  const emitted = new Set<string>();
  for (const r of rows) {
    const epic = epicOf(r.taskId);
    if (!epic) { out.push({ kind: "row", row: r }); continue; }
    if (emitted.has(epic)) continue;
    emitted.add(epic);
    const kidIds = children(epic);
    const members = [epic, ...kidIds].map(id => byId.get(id)).filter((x): x is MatrixRow => !!x);
    const untraced = kidIds.filter(id => !byId.has(id));
    const states = stages.map((stage, i) => {
      const kidStates = kidIds.map(id => {
        const row = byId.get(id);
        return row ? cellState(row.cells[i] ?? { stage, presentIn: [], expectedIn: [] }) : "none";
      });
      const own = byId.get(epic);
      if (own && kidIds.length === 0) kidStates.push(cellState(own.cells[i]));
      return rollupState(kidStates);
    });
    out.push({ kind: "epic", epicId: epic, states, members, untraced });
  }
  return out;
}


/**
 * "In flight": what is being done right now, from started to shipped.
 * Stations are Working, Review, then the project's stage columns (dev,
 * master..., prod last when deployments exist). One row per ticket; each part
 * of the ticket (one per repo) sits at the furthest station it reached, and
 * parts at the same station share one copy of the ticket. Shipped tickets
 * (every part at its last stage) and tickets nobody started are left out.
 */

export type StatusInfo = { isDone?: boolean; isCancelled?: boolean } | undefined;

export interface FlightStation {
  key: string;
  label: string;
  /** "status" stations come from the board, "stage" stations from git and deployments. */
  kind: "status" | "stage";
}

export interface FlightPart {
  repo: string;
  /** Station index the part reached. */
  station: number;
  /** No stage branch has it yet: only a ticket branch. */
  branchOnly: boolean;
  /** Per stage column: "yes", "no" or "na" (the repo has no such stage). */
  stages: ("yes" | "no" | "na")[];
}

export interface FlightCopy {
  station: number;
  parts: FlightPart[];
}

export interface FlightRow {
  taskId: string;
  task?: Task;
  /** One copy per station, left to right. A ticket with no git trace has one copy and no parts. */
  copies: FlightCopy[];
  parts: FlightPart[];
  lastSeen: string;
}

export interface InFlight {
  stations: FlightStation[];
  rows: FlightRow[];
}

const NOT_STARTED = new Set(["backlog", "ready", "inbox", "todo", "icebox"]);

/** Workflows name their review step differently: match by key. */
export function isReviewStatus(key: string): boolean {
  return /review|verif|qa/i.test(key);
}

function startedStatus(t: Task, info: StatusInfo): boolean {
  if (info?.isDone || info?.isCancelled) return false;
  if (!info && ["done", "cancelled"].includes(t.status)) return false;
  return !NOT_STARTED.has(t.status);
}

/** Each repo's part of a ticket: the furthest stage that has it, else its ticket branch. */
export function ticketParts(row: MatrixRow, statusStation: number): FlightPart[] {
  const repos: string[] = [];
  const add = (r: string) => { if (!repos.includes(r)) repos.push(r); };
  row.cells.forEach(c => { c.expectedIn.forEach(add); c.presentIn.filter(r => c.expectedIn.includes(r)).forEach(add); });
  row.branchIn.forEach(add);
  return repos.sort().map(repo => {
    const stages = row.cells.map(c => (!c.expectedIn.includes(repo) ? "na" : c.presentIn.includes(repo) ? "yes" : "no") as "yes" | "no" | "na");
    const furthest = stages.lastIndexOf("yes");
    return { repo, station: furthest >= 0 ? 2 + furthest : statusStation, branchOnly: furthest < 0, stages };
  });
}

export function buildInFlight(matrix: PromotionMatrix | null, tasks: Task[], statusOf: (status: string) => StatusInfo): InFlight {
  const stages = matrix?.stages || [];
  const stations: FlightStation[] = [
    { key: "working", label: "Working", kind: "status" },
    { key: "review", label: "Review", kind: "status" },
    ...stages.map(s => ({ key: s, label: s, kind: "stage" as const })),
  ];
  const byId = new Map(tasks.map(t => [t.id.toUpperCase(), t]));
  const seen = new Set<string>();
  const rows: FlightRow[] = [];

  for (const row of matrix?.rows || []) {
    const id = row.taskId.toUpperCase();
    seen.add(id);
    const task = byId.get(id);
    const info = task ? statusOf(task.status) : undefined;
    if (info?.isCancelled) continue;
    if (fullyPromoted(row)) continue; // shipped
    const statusStation = task && isReviewStatus(task.status) ? 1 : 0;
    const parts = ticketParts(row, statusStation);
    const onStage = parts.some(p => !p.branchOnly);
    if (!onStage) {
      // Only ticket branches: show it if someone works on it.
      if (task && info?.isDone) continue;
      if (!(task && startedStatus(task, info)) && row.branchIn.length === 0) continue;
    }
    const stationsUsed = [...new Set(parts.map(p => p.station))].sort((a, b) => a - b);
    const copies = stationsUsed.map(s => ({ station: s, parts: parts.filter(p => p.station === s) }));
    rows.push({ taskId: row.taskId, task, copies: copies.length ? copies : [{ station: statusStation, parts: [] }], parts, lastSeen: row.lastSeen });
  }

  // Started tickets with no git trace at all.
  for (const t of tasks) {
    if (seen.has(t.id.toUpperCase()) || t.kind === "epic") continue;
    if (!startedStatus(t, statusOf(t.status))) continue;
    rows.push({ taskId: t.id, task: t, copies: [{ station: isReviewStatus(t.status) ? 1 : 0, parts: [] }], parts: [], lastSeen: t.updatedAt || "" });
  }

  const furthest = (r: FlightRow) => r.copies[r.copies.length - 1].station;
  rows.sort((a, b) => furthest(b) - furthest(a) || (b.lastSeen || "").localeCompare(a.lastSeen || ""));
  return { stations, rows };
}

/** Where each copy of a ticket sits, as a short signature to spot movement between refreshes. */
export function flightSignature(row: FlightRow): string {
  return row.copies.map(c => `${c.station}:${c.parts.map(p => p.repo).join("+")}`).join("|");
}
