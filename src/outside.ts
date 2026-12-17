/**
 * Outside the office building (pure layout and data shaping, tested on their own; officeScene.ts
 * draws it). To the right of the floor, past the factory wing, a street runs front to back. Across
 * it, from back to front:
 * - the University: one classroom per agent skill; a worker using a skill shows up in its room,
 * - the Research lab: the board's curiosity switch (off by default) and the proposals agents filed,
 * - the Police station: officers at the desk for approval gates waiting on you, and a board of open
 *   security alerts (Dependabot, secret scanning),
 * - the Post office: a parcel per open pull request, coloured by its CI checks; merged ones are
 *   delivered (stacked on the van),
 * - the Park, with trees, where the office pets go for walks.
 */

/** Gap between the floor's right edge and the pavement. */
const SETBACK = 0.8;
const PAVEMENT = 0.7;
const ROAD = 2.2;
const LOT_GAP = 0.6;

export type LotKind = "university" | "lab" | "police" | "post" | "park";

export interface Lot {
  kind: LotKind;
  /** World rectangle: x0..x1, z0..z1. */
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export interface OutsideLayout {
  /** Road strip x0..x1, with a pavement on each side; spans z0..z1 like the lots. */
  road: { x0: number; x1: number };
  pavementW: number;
  z0: number;
  z1: number;
  lots: Lot[];
  /** Right-most world x drawn, for the camera fit (leaves room for the signs right of the lots). */
  maxX: number;
}

/**
 * Lots across the street from a floor whose right-most edge is `rightX` and that spans `depth`
 * along z (centered on 0). Lot sizes are shares of the depth: university 26%, research lab 16%,
 * police 20%, post office 20%, park the rest.
 */
export function outsideLayout(rightX: number, depth: number, lotWidth = 5.4): OutsideLayout {
  const d = Math.max(10, depth);
  const z0 = -d / 2;
  const z1 = d / 2;
  const roadX0 = rightX + SETBACK + PAVEMENT;
  const roadX1 = roadX0 + ROAD;
  const lx0 = roadX1 + PAVEMENT + 0.4;
  const lx1 = lx0 + lotWidth;
  const usable = d - LOT_GAP * 4;
  const shares: Array<[LotKind, number]> = [["university", 0.26], ["lab", 0.16], ["police", 0.2], ["post", 0.2], ["park", 0.18]];
  const lots: Lot[] = [];
  let z = z0;
  for (const [kind, share] of shares) {
    const len = usable * share;
    lots.push({ kind, x0: lx0, x1: lx1, z0: z, z1: z + len });
    z += len + LOT_GAP;
  }
  return { road: { x0: roadX0, x1: roadX1 }, pavementW: PAVEMENT, z0, z1, lots, maxX: lx1 + 6.5 };
}

/** A spot in the park for a pet's walk, inside the lot and away from its edges. */
export function parkSpot(layout: OutsideLayout, u: number, v: number): { x: number; z: number } {
  const park = layout.lots.find(l => l.kind === "park")!;
  const m = 0.6;
  return { x: park.x0 + m + (park.x1 - park.x0 - 2 * m) * u, z: park.z0 + m + (park.z1 - park.z0 - 2 * m) * v };
}

// ------------------------------------------------------------------ post office

export interface PrLike {
  number: number;
  repo: string;
  state: string;
  draft: boolean;
  checks?: string | null;
  updatedAt: string;
}

export type ParcelTone = "passing" | "failing" | "running" | "none";

export interface Parcel {
  taskId: string;
  label: string;
  tone: ParcelTone;
  draft: boolean;
}

export function parcelTone(checks: string | null | undefined): ParcelTone {
  if (checks === "SUCCESS") return "passing";
  if (checks === "FAILURE" || checks === "ERROR") return "failing";
  if (checks === "PENDING" || checks === "EXPECTED") return "running";
  return "none";
}

/** Open PRs become parcels on the counter (failing first); PRs merged in the last day were delivered. */
export function postOffice(prs: Record<string, PrLike>, nowMs: number, max = 12): { parcels: Parcel[]; delivered: number; open: number } {
  const entries = Object.entries(prs);
  const open = entries.filter(([, p]) => p.state === "OPEN");
  const rank: Record<ParcelTone, number> = { failing: 0, running: 1, none: 2, passing: 3 };
  const parcels = open
    .map(([taskId, p]) => ({ taskId, label: `${p.repo}#${p.number}`, tone: parcelTone(p.checks), draft: p.draft }))
    .sort((a, b) => rank[a.tone] - rank[b.tone] || a.label.localeCompare(b.label))
    .slice(0, max);
  const delivered = entries.filter(([, p]) => p.state === "MERGED" && nowMs - Date.parse(p.updatedAt) < 24 * 3600 * 1000).length;
  return { parcels, delivered, open: open.length };
}

// ------------------------------------------------------------------ police station

export interface RepoAlertsLike {
  repo: string;
  dependabot: number | null;
  secrets: number | null;
}

/** Officers at the desk (one per waiting gate, at most 4) and the alert board's numbers. */
export function policeStation(pendingGates: number, alerts: RepoAlertsLike[] | null): { officers: number; gates: number; dependabot: number | null; secrets: number | null } {
  const sum = (key: "dependabot" | "secrets") => {
    if (!alerts) return null;
    const known = alerts.map(a => a[key]).filter((n): n is number => typeof n === "number");
    return known.length ? known.reduce((a, b) => a + b, 0) : null;
  };
  return { officers: Math.min(4, Math.max(0, pendingGates)), gates: Math.max(0, pendingGates), dependabot: sum("dependabot"), secrets: sum("secrets") };
}

// ------------------------------------------------------------------ university

export interface SkillLike {
  name: string;
  source: string;
}

/**
 * Which skill a ticket's agent is using right now, from its terminal's last lines: a line that
 * mentions "skill" and names one of the board's skills (e.g. "● Skill(ux-screenshots)").
 */
export function skillInUse(lines: readonly string[], skills: readonly SkillLike[]): string | null {
  const names = [...skills].map(s => s.name).sort((a, b) => b.length - a.length);
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 12); i--) {
    const line = lines[i];
    if (!/skill/i.test(line)) continue;
    const hit = names.find(n => new RegExp(`(^|[^\\w:-])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\w-])`, "i").test(line));
    if (hit) return hit;
  }
  return null;
}

/** Classrooms to draw: skills in use first, then the board's own, then the user's; at most `max`. */
export function classrooms(skills: readonly SkillLike[], inUse: ReadonlySet<string>, max = 6): SkillLike[] {
  return [...skills]
    .sort((a, b) => Number(inUse.has(b.name)) - Number(inUse.has(a.name)) || Number(b.source === "project") - Number(a.source === "project") || a.name.localeCompare(b.name))
    .slice(0, max);
}

// ------------------------------------------------------------------ research lab

/** Mirrors the backend's `curiosity_today`. */
export interface CuriosityToday {
  enabled: boolean;
  used: number;
  budget: number;
}

export interface ResearchLab {
  on: boolean;
  used: number;
  budget: number;
  /** Proposals filed and not yet accepted or deleted. */
  waiting: number;
  label: string;
}

/** What the lab shows: the switch, today's proposals out of the budget, and proposals waiting for a person. */
export function researchLab(today: CuriosityToday | null, waiting: number): ResearchLab {
  const on = Boolean(today?.enabled);
  const used = today?.used ?? 0;
  const budget = today?.budget ?? 0;
  const review = waiting > 0 ? ` · ${waiting} to review` : "";
  const label = on ? `🔬 Research lab · on · ${used}/${budget} today${review}` : `🔬 Research lab · off${review}`;
  return { on, used, budget, waiting, label };
}
