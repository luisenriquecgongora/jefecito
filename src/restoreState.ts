// What the startup dialog offers to continue: shells that kept running while Jefecito was
// closed, and recent harness conversations whose shell is gone (after a computer restart).

import { HARNESS_LAUNCHERS, quoteForShell, resumeCommand } from "./terminalState.ts";
import type { HarnessSession } from "./terminalState.ts";

/** How far back an ended conversation is still offered, in hours. */
export const RESTORE_HOURS = 72;
const DISMISSED_KEY = "jefecito.restore.dismissed";
const DISMISSED_LIMIT = 200;

export interface RestoreItem {
  taskId: string;
  title: string;
  /** running: the shell is alive; ended: only the harness conversation is left. */
  kind: "running" | "ended";
  /** Harness key (claude, codex, agy) for ended items; running ones show the live one. */
  harness: string;
  sessionId: string;
  cwd: string;
  checked: boolean;
  /** The session's source (see HarnessSession); `unused` Claude sessions start fresh. */
  source?: string;
}

export interface TaskInfo {
  title: string;
  /** In a done or cancelled column. */
  closed: boolean;
}

export function dismissKey(item: { taskId: string; sessionId: string }): string {
  return `${item.taskId}:${item.sessionId}`;
}

/**
 * Running shells first (all ticked), then ended conversations worth resuming (ticked):
 * not on closed tickets, not dismissed before, and only harnesses Jefecito can resume.
 */
export function buildRestorePlan(
  running: string[],
  ended: HarnessSession[],
  tasks: Map<string, TaskInfo>,
  dismissed: Set<string>,
): RestoreItem[] {
  const items: RestoreItem[] = running.map(taskId => ({
    taskId, title: tasks.get(taskId)?.title || taskId, kind: "running", harness: "", sessionId: "", cwd: "", checked: true,
  }));
  for (const s of ended) {
    const task = tasks.get(s.taskId);
    if (!task || task.closed || running.includes(s.taskId)) continue;
    if (!HARNESS_LAUNCHERS.some(h => h.key === s.harness) || dismissed.has(dismissKey(s))) continue;
    items.push({ taskId: s.taskId, title: task.title, kind: "ended", harness: s.harness, sessionId: s.sessionId, cwd: s.cwd, checked: true, source: s.source });
  }
  return items;
}

/** What "Continue" does: stop unticked running shells, resume ticked ended ones, and stop offering unticked ended ones. */
export function restoreActions(items: RestoreItem[]): { stop: string[]; resume: RestoreItem[]; dismiss: string[] } {
  return {
    stop: items.filter(i => i.kind === "running" && !i.checked).map(i => i.taskId),
    resume: items.filter(i => i.kind === "ended" && i.checked),
    dismiss: items.filter(i => i.kind === "ended" && !i.checked).map(dismissKey),
  };
}

/**
 * The line typed into a fresh shell to reopen a conversation. Harnesses look up a
 * conversation by folder, so the shell first moves to the folder it ran in when that differs.
 */
export function resumeLine(item: RestoreItem, shell: string, shellCwd: string): string | null {
  const command = resumeCommand(item.harness, item.sessionId, item.source);
  if (!command) return null;
  const same = item.cwd.replace(/[\\/]+$/, "").toLowerCase() === shellCwd.replace(/[\\/]+$/, "").toLowerCase();
  if (!item.cwd || same) return command;
  const sh = shell.toLowerCase();
  const cd = sh.includes("powershell") || sh.includes("pwsh") ? "Set-Location -LiteralPath" : "cd";
  return `${cd} ${quoteForShell(item.cwd, shell)}; ${command}`;
}

export function loadDismissed(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): Set<string> {
  try {
    const raw = storage?.getItem(DISMISSED_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(list) ? list.filter((x: unknown) => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function saveDismissed(add: string[], storage: Pick<Storage, "getItem" | "setItem"> | undefined = globalThis.localStorage): void {
  if (!storage || add.length === 0) return;
  const next = [...loadDismissed(storage)].filter(k => !add.includes(k)).concat(add).slice(-DISMISSED_LIMIT);
  try { storage.setItem(DISMISSED_KEY, JSON.stringify(next)); } catch { /* storage full: offer again next time */ }
}

/** The last `max` non-blank lines of a terminal, for the dialog's details. */
export function tailForDetails(lines: string[] | undefined, max = 20): string[] {
  return (lines || []).map(l => l.replace(/\s+$/, "")).filter(l => l.trim()).slice(-max);
}

export interface DetailEvent {
  eventType: string;
  fromStatus?: string | null;
  toStatus?: string | null;
  note?: string | null;
  createdAt: string;
}

/** The newest event that says something: a note, a move, a usage limit or a hand-off. */
export function latestUpdate(events: DetailEvent[], label: (key?: string | null) => string = k => k || ""): { when: string; text: string } | null {
  const newest = [...events].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const e of newest) {
    const note = (e.note || "").trim();
    if (e.eventType === "status_changed") return { when: e.createdAt, text: `Moved ${label(e.fromStatus)} → ${label(e.toStatus)}${note ? `: ${note}` : ""}` };
    if (note && ["note", "limit_reached", "handoff", "gate_requested", "gate_approved", "gate_rejected", "claimed"].includes(e.eventType)) {
      return { when: e.createdAt, text: note.replace(/^\[[^\]]+\]\s*/, "") };
    }
  }
  return null;
}

/** Short facts about a ticket for the dialog: only the ones that are set. */
export function ticketFacts(t: { status: string; priority: string; repoPath?: string; branch?: string; updatedAt?: string },
  statusLabel: string, projectName: string, updated: string): [string, string][] {
  const facts: [string, string][] = [
    ["Column", statusLabel || t.status],
    ["Priority", t.priority],
    ["Project", projectName],
    ["Repo", (t.repoPath || "").split(/[\\/]/).filter(Boolean).pop() || ""],
    ["Branch", t.branch || ""],
    ["Updated", updated],
  ];
  return facts.filter(([, v]) => v);
}
