/**
 * Keeps the Plan tab tied to the open ticket. A ticket can be opened without going
 * through selectTask (card chips, terminal shortcuts), and then the tab still showed
 * the previous ticket's plan; saving an edit from there would overwrite the open
 * ticket's plan with another ticket's text. Tested in tests/planGuard.test.ts.
 */

/** True when the plan on screen was loaded for another ticket than the open one. */
export function planIsStale(selectedId: string | null, loadedFor: string | null): boolean {
  return Boolean(selectedId) && selectedId !== loadedFor;
}

/** Why saving the edited plan must be refused, or null when it is safe. */
export function planSaveBlocked(selectedId: string, loadedFor: string | null, planTaskId: string | null | undefined): string | null {
  if (loadedFor !== selectedId || (planTaskId && planTaskId !== selectedId)) {
    return `Not saved: this edit was opened on ${planTaskId || loadedFor || "another ticket"}, not ${selectedId}. Reopen the Plan tab and edit again.`;
  }
  return null;
}
