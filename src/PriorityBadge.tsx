import { priorityKey, priorityLabel, showPriorityBadge } from "./priority";

/** A ticket's priority as a colored word. With `quiet`, Normal shows nothing (used in lists). */
export function PriorityBadge({ priority, quiet = false }: { priority: string; quiet?: boolean }) {
  if (quiet && !showPriorityBadge(priority)) return null;
  const key = priorityKey(priority) ?? "normal";
  return <span className={`badge prio-${key}`} title={`Priority: ${priorityLabel(priority)}`}>{priorityLabel(priority)}</span>;
}
