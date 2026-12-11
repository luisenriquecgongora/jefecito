/** Branch / PR / CI chip, days in column and stuck tickets on board cards (pure helpers, tested on their own). */
import type { DetailTab, ProjectStatus } from "./types";

export interface PullRequest {
  repo: string;
  number: number;
  title: string;
  state: "OPEN" | "MERGED" | "CLOSED" | string;
  draft: boolean;
  url: string;
  branch: string;
  checks: string | null;
  updatedAt: string;
}

export type ChipTone = "fail" | "pending" | "ok" | "merged" | "closed" | "draft" | "open" | "branch";

/** What the card's branch chip says and how it is coloured. Null when there is neither PR nor branch. */
export function prChip(pr: PullRequest | undefined, branch: string): { text: string; tone: ChipTone; title: string } | null {
  const b = (pr?.branch || branch || "").trim();
  if (!pr) return b ? { text: `⎇ ${shortBranch(b)}`, tone: "branch", title: `Branch ${b} · no pull request found` } : null;
  const n = `#${pr.number}`;
  if (pr.state === "MERGED") return { text: `${n} merged`, tone: "merged", title: `${pr.repo} ${n} merged: ${pr.title}` };
  if (pr.state === "CLOSED") return { text: `${n} closed`, tone: "closed", title: `${pr.repo} ${n} closed without merging: ${pr.title}` };
  const base = `${pr.repo} ${n}${pr.draft ? " (draft)" : ""} on ${b}: ${pr.title}`;
  switch (pr.checks) {
    case "FAILURE":
    case "ERROR": return { text: `${n} ✗ CI`, tone: "fail", title: `${base} · checks failing` };
    case "PENDING":
    case "EXPECTED": return { text: `${n} ● CI`, tone: "pending", title: `${base} · checks running` };
    case "SUCCESS": return { text: `${n} ✓`, tone: pr.draft ? "draft" : "ok", title: `${base} · checks passed` };
    default: return { text: n, tone: pr.draft ? "draft" : "open", title: `${base} · no checks` };
  }
}

/** "feat/card-screen-thumbs" -> "card-screen-thumbs", trimmed to fit a card. */
export function shortBranch(branch: string, max = 22): string {
  const b = branch.replace(/^(feat|fix|chore|docs|refactor|test|ci|perf|build)\//, "");
  return b.length > max ? `${b.slice(0, max - 1)}…` : b;
}

const DAY = 86_400_000;

/** Whole days since an ISO time (0 for unknown or future). */
export function daysSince(iso: string | null | undefined, now: number): number {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / DAY)) : 0;
}

/** "5d", "3w", "2mo": compact age for the card. */
export function ageLabel(days: number): string {
  if (days < 14) return `${days}d`;
  if (days < 60) return `${Math.floor(days / 7)}w`;
  return `${Math.floor(days / 30)}mo`;
}

/** Days without any event after which an active ticket counts as stuck. */
export const STUCK_DAYS = 3;

/**
 * Stuck: in an active column (not the first one, not done or cancelled), no terminal running for it,
 * and nothing has happened on it for STUCK_DAYS days.
 */
export function isStuck(
  t: { status: string; lastActivityAt?: string | null; updatedAt: string; archivedAt?: string | null },
  statuses: ProjectStatus[],
  now: number,
  liveTerminal: boolean,
  stuckDays = STUCK_DAYS,
): boolean {
  if (t.archivedAt || liveTerminal || !statuses.length) return false;
  const s = statuses.find(x => x.key === t.status);
  const first = [...statuses].sort((a, b) => a.position - b.position)[0];
  if (!s || s.isDone || s.isCancelled || s.key === first.key) return false;
  return daysSince(t.lastActivityAt || t.updatedAt, now) >= stuckDays;
}

/* The board's Updates feed (db::board_activity): unread marks kept per board on this device. */

export interface ActivityItem {
  id: number;
  taskId: string;
  eventType: string;
  fromStatus: string | null;
  toStatus: string | null;
  actor: string;
  harness: string;
  note: string;
  createdAt: string;
  taskTitle: string;
}

const SEEN_KEY = (board: string) => `jefecito.feedSeen.${board}`;

/** The newest event id already seen on this board (0 the first time). */
export function loadFeedSeen(store: Pick<Storage, "getItem">, board: string): number {
  const n = Number(store.getItem(SEEN_KEY(board)));
  return Number.isFinite(n) && n > 0 ? n : 0;
}
export function saveFeedSeen(store: Pick<Storage, "setItem">, board: string, id: number): void {
  store.setItem(SEEN_KEY(board), String(id));
}

/** Unread: newer than the mark and not opened one by one since. */
export function isUnread(item: { id: number }, seen: number, opened: Set<number>): boolean {
  return item.id > seen && !opened.has(item.id);
}

/** One readable line for a feed event. */
export function feedText(item: ActivityItem, label: (status: string) => string): string {
  switch (item.eventType) {
    case "status_changed": return `moved to ${label(item.toStatus || "")}`;
    case "created": return "created";
    case "plan": return "plan updated";
    case "screen": return item.note || "screenshot added";
    case "note": return item.note || "note added";
    case "gate_requested": return `asks for approval${item.note ? `: ${item.note}` : ""}`;
    case "limit_reached": return item.note || "hit a usage limit";
    case "handoff": return item.note || "handed off";
    case "merged": return item.note || "merged";
    default: return item.note || item.eventType;
  }
}

/** The detail tab a feed event opens on. */
export function feedTab(eventType: string): DetailTab {
  if (eventType === "plan") return "plan";
  if (eventType === "screen") return "screens";
  if (eventType === "note" || eventType === "handoff" || eventType === "limit_reached") return "updates";
  return "details";
}
