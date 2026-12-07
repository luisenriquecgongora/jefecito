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
