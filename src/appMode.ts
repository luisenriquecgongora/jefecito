import type { BoardFeature } from "./boardPresets";

/**
 * App-wide mode, separate from a board's own feature switches (boardPresets.ts).
 * Light is for people who only manage tasks: no repos, terminals, agents or gates anywhere.
 * Advanced shows everything the board itself allows. The mode is per-device (localStorage).
 */
export type AppMode = "light" | "advanced";

export const APP_MODE_KEY = "jefecito.appMode";

export const APP_MODES: { key: AppMode; label: string; hint: string }[] = [
  { key: "light", label: "Light", hint: "Task management only: hides repos, Git, terminals, agents and gates" },
  { key: "advanced", label: "Advanced", hint: "Everything the board allows: Git, delivery, terminals, live agents and gates" },
];

/** Features Light mode switches off on every board, on top of the board's own choices. Images (Screens) stay: anyone may attach them. */
export const LIGHT_HIDDEN_FEATURES: BoardFeature[] = ["git", "terminal", "gates"];

/** First run on this device: no mode was ever chosen, so the app asks before showing the board. */
export function needsModeChoice(raw: string | null | undefined): boolean {
  return raw !== "light" && raw !== "advanced";
}

/** The first-run question, in plain words for people who do not code. */
export const MODE_CHOICES: { key: AppMode; title: string; body: string; examples: string }[] = [
  { key: "light", title: "Just tasks", body: "A simple board for your tasks: columns, cards, plans, updates and images. No code, repos or terminals.", examples: "To-do lists, studies, content calendars, team chores" },
  { key: "advanced", title: "Tasks with coding agents", body: "Everything in Just tasks, plus Git, delivery, terminals, live agent status and approval gates.", examples: "Software projects worked on with Claude, Codex or Gemini" },
];

/** Unknown or missing values keep today's behaviour: Advanced. */
export function parseAppMode(raw: string | null | undefined): AppMode {
  return raw === "light" ? "light" : "advanced";
}

/** The board as the current mode shows it: its disabled features plus the ones the mode hides. */
export function withAppMode<T extends { disabledFeatures?: string[] }>(project: T | null | undefined, mode: AppMode): { disabledFeatures: string[] } {
  const own = project?.disabledFeatures || [];
  if (mode === "advanced") return { disabledFeatures: own };
  return { disabledFeatures: Array.from(new Set([...own, ...LIGHT_HIDDEN_FEATURES])) };
}

/** The mode a board fits: a board without Git & delivery has no code on it, so Light suits it. */
export function suggestedMode(project: { disabledFeatures?: string[] } | null | undefined): AppMode {
  return (project?.disabledFeatures || []).includes("git") ? "light" : "advanced";
}

/** Words that change with the mode: Light talks about tasks, not commands, ids or repos. */
export function modeCopy(mode: AppMode): { subtitle: string; searchPlaceholder: string } {
  return mode === "light"
    ? { subtitle: "task board", searchPlaceholder: "Search tasks...  (Ctrl+K)" }
    : { subtitle: "command board", searchPlaceholder: "Search tasks, id, repo...  (Ctrl+K)" };
}

/** Developer-only chrome outside the feature list (repo filter, Paths button). */
export function showsDevChrome(mode: AppMode): boolean {
  return mode === "advanced";
}
