import { useMemo, useState } from "react";
import type { ProjectStatus, Task, TaskApproval } from "./types";
import {
  InboxItem,
  partitionInbox,
  pickCancelStatus,
  pickInMotionStatus,
  pickReadyStatus,
} from "./viewState";

function relRepo(p: string) {
  if (!p) return "";
  const parts = p.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts.slice(-2).join("/") || p;
}

function fmtShortDate(iso?: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString([], { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/**
 * Split-pane triage inbox: Pending Human Confirmation Gates, Blocked tickets,
 * and Untriaged/Backlog items. Click any item to inspect in the detail pane,
 * or triage directly inline.
 */
export function InboxView({
  items,
  statuses,
  statusMap,
  allTasks,
  selectedId,
  onSelect,
  onMoveStatus,
  onDecideGate,
  onOpenTasks,
}: {
  items: InboxItem[];
  statuses: ProjectStatus[];
  statusMap: Record<string, ProjectStatus | undefined>;
  allTasks: Task[];
  selectedId: string | null;
  onSelect: (taskId: string) => void;
  onMoveStatus: (taskId: string, nextStatus: string) => Promise<void> | void;
  onDecideGate: (approval: TaskApproval, decision: "approved" | "rejected") => Promise<void> | void;
  onOpenTasks: () => void;
}) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const { gates, blocked, triage } = useMemo(() => partitionInbox(items), [items]);
  const taskById = useMemo(() => new Map(allTasks.map(t => [t.id, t])), [allTasks]);

  const readyTarget = useMemo(() => pickReadyStatus(statuses), [statuses]);
  const activeTarget = useMemo(() => pickInMotionStatus(statuses), [statuses]);
  const cancelTarget = useMemo(() => pickCancelStatus(statuses), [statuses]);

  const runAction = async (key: string, fn: () => Promise<void> | void) => {
    setBusyKey(key);
    try {
      await fn();
    } finally {
      setBusyKey(cur => (cur === key ? null : cur));
    }
  };

  if (items.length === 0) {
    return (
      <div className="empty inbox-empty">
        <div style={{ fontWeight: 600, color: "var(--text)", marginBottom: 4 }}>Inbox zero</div>
        <div style={{ marginBottom: 10 }}>
          No pending human confirmation gates, blocked tickets, or untriaged backlog items.
        </div>
        <button className="ghost" onClick={onOpenTasks}>Open Tasks</button>
      </div>
    );
  }

  const renderParentChip = (t: Task) => {
    if (!t.parentId) return null;
    const parent = taskById.get(t.parentId);
    return (
      <span
        className="mono"
        style={{ color: "#7c3aed", fontSize: 11 }}
        title={parent ? `Part of ${parent.id}: ${parent.title}` : `Part of ${t.parentId}`}
      >
        ↳ {t.parentId}
      </span>
    );
  };

  return (
    <div className="inbox-view">
      {gates.length > 0 && (
        <section className="inbox-section">
          <div className="inbox-section-head">
            <span className="inbox-section-title" style={{ color: "#92400E" }}>
              ⏳ Confirmation Gates Needed
            </span>
            <span className="pill">{gates.length}</span>
          </div>
          <div className="inbox-list">
            {gates.map(({ task, pendingGates }) => {
              const st = statusMap[task.status];
              return (
                <div
                  key={task.id}
                  className={`inbox-row inbox-row-gate ${selectedId === task.id ? "selected" : ""}`}
                  onClick={() => onSelect(task.id)}
                >
                  <div className="inbox-row-main">
                    <div className="inbox-row-top">
                      <span className={`badge ${task.priority.toLowerCase()}`}>{task.priority}</span>
                      <span className="mono muted" style={{ fontSize: 11 }}>{task.id}</span>
                      {renderParentChip(task)}
                      <strong className="inbox-row-title">{task.title}</strong>
                      {st && (
                        <span className="badge" style={{ borderColor: st.color, color: st.color }}>
                          {st.label}
                        </span>
                      )}
                    </div>
                    {pendingGates.map(ap => (
                      <div key={ap.id} className="inbox-gate-box" onClick={e => e.stopPropagation()}>
                        <div className="inbox-gate-meta">
                          <span className="pill" style={{ borderColor: "#F59E0B", color: "#92400E" }}>{ap.gateKey}</span>
                          {ap.targetBranch && (
                            <span className="pill" style={{ borderColor: "#F59E0B", color: "#92400E" }}>
                              → {ap.targetBranch}
                            </span>
                          )}
                          {ap.commitSha && <span className="mono muted">{ap.commitSha.slice(0, 8)}</span>}
                          {ap.summary && <span style={{ color: "#451A03" }}>{ap.summary}</span>}
                        </div>
                        <div className="inbox-row-actions">
                          <button
                            type="button"
                            className="primary"
                            style={{ background: "#15803D", borderColor: "#15803D", padding: "3px 9px", fontSize: 11 }}
                            disabled={busyKey === ap.id}
                            onClick={() => runAction(ap.id, () => onDecideGate(ap, "approved"))}
                          >
                            ✓ Approve
                          </button>
                          <button
                            type="button"
                            className="ghost"
                            style={{ color: "var(--red)", borderColor: "#E8B4AE", padding: "3px 9px", fontSize: 11 }}
                            disabled={busyKey === ap.id}
                            onClick={() => runAction(ap.id, () => onDecideGate(ap, "rejected"))}
                          >
                            ✕ Reject
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {blocked.length > 0 && (
        <section className="inbox-section">
          <div className="inbox-section-head">
            <span className="inbox-section-title" style={{ color: "var(--red)" }}>
              ⛔ Blocked
            </span>
            <span className="pill">{blocked.length}</span>
          </div>
          <div className="inbox-list">
            {blocked.map(({ task }) => {
              const st = statusMap[task.status];
              return (
                <div
                  key={task.id}
                  className={`inbox-row inbox-row-blocked ${selectedId === task.id ? "selected" : ""}`}
                  onClick={() => onSelect(task.id)}
                >
                  <div className="inbox-row-main">
                    <div className="inbox-row-top">
                      <span className={`badge ${task.priority.toLowerCase()}`}>{task.priority}</span>
                      <span className="mono muted" style={{ fontSize: 11 }}>{task.id}</span>
                      {renderParentChip(task)}
                      <strong className="inbox-row-title">{task.title}</strong>
                    </div>
                    <div className="inbox-row-meta">
                      {st && <span className="badge" style={{ borderColor: st.color, color: st.color }}>{st.label}</span>}
                      {task.repoPath && <span className="mono">{relRepo(task.repoPath)}</span>}
                      {task.claimedBy && <span className="badge">claimed: {task.claimedBy}</span>}
                      {task.updatedAt && <span className="mono">{fmtShortDate(task.updatedAt)}</span>}
                    </div>
                  </div>
                  <div className="inbox-row-actions" onClick={e => e.stopPropagation()}>
                    {activeTarget && activeTarget.key !== task.status && (
                      <button
                        type="button"
                        className="ghost"
                        style={{ padding: "4px 8px", fontSize: 11 }}
                        disabled={busyKey === task.id}
                        onClick={() => runAction(task.id, () => onMoveStatus(task.id, activeTarget.key))}
                        title={`Unblock and move to ${activeTarget.label}`}
                      >
                        ▶ {activeTarget.label}
                      </button>
                    )}
                    {readyTarget && readyTarget.key !== task.status && readyTarget.key !== activeTarget?.key && (
                      <button
                        type="button"
                        className="ghost"
                        style={{ padding: "4px 8px", fontSize: 11 }}
                        disabled={busyKey === task.id}
                        onClick={() => runAction(task.id, () => onMoveStatus(task.id, readyTarget.key))}
                        title={`Move back to ${readyTarget.label}`}
                      >
                        → {readyTarget.label}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {triage.length > 0 && (
        <section className="inbox-section">
          <div className="inbox-section-head">
            <span className="inbox-section-title">Needs Triage</span>
            <span className="pill">{triage.length}</span>
          </div>
          <div className="inbox-list">
            {triage.map(({ task, reasons }) => {
              const st = statusMap[task.status];
              const isOrphan = reasons.includes("orphan");
              return (
                <div
                  key={task.id}
                  className={`inbox-row ${selectedId === task.id ? "selected" : ""}`}
                  onClick={() => onSelect(task.id)}
                >
                  <div className="inbox-row-main">
                    <div className="inbox-row-top">
                      <span className={`badge ${task.priority.toLowerCase()}`}>{task.priority}</span>
                      <span className="mono muted" style={{ fontSize: 11 }}>{task.id}</span>
                      {task.kind === "epic" && (
                        <span className="badge" style={{ borderColor: "#7c3aed", color: "#7c3aed" }}>epic</span>
                      )}
                      {renderParentChip(task)}
                      <strong className="inbox-row-title">{task.title}</strong>
                    </div>
                    <div className="inbox-row-meta">
                      {isOrphan ? (
                        <span className="badge" style={{ borderColor: "#F2C6C2", background: "#FFF1F0", color: "#B42318" }}>
                          unknown status: {task.status}
                        </span>
                      ) : st ? (
                        <span className="badge" style={{ borderColor: st.color, color: st.color }}>{st.label}</span>
                      ) : null}
                      {task.repoPath && <span className="mono">{relRepo(task.repoPath)}</span>}
                      {task.sourceHarness && <span className="mono">{task.sourceHarness}</span>}
                      {task.updatedAt && <span className="mono">{fmtShortDate(task.updatedAt)}</span>}
                    </div>
                  </div>
                  <div className="inbox-row-actions" onClick={e => e.stopPropagation()}>
                    {readyTarget && readyTarget.key !== task.status && (
                      <button
                        type="button"
                        className="ghost"
                        style={{ padding: "4px 8px", fontSize: 11 }}
                        disabled={busyKey === task.id}
                        onClick={() => runAction(task.id, () => onMoveStatus(task.id, readyTarget.key))}
                        title={`Accept into ${readyTarget.label}`}
                      >
                        → {readyTarget.label}
                      </button>
                    )}
                    {activeTarget && activeTarget.key !== task.status && activeTarget.key !== readyTarget?.key && (
                      <button
                        type="button"
                        className="ghost"
                        style={{ padding: "4px 8px", fontSize: 11 }}
                        disabled={busyKey === task.id}
                        onClick={() => runAction(task.id, () => onMoveStatus(task.id, activeTarget.key))}
                        title={`Start immediately in ${activeTarget.label}`}
                      >
                        ▶ {activeTarget.label}
                      </button>
                    )}
                    {cancelTarget && cancelTarget.key !== task.status && (
                      <button
                        type="button"
                        className="ghost"
                        style={{ padding: "4px 7px", fontSize: 11, color: "var(--muted)" }}
                        disabled={busyKey === task.id}
                        onClick={() => runAction(task.id, () => onMoveStatus(task.id, cancelTarget.key))}
                        title={`Dismiss to ${cancelTarget.label}`}
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
