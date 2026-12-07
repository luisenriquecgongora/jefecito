import type { TicketTrace } from "./types";

export interface UnevenStage {
  stage: string;
  presentIn: string[];
  missingIn: string[];
}

/**
 * Stages a ticket reached in some repos but not in others ("half-promoted"),
 * e.g. the API change is on master but the frontend change is still only on dev.
 * Repos without that stage branch are ignored.
 */
export function unevenStages(trace: TicketTrace): UnevenStage[] {
  const order: string[] = [];
  for (const r of trace.repos) for (const s of r.stages) if (!order.includes(s.stage)) order.push(s.stage);
  const out: UnevenStage[] = [];
  for (const stage of order) {
    const presentIn: string[] = [];
    const missingIn: string[] = [];
    for (const r of trace.repos) {
      const s = r.stages.find(x => x.stage === stage);
      if (!s || !s.gitRef) continue;
      (s.present ? presentIn : missingIn).push(r.repo);
    }
    if (presentIn.length > 0 && missingIn.length > 0) out.push({ stage, presentIn, missingIn });
  }
  return out;
}
