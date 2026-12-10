import type { BoardFeature } from "./boardPresets";

/**
 * App-wide mode, separate from a board's own feature switches (boardPresets.ts).
 * Light is for people who only manage tasks: no repos, terminals, agents or gates anywhere.
 * Advanced shows everything the board itself allows. The mode is per-device (localStorage).
 */
export type AppMode = "light" | "advanced";

export const APP_MODE_KEY = "jefecito.appMode";

export const APP_MODES: { key: AppMode; label: string; hint: string }[] = [
  { key: "light", label: "Light", hint: "Task management only: hides repos, Git, terminals, agents, screenshots and gates" },
  { key: "advanced", label: "Advanced", hint: "Everything the board allows: Git, delivery, terminals, live agents and gates" },
];

/** Features Light mode switches off on every board, on top of the board's own choices. */
export const LIGHT_HIDDEN_FEATURES: BoardFeature[] = ["git", "terminal", "screens", "gates"];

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

/** Developer-only chrome outside the feature list (repo filter, Paths button). */
export function showsDevChrome(mode: AppMode): boolean {
  return mode === "advanced";
}
