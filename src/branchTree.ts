/** Pure model for the belt's branch tree (BranchTreePanel): classify each branch and order the rows. Tested in tests/branchTree.test.ts. */
import type { BranchInfo, RepoBranches } from "./types.ts";

/**
 * - stage: a promotion branch (e.g. dev) that is not the trunk
 * - merged: the trunk already has everything on it
 * - active: has work the trunk lacks, touched recently
 * - dead: has work the trunk lacks, untouched for `deadAfterDays` (abandoned or forgotten)
 */
export type BranchKind = "stage" | "merged" | "active" | "dead";

export const DEAD_AFTER_DAYS = 30;
const DAY = 86_400_000;

export function branchKind(b: Pick<BranchInfo, "isStage" | "ahead" | "mergedInto" | "lastCommitAt">, trunk: string, now: number, deadAfterDays = DEAD_AFTER_DAYS): BranchKind {
  if (b.isStage) return "stage";
  if (b.ahead === 0 || b.mergedInto.includes(trunk)) return "merged";
  const last = Date.parse(b.lastCommitAt);
  if (Number.isFinite(last) && now - last > deadAfterDays * DAY) return "dead";
  return "active";
}

/** "today", "3d", "5w", "4mo", "2y" since an ISO date; "" when unknown. */
export function ageLabel(iso: string, now: number): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const d = Math.max(0, Math.floor((now - t) / DAY));
  if (d < 1) return "today";
  if (d < 14) return `${d}d`;
  if (d < 60) return `${Math.floor(d / 7)}w`;
  if (d < 730) return `${Math.floor(d / 30)}mo`;
  return `${Math.floor(d / 365)}y`;
}

export interface BranchRow extends BranchInfo { kind: BranchKind; age: string }

export interface BranchTreeModel {
  rows: BranchRow[];
  counts: Record<BranchKind, number>;
}

const KIND_ORDER: Record<BranchKind, number> = { stage: 0, active: 1, dead: 2, merged: 3 };

/**
 * Rows for the tree: stages first, then active, dead and merged branches; inside a group,
 * the one that forked from the trunk most recently comes first (the tree reads top-down from now).
 * `show` filters kinds; counts always cover every branch.
 */
export function buildBranchTree(data: Pick<RepoBranches, "trunk" | "branches">, now: number, show?: ReadonlySet<BranchKind>, deadAfterDays = DEAD_AFTER_DAYS): BranchTreeModel {
  const counts: Record<BranchKind, number> = { stage: 0, active: 0, dead: 0, merged: 0 };
  const all = data.branches.map(b => {
    const kind = branchKind(b, data.trunk, now, deadAfterDays);
    counts[kind]++;
    return { ...b, kind, age: ageLabel(b.lastCommitAt, now) };
  });
  const forkTime = (r: BranchRow) => Date.parse(r.forkAt) || 0;
  const rows = all
    .filter(r => !show || show.has(r.kind))
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || forkTime(b) - forkTime(a) || a.name.localeCompare(b.name));
  return { rows, counts };
}
