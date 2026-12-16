/**
 * Line diff between two plan versions, for the Plan tab's "what changed" view (pure, tested on its own).
 * Longest-common-subsequence on lines; very large plans fall back to a cheaper match so the UI never stalls.
 */

export type DiffLine =
  | { kind: "same" | "add" | "del"; text: string }
  | { kind: "skip"; count: number };

/** Above this many cells (old lines × new lines) the LCS table is not built. */
const MAX_CELLS = 4_000_000;
/** Lines longer than this (an embedded image, a long table row) are shortened for display. */
const MAX_LINE_CHARS = 240;

function shorten(line: string): string {
  if (line.length <= MAX_LINE_CHARS) return line;
  if (/!\[[^\]]*\]\(data:image\//.test(line)) return line.replace(/\(data:image\/[^)]*\)/g, "(embedded image)");
  return `${line.slice(0, MAX_LINE_CHARS - 1)}…`;
}

/** Every line of `b` against `a`: unchanged, added or removed, in reading order. */
export function diffLines(a: string, b: string): DiffLine[] {
  const x = a.split(/\r?\n/);
  const y = b.split(/\r?\n/);
  const n = x.length;
  const m = y.length;
  if (n * m > MAX_CELLS) return cheapDiff(x, y);
  // lcs[i][j] = length of the LCS of x[i..] and y[j..], in one flat array.
  const w = m + 1;
  const lcs = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * w + j] = x[i] === y[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { out.push({ kind: "same", text: shorten(x[i]) }); i++; j++; }
    else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) { out.push({ kind: "del", text: shorten(x[i]) }); i++; }
    else { out.push({ kind: "add", text: shorten(y[j]) }); j++; }
  }
  while (i < n) out.push({ kind: "del", text: shorten(x[i++]) });
  while (j < m) out.push({ kind: "add", text: shorten(y[j++]) });
  return out;
}

/** For huge plans: common head and tail kept, the middle shown as removed then added. */
function cheapDiff(x: string[], y: string[]): DiffLine[] {
  let head = 0;
  while (head < x.length && head < y.length && x[head] === y[head]) head++;
  let tail = 0;
  while (tail < x.length - head && tail < y.length - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++;
  return [
    ...x.slice(0, head).map(t => ({ kind: "same" as const, text: shorten(t) })),
    ...x.slice(head, x.length - tail).map(t => ({ kind: "del" as const, text: shorten(t) })),
    ...y.slice(head, y.length - tail).map(t => ({ kind: "add" as const, text: shorten(t) })),
    ...x.slice(x.length - tail).map(t => ({ kind: "same" as const, text: shorten(t) })),
  ];
}

/** Folds long unchanged stretches into one "skip" line, keeping `context` lines around each change. */
export function foldUnchanged(lines: readonly DiffLine[], context = 2): DiffLine[] {
  const keep = lines.map(l => l.kind !== "same");
  const near = keep.map((_, i) => {
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) if (keep[k]) return true;
    return false;
  });
  const out: DiffLine[] = [];
  let skipped = 0;
  lines.forEach((l, i) => {
    if (near[i]) {
      if (skipped) { out.push({ kind: "skip", count: skipped }); skipped = 0; }
      out.push(l);
    } else {
      skipped++;
    }
  });
  if (skipped) out.push({ kind: "skip", count: skipped });
  return out;
}

/** How many lines were added and removed. */
export function diffStats(lines: readonly DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of lines) {
    if (l.kind === "add") added++;
    else if (l.kind === "del") removed++;
  }
  return { added, removed };
}
