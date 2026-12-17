/**
 * Underground: boards for private projects, hidden from the default view. A hidden board is left
 * out of the tab strip, the project switcher and the HQ tower until "Underground" is shown; the
 * board you are on stays visible so hiding it never yanks the view away. Tickets are untouched.
 */
import type { Project } from "./types";

/** Saved per device: are Underground boards shown? */
export const SHOW_UNDERGROUND_KEY = "jefecito.showUnderground";

/** Boards to offer for navigation, in their saved order. */
export function shownProjects<P extends Pick<Project, "id" | "hidden">>(projects: readonly P[], showUnderground: boolean, activeId: string | null): P[] {
  return projects.filter(p => showUnderground || !p.hidden || p.id === activeId);
}

/** How many boards are in the Underground. */
export function undergroundCount(projects: readonly Pick<Project, "hidden">[]): number {
  return projects.filter(p => p.hidden).length;
}
