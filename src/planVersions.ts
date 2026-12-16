import type { PlanVersion } from "./types";

/**
 * Plan versions for the Plan tab's subtabs (pure, tested on its own): one tab per major plan
 * (Plan 1, Plan 2...), with that plan's amendments (Amend 1.1, 1.2...) nested under it.
 */

export interface PlanGroup {
  major: number;
  /** The version that started this plan (minor 0), when kept. */
  base: PlanVersion | null;
  amendments: PlanVersion[];
  /** The newest version in this plan: what its tab opens. */
  latest: PlanVersion;
}

export function versionLabel(v: Pick<PlanVersion, "major" | "minor">): string {
  return v.minor === 0 ? `Plan ${v.major}` : `Amend ${v.major}.${v.minor}`;
}

function order(a: PlanVersion, b: PlanVersion): number {
  return a.major - b.major || a.minor - b.minor || a.id - b.id;
}

/** Versions grouped per major plan, oldest plan first. */
export function groupVersions(list: readonly PlanVersion[]): PlanGroup[] {
  const sorted = [...list].sort(order);
  const groups: PlanGroup[] = [];
  for (const v of sorted) {
    let g = groups.find(x => x.major === v.major);
    if (!g) {
      g = { major: v.major, base: null, amendments: [], latest: v };
      groups.push(g);
    }
    if (v.minor === 0 && !g.base) g.base = v;
    else g.amendments.push(v);
    g.latest = v;
  }
  return groups;
}

/** The version saved just before this one (what its changes are compared with), if any. */
export function previousVersion(list: readonly PlanVersion[], id: number): PlanVersion | null {
  const sorted = [...list].sort(order);
  const i = sorted.findIndex(v => v.id === id);
  return i > 0 ? sorted[i - 1] : null;
}

/** The newest version overall: the plan as it stands. */
export function latestVersion(list: readonly PlanVersion[]): PlanVersion | null {
  const sorted = [...list].sort(order);
  return sorted.length ? sorted[sorted.length - 1] : null;
}
