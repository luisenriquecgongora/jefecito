import { useEffect, useRef } from "react";
import { ActivityItem, feedText, isUnread } from "./cardSignals";

function when(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  if (mins < 24 * 60) return `${Math.round(mins / 60)}h`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/**
 * The board's Updates: what agents and scripts did, newest first, with unread marks.
 * Clicking a line opens its ticket on the matching tab and marks it read.
 */
export function UpdatesFeed({ items, seen, opened, statusLabel, onOpen, onMarkAll, onClose }: {
  items: ActivityItem[];
  seen: number;
  opened: Set<number>;
  statusLabel: (key: string) => string;
  onOpen: (item: ActivityItem) => void;
  onMarkAll: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!ref.current?.contains(t) && !t.closest?.(".updates-button")) onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("mousedown", onDown); };
  }, [onClose]);
  const unread = items.filter(i => isUnread(i, seen, opened)).length;
  return (
    <div ref={ref} className="updates-feed" role="dialog" aria-label="Updates on this board">
      <div className="updates-feed-head">
        <b>Updates</b>
        <span className="muted">{unread ? `${unread} unread` : "all read"}</span>
        <span style={{ flex: 1 }} />
        <button className="ghost" disabled={!unread} onClick={onMarkAll}>Mark all read</button>
      </div>
      {items.length === 0 && <div className="muted updates-empty">Nothing yet. Plans, notes, screenshots, column moves and approval requests from agents show here.</div>}
      <div className="updates-list">
        {items.map(i => {
          const fresh = isUnread(i, seen, opened);
          return (
            <button key={i.id} type="button" className={`updates-item ${fresh ? "unread" : ""}`} onClick={() => onOpen(i)} title={`${i.taskId}: ${i.taskTitle}\n${i.actor} · ${i.harness} · ${new Date(i.createdAt).toLocaleString()}`}>
              <span className="updates-dot" aria-label={fresh ? "unread" : undefined} />
              <span className="updates-main">
                <span className="updates-title"><span className="mono muted">{i.taskId}</span> {i.taskTitle}</span>
                <span className={`updates-text kind-${i.eventType}`}>{feedText(i, statusLabel)}</span>
              </span>
              <span className="muted updates-when">{when(i.createdAt)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
