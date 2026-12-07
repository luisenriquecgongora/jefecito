/**
 * Lane layout for a commit graph (the `git log --graph` / VS Code Git Graph
 * method). Commits come newest first in topological order. Each commit gets a
 * column; a lane holds the hash it is waiting for (the next commit down that
 * line). Lanes free up when their branch ends and are reused.
 */

export interface LayoutCommit { hash: string; parents: string[] }

/** A line from this row's y to the next row's y, between two columns. */
export interface Edge { from: number; to: number; lane: number }

export interface LaneRow {
  /** Column of the commit's node. */
  col: number;
  /** Lines from this row down to the next one. */
  edges: Edge[];
}

export interface GraphLayout { rows: LaneRow[]; width: number }

export function layoutGraph(commits: LayoutCommit[]): GraphLayout {
  const lanes: (string | null)[] = [];
  const cols: number[] = [];
  const after: (string | null)[][] = [];
  const fromNode: boolean[][] = [];
  const extra: Edge[][] = [];
  let width = 1;

  const freeSlot = (avoid: number) => {
    for (let k = 0; k < lanes.length; k++) if (lanes[k] === null && k !== avoid) return k;
    return lanes.length;
  };

  commits.forEach(c => {
    let col = lanes.indexOf(c.hash);
    if (col < 0) { col = freeSlot(-1); lanes[col] = c.hash; }
    // Other lanes waiting for this commit end here (they converged on it).
    for (let j = 0; j < lanes.length; j++) if (j !== col && lanes[j] === c.hash) lanes[j] = null;

    const fresh: boolean[] = [];
    const rowExtra: Edge[] = [];
    const [first, ...rest] = c.parents;
    lanes[col] = first ?? null;
    if (first) fresh[col] = true;
    for (const p of rest) {
      const k = lanes.indexOf(p);
      if (k >= 0) { rowExtra.push({ from: col, to: k, lane: k }); continue; }
      const slot = freeSlot(col);
      lanes[slot] = p;
      fresh[slot] = true;
    }
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();

    cols.push(col);
    after.push(lanes.slice());
    fromNode.push(fresh);
    extra.push(rowExtra);
    width = Math.max(width, lanes.length, col + 1);
  });

  const rows: LaneRow[] = commits.map((_, i) => {
    const edges: Edge[] = [...extra[i]];
    const next = commits[i + 1];
    after[i].forEach((h, j) => {
      if (h === null) return;
      const from = fromNode[i][j] ? cols[i] : j;
      const to = next && h === next.hash ? cols[i + 1] : j;
      edges.push({ from, to, lane: j });
    });
    return { col: cols[i], edges };
  });
  return { rows, width };
}

/** Ticket IDs to highlight: the selected one plus its descendants (for an epic). */
export function highlightSet(selected: string, parentOf: (id: string) => string | null | undefined, ids: string[]): Set<string> {
  const out = new Set<string>();
  if (!selected) return out;
  out.add(selected);
  for (const id of ids) {
    let cur: string | null | undefined = id;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      if (cur === selected) { out.add(id); break; }
      seen.add(cur);
      cur = parentOf(cur);
    }
  }
  return out;
}
