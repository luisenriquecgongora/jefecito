import type { MatrixCell, MatrixRow } from "./types";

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
