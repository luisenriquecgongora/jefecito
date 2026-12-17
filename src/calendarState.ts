// Program calendar layout (CalendarView.tsx): month grids, period bars stacked in lanes when they
// overlap, and a period's progress from its tickets. Dates are plain YYYY-MM-DD strings in local time.
import type { PlanPeriod, Project, Task } from "./types";

export const WORKSPACE_VIEW_KEY = "jefecito.workspaceView";
export type WorkspaceView = "boards" | "calendar";
export const parseWorkspaceView = (v: string | null): WorkspaceView => (v === "calendar" ? "calendar" : "boards");

export const PERIOD_COLORS = ["#2563EB", "#16A34A", "#EA6A35", "#9333EA", "#DB2777", "#0891B2", "#CA8A04"];

const pad = (n: number) => String(n).padStart(2, "0");
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseDay = (s: string) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
export const addDays = (s: string, n: number) => { const d = parseDay(s); d.setDate(d.getDate() + n); return isoDay(d); };
export const daysBetween = (a: string, b: string) => Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / 86_400_000);

/** Weeks (Monday first) covering `month` (0-11) of `year`: 7 ISO days each, with whether the day is in the month. */
export function monthWeeks(year: number, month: number): { day: string; inMonth: boolean }[][] {
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7; // days before the 1st back to Monday
  let cur = addDays(isoDay(first), -lead);
  const weeks: { day: string; inMonth: boolean }[][] = [];
  do {
    const week = [];
    for (let i = 0; i < 7; i++) {
      week.push({ day: cur, inMonth: parseDay(cur).getMonth() === month });
      cur = addDays(cur, 1);
    }
    weeks.push(week);
  } while (parseDay(cur).getMonth() === month);
  return weeks;
}

export interface WeekBar { period: PlanPeriod; startCol: number; endCol: number; lane: number; continuesBefore: boolean; continuesAfter: boolean }

/**
 * The bars a week shows: each period clipped to the week, in columns 0-6. Periods are placed
 * earliest first into the lowest lane that is free over their columns, so overlapping periods stack.
 */
export function weekBars(periods: PlanPeriod[], weekStart: string): WeekBar[] {
  const weekEnd = addDays(weekStart, 6);
  const inWeek = periods
    .filter(p => p.startDate <= weekEnd && p.endDate >= weekStart)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || b.endDate.localeCompare(a.endDate) || a.id.localeCompare(b.id));
  const lanes: boolean[][] = [];
  return inWeek.map(period => {
    const startCol = Math.max(0, daysBetween(weekStart, period.startDate));
    const endCol = Math.min(6, daysBetween(weekStart, period.endDate));
    let lane = 0;
    while (lanes[lane] && lanes[lane].slice(startCol, endCol + 1).some(Boolean)) lane++;
    lanes[lane] = lanes[lane] || Array(7).fill(false);
    for (let c = startCol; c <= endCol; c++) lanes[lane][c] = true;
    return { period, startCol, endCol, lane, continuesBefore: period.startDate < weekStart, continuesAfter: period.endDate > weekEnd };
  });
}

export type PeriodPhase = "past" | "current" | "upcoming";
export const periodPhase = (p: Pick<PlanPeriod, "startDate" | "endDate">, today: string): PeriodPhase =>
  p.endDate < today ? "past" : p.startDate > today ? "upcoming" : "current";

/** Tickets of a period, found across every board, with how many are finished (cancelled ones don't count). */
export function periodProgress(p: Pick<PlanPeriod, "taskIds">, tasks: Task[], projects: Project[]) {
  const byId = new Map(tasks.map(t => [t.id, t]));
  const statusOf = (t: Task) => projects.find(pr => pr.id === t.projectId)?.statuses.find(s => s.key === t.status);
  const found = p.taskIds.map(id => byId.get(id)).filter((t): t is Task => !!t);
  const live = found.filter(t => !statusOf(t)?.isCancelled);
  const done = live.filter(t => statusOf(t)?.isDone).length;
  return { total: live.length, done, missing: p.taskIds.length - found.length, pct: live.length ? Math.round((done / live.length) * 100) : 0 };
}

/** "3 days left", "starts in 2 days", "ended 5 days ago". */
export function periodWhen(p: Pick<PlanPeriod, "startDate" | "endDate">, today: string): string {
  const plural = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
  const phase = periodPhase(p, today);
  if (phase === "upcoming") return `starts in ${plural(daysBetween(today, p.startDate))}`;
  if (phase === "past") return `ended ${plural(daysBetween(p.endDate, today))} ago`;
  const left = daysBetween(today, p.endDate);
  return left === 0 ? "last day" : `${plural(left)} left`;
}
