import type { TerminalTail } from "./terminalState";

/** One ticket's latest agent conversation, as `ai_usage` reports it. Unknown numbers are null. */
export interface SessionUsage {
  taskId: string;
  harness: string;
  sessionId: string;
  updatedAt: string;
  model: string | null;
  contextTokens: number | null;
  contextWindow: number | null;
  limits: { usedPercent: number; windowMinutes: number | null; resetsAt: number | null }[];
}

/** One row of the AI usage panel: everything known about one harness. */
export interface HarnessUsageRow {
  key: string;
  label: string;
  /** Ticket terminals where this harness runs now. */
  running: number;
  /** Those tickets (any board), the ones that need attention first. */
  live: { taskId: string; state: TerminalTail["state"] }[];
  /** Of those, stopped at a usage or rate limit (from the terminal text). */
  atLimit: number;
  /** The fullest context among its recent sessions. */
  context: { taskId: string; tokens: number; percent: number | null } | null;
  /** The most-used reported limit (Codex only today). */
  limit: { usedPercent: number; windowMinutes: number | null; resetsAt: number | null } | null;
}

const ROWS: { key: string; label: string; tailNames: string[] }[] = [
  { key: "claude", label: "Claude", tailNames: ["Claude"] },
  { key: "codex", label: "Codex", tailNames: ["Codex"] },
  { key: "agy", label: "Antigravity", tailNames: ["Antigravity", "Gemini"] },
  { key: "opencode", label: "OpenCode", tailNames: ["OpenCode"] },
  { key: "grok", label: "Grok", tailNames: ["Grok"] },
];

/**
 * Which harness a ticket belongs to now: the one running in its terminal, else its newest session.
 * After a hand-off (say Claude -> Codex) the old harness's conversation is still on disk, and
 * without this the ticket would be counted under both.
 */
export function currentHarnessByTask(rows: SessionUsage[], tails: Record<string, TerminalTail>): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of [...rows].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))) out.set(r.taskId, r.harness);
  for (const [taskId, t] of Object.entries(tails)) {
    const row = t.harness ? ROWS.find(h => h.tailNames.includes(t.harness!)) : undefined;
    if (row) out.set(taskId, row.key);
  }
  return out;
}

/** Rows for harnesses with something to show: running now, or a session in the usage list. */
/** Order of the running-ticket list: what needs the person first. */
const LIVE_ORDER: TerminalTail["state"][] = ["limit", "waiting", "plan", "working", "idle"];

/** "board": only the open board's tickets; "all": every board. */
export type UsageScope = "board" | "all";
export const USAGE_SCOPE_KEY = "jefecito.aiUsageScope";
export function parseUsageScope(raw: string | null): UsageScope {
  return raw === "all" ? "all" : "board";
}

/**
 * One row per harness. With `onlyTasks`, running tickets and context come from those tickets only
 * (the open board); the reported usage limit is the account's, so it is always taken from everything.
 */
export function summarizeUsage(allRows: SessionUsage[], allTails: Record<string, TerminalTail>, onlyTasks?: Set<string>): HarnessUsageRow[] {
  const out: HarnessUsageRow[] = [];
  const owner = currentHarnessByTask(allRows, allTails);
  const rows = onlyTasks ? allRows.filter(r => onlyTasks.has(r.taskId)) : allRows;
  const tails = onlyTasks ? Object.fromEntries(Object.entries(allTails).filter(([id]) => onlyTasks.has(id))) : allTails;
  for (const h of ROWS) {
    const liveEntries = Object.entries(tails).filter(([, t]) => t.harness && h.tailNames.includes(t.harness));
    const live = liveEntries.map(([, t]) => t);
    // A ticket handed to another harness no longer counts here (its old conversation is history).
    const mine = rows.filter(r => r.harness === h.key && owner.get(r.taskId) === h.key);
    if (!live.length && !mine.length) continue;
    let context: HarnessUsageRow["context"] = null;
    for (const r of mine) {
      if (r.contextTokens == null) continue;
      const percent = r.contextWindow ? Math.min(100, Math.round((r.contextTokens / r.contextWindow) * 100)) : null;
      const better = !context || (percent ?? -1) > (context.percent ?? -1) || (percent === context.percent && r.contextTokens > context.tokens);
      if (better) context = { taskId: r.taskId, tokens: r.contextTokens, percent };
    }
    const newest = allRows.filter(r => r.harness === h.key && r.limits.length).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    const limit = newest ? newest.limits.reduce((a, b) => (b.usedPercent > a.usedPercent ? b : a)) : null;
    out.push({ key: h.key, label: h.label, running: live.length, live: liveEntries.map(([taskId, t]) => ({ taskId, state: t.state })).sort((a, b) => LIVE_ORDER.indexOf(a.state) - LIVE_ORDER.indexOf(b.state) || a.taskId.localeCompare(b.taskId)), atLimit: live.filter(t => t.state === "limit").length, context, limit });
  }
  return out;
}

/** 208000 -> "208k", 1500000 -> "1.5M". */
export function shortTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1).replace(/\.0$/, "")}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(n);
}

/** 300 -> "5-h", 10080 -> "weekly", 43200 -> "30-day". */
export function windowLabel(minutes: number | null): string {
  if (!minutes) return "limit";
  if (minutes === 10080) return "weekly";
  if (minutes % 1440 === 0) return `${minutes / 1440}-day`;
  if (minutes % 60 === 0) return `${minutes / 60}-h`;
  return `${minutes}-min`;
}
