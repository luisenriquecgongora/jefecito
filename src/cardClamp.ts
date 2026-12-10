/**
 * Size limits for board cards, so one long ticket cannot stretch a column.
 * Like Linear and Jira, cards show a clamped preview and the full ticket opens in the detail panel.
 * The CSS in styles.css (.card-title, .card-meta) uses the same numbers.
 */
export const CARD_TITLE_LINES = 3;
export const CARD_SUBTASKS_MAX = 5;

/** The subtasks a card lists when expanded, and how many more stay hidden behind "+N more". */
export function visibleSubtasks<T>(items: T[], max = CARD_SUBTASKS_MAX): { shown: T[]; hidden: number } {
  const n = Math.max(0, max);
  return { shown: items.slice(0, n), hidden: Math.max(0, items.length - n) };
}
