import { useMemo, useState } from "react";
import { api } from "./api";
import { PRIORITIES, Priority, ProjectStatus, Task, TaskApproval } from "./types";
import { PriorityBadge } from "./PriorityBadge";
import { PRIORITY_LABELS } from "./priority";
import { buildEpicSummaries, isTerminalStatus, pickReadyStatus } from "./viewState";

function relRepo(p: string) {
  if (!p) return "";
  const parts = p.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts.slice(-2).join("/") || p;
}

/**
 * Portfolio view of Epics: progress rollups, status breakdowns, expandable
 * child/subtask trees, inline epic & child creation, and drill-downs into
 * Board or Delivery (Graph).
 */
export function EpicsView({
  projectId,
  allTasks,
  filteredTasks,
  statuses,
  statusMap,
  approvals,
  selectedId,
  defaultRepoPath,
  onSelect,
  onChanged,
  onMoveStatus,
  onOpenBoardForEpic,
  onOpenDeliveryForEpic,
  onOpenStandalone,
}: {
  projectId: string;
  allTasks: Task[];
  filteredTasks: Task[];
  statuses: ProjectStatus[];
  statusMap: Record<string, ProjectStatus | undefined>;
  approvals: TaskApproval[];
  selectedId: string | null;
  defaultRepoPath: string;
  onSelect: (taskId: string) => void;
  onChanged: (selectId?: string | null) => Promise<void> | void;
  onMoveStatus: (taskId: string, nextStatus: string) => Promise<void> | void;
  onOpenBoardForEpic: (epicId: string) => void;
  onOpenDeliveryForEpic: (epicId: string) => void;
  onOpenStandalone: () => void;
}) {
  const [showArchived, setShowArchived] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [newEpicTitle, setNewEpicTitle] = useState("");
  const [newEpicPriority, setNewEpicPriority] = useState<Priority>("high");
  const [childDrafts, setChildDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const allSummaries = useMemo(
    () => buildEpicSummaries(allTasks, statuses, approvals),
    [allTasks, statuses, approvals],
  );

  const filteredIds = useMemo(() => new Set(filteredTasks.map(t => t.id)), [filteredTasks]);
  const hasFilter = filteredTasks.length !== allTasks.length;

  const visibleSummaries = useMemo(() => {
    return allSummaries.filter(s => {
      if (!showArchived && s.isArchived) return false;
      if (!hasFilter) return true;
      if (filteredIds.has(s.epic.id)) return true;
      if (s.children.some(c => filteredIds.has(c.id))) return true;
      return Object.values(s.subtasksByParent).some(subs => subs.some(sub => filteredIds.has(sub.id)));
    });
  }, [allSummaries, showArchived, hasFilter, filteredIds]);

  const activeCount = useMemo(() => allSummaries.filter(s => !s.isArchived).length, [allSummaries]);
  const archivedCount = allSummaries.length - activeCount;

  const pendingGateIds = useMemo(
    () => new Set(approvals.filter(a => a.status === "pending").map(a => a.taskId)),
    [approvals],
  );

  const standaloneOpenCount = useMemo(() => {
    const epicIds = new Set(allSummaries.map(s => s.epic.id));
    return allTasks.filter(t => !t.parentId && !epicIds.has(t.id) && !isTerminalStatus(statusMap[t.status])).length;
  }, [allTasks, allSummaries, statusMap]);

  const defaultStatus = useMemo(
    () => pickReadyStatus(statuses)?.key || statuses[0]?.key || "ready",
    [statuses],
  );

  const totals = useMemo(() => {
    let done = 0;
    let total = 0;
    for (const s of allSummaries) {
      if (s.isArchived) continue;
      done += s.doneCount;
      total += s.totalCount;
    }
    return { done, total };
  }, [allSummaries]);

  async function createEpic() {
    const title = newEpicTitle.trim();
    if (!title || !projectId) return;
    setBusyId("__new_epic__");
    setError("");
    try {
      const created = await api.createTask({
        title,
        projectId,
        kind: "epic",
        priority: newEpicPriority,
        status: defaultStatus,
        repoPath: defaultRepoPath || undefined,
      });
      setNewEpicTitle("");
      await onChanged(created.id);
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setBusyId(null);
    }
  }

  async function createChild(epic: Task) {
    const title = (childDrafts[epic.id] || "").trim();
    if (!title || !projectId) return;
    setBusyId(epic.id);
    setError("");
    try {
      await api.createTask({
        title,
        projectId,
        parentId: epic.id,
        kind: "task",
        priority: epic.priority,
        status: defaultStatus,
        repoPath: epic.repoPath || defaultRepoPath || undefined,
      });
      setChildDrafts(d => ({ ...d, [epic.id]: "" }));
      await onChanged(selectedId);
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setBusyId(null);
    }
  }

  const renderChildRow = (child: Task, isSubtask: boolean) => {
    const st = statusMap[child.status];
    const hasGate = pendingGateIds.has(child.id);
    return (
      <div
        key={child.id}
        className={`epic-child-row ${isSubtask ? "is-subtask" : ""} ${selectedId === child.id ? "selected" : ""}`}
        onClick={() => onSelect(child.id)}
      >
        <span className="mono muted" style={{ fontSize: 11 }}>
          {isSubtask && <span style={{ marginRight: 4 }}>↳</span>}
          {child.id}
        </span>
        <span
          className="epic-child-title"
          style={{ textDecoration: st?.isCancelled ? "line-through" : undefined }}
          title={child.title}
        >
          {child.title}
        </span>
        <span className="epic-child-badges" onClick={e => e.stopPropagation()}>
          {hasGate && <span className="gate-card-badge">⏳ Gate</span>}
          {child.claimedBy && (
            <span className="badge" style={{ borderColor: "#F0C9B5", background: "#FFF4ED", color: "#9A3412" }}>
              {child.claimedBy}
            </span>
          )}
          <PriorityBadge priority={child.priority} quiet />
          <select
            className="epic-status-select"
            value={child.status}
            onChange={e => onMoveStatus(child.id, e.target.value)}
            style={{ borderColor: st?.color }}
            title="Change task status"
          >
            {statuses.map(s => (
              <option key={s.key} value={s.key}>{s.label}</option>
            ))}
          </select>
        </span>
      </div>
    );
  };

  return (
    <div className="epics-view">
      <div className="epics-toolbar">
        <div className="epics-create">
          <input
            value={newEpicTitle}
            placeholder="New epic title (e.g. Checkout redesign)…"
            onChange={e => setNewEpicTitle(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") createEpic(); }}
            disabled={busyId === "__new_epic__"}
          />
          <select
            value={newEpicPriority}
            onChange={e => setNewEpicPriority(e.target.value as Priority)}
            style={{ width: 72 }}
            title="Epic priority"
          >
            {PRIORITIES.map(p => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
          </select>
          <button
            className="primary"
            disabled={!newEpicTitle.trim() || busyId === "__new_epic__"}
            onClick={createEpic}
          >
            + Epic
          </button>
        </div>

        <div className="epics-meta">
          <span className="muted" style={{ fontSize: 12 }}>
            {activeCount} active {activeCount === 1 ? "epic" : "epics"}
            {totals.total > 0 ? ` · ${totals.done}/${totals.total} child tasks done` : ""}
          </span>
          {archivedCount > 0 && (
            <label className="epics-toggle">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={e => setShowArchived(e.target.checked)}
              />
              Show completed ({archivedCount})
            </label>
          )}
          {standaloneOpenCount > 0 && (
            <button type="button" className="ghost" style={{ padding: "3px 8px", fontSize: 11 }} onClick={onOpenStandalone}>
              {standaloneOpenCount} standalone tasks →
            </button>
          )}
        </div>
      </div>

      {error && <div style={{ color: "var(--red)", fontSize: 12 }}>{error}</div>}

      {visibleSummaries.length === 0 ? (
        <div className="empty">
          <div style={{ fontWeight: 600, color: "var(--text)", marginBottom: 4 }}>
            {allSummaries.length === 0 ? "No epics in this project yet" : "No epics match the current filter"}
          </div>
          <div>
            {allSummaries.length === 0
              ? "Create an epic above to group related tasks into a feature. Agents claim the child tasks, never the epic itself."
              : archivedCount > 0 && !showArchived
                ? `There are ${archivedCount} completed epic(s) hidden. Enable "Show completed" above to inspect them.`
                : "Clear the search or repo filter to see all epics."}
          </div>
        </div>
      ) : (
        <div className="epics-list">
          {visibleSummaries.map((s, idx) => {
            const { epic, children, subtasksByParent, breakdown } = s;
            const st = statusMap[epic.status];
            const isOpen = collapsed[epic.id] !== undefined ? !collapsed[epic.id] : idx < 4;
            const draft = childDrafts[epic.id] || "";

            return (
              <div
                key={epic.id}
                className={`epic-card ${selectedId === epic.id ? "selected" : ""} ${s.isArchived ? "is-archived" : ""}`}
              >
                <div className="epic-card-head" onClick={() => onSelect(epic.id)}>
                  <div className="epic-card-title-row">
                    <button
                      type="button"
                      className="ghost epic-chevron"
                      onClick={e => {
                        e.stopPropagation();
                        setCollapsed(c => ({ ...c, [epic.id]: isOpen }));
                      }}
                      title={isOpen ? "Collapse children" : "Expand children"}
                    >
                      {isOpen ? "▾" : "▸"}
                    </button>
                    <span className="badge" style={{ borderColor: "#7c3aed", color: "#7c3aed" }}>epic</span>
                    <PriorityBadge priority={epic.priority} quiet />
                    <span className="mono muted" style={{ fontSize: 11 }}>{epic.id}</span>
                    <strong className="epic-title">{epic.title}</strong>
                    {st && (
                      <span className="badge" style={{ borderColor: st.color, color: st.color }}>
                        {st.label}
                      </span>
                    )}
                  </div>
                  <div className="epic-card-actions" onClick={e => e.stopPropagation()}>
                    <button
                      type="button"
                      className="ghost"
                      style={{ padding: "3px 8px", fontSize: 11 }}
                      onClick={() => onOpenBoardForEpic(epic.id)}
                      title="Open Board filtered to this epic"
                    >
                      Board
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      style={{ padding: "3px 8px", fontSize: 11 }}
                      onClick={() => onOpenDeliveryForEpic(epic.id)}
                      title="Inspect this epic in Delivery (Promotion Matrix)"
                    >
                      Delivery
                    </button>
                  </div>
                </div>

                <div className="epic-progress-row" onClick={() => onSelect(epic.id)}>
                  <div className="epic-progress-bar">
                    <div className="epic-progress-fill" style={{ width: `${s.pct}%` }} />
                  </div>
                  <span className="mono muted" style={{ fontSize: 11, whiteSpace: "nowrap" }}>
                    {s.doneCount}/{s.totalCount} done ({s.pct}%)
                  </span>
                  <div className="epic-breakdown">
                    {breakdown.pendingGates > 0 && (
                      <span className="gate-card-badge">⏳ {breakdown.pendingGates} gate{breakdown.pendingGates > 1 ? "s" : ""}</span>
                    )}
                    {breakdown.blocked > 0 && (
                      <span className="badge" style={{ borderColor: "#E8B4AE", background: "#FDF1EF", color: "#8A1C13" }}>
                        {breakdown.blocked} blocked
                      </span>
                    )}
                    {breakdown.inMotion > 0 && (
                      <span className="badge" style={{ borderColor: "#F0C9B5", background: "#FFF4ED", color: "#9A3412" }}>
                        {breakdown.inMotion} active
                      </span>
                    )}
                    {breakdown.review > 0 && (
                      <span className="badge" style={{ borderColor: "#D6BCFA", background: "#FAF5FF", color: "#6B46C1" }}>
                        {breakdown.review} review
                      </span>
                    )}
                    {breakdown.queued > 0 && (
                      <span className="badge">{breakdown.queued} queued</span>
                    )}
                    {s.repos.map(r => (
                      <span key={r} className="mono muted" style={{ fontSize: 11 }} title={r}>
                        {relRepo(r)}
                      </span>
                    ))}
                  </div>
                </div>

                {isOpen && (
                  <div className="epic-card-body">
                    {children.length === 0 ? (
                      <div className="muted" style={{ fontSize: 11, padding: "4px 2px" }}>
                        No child tasks yet. Break this epic down below so agents can pick up leaf tasks in parallel.
                      </div>
                    ) : (
                      <div className="epic-children-list">
                        {children.map(c => (
                          <div key={c.id}>
                            {renderChildRow(c, false)}
                            {(subtasksByParent[c.id] || []).map(sub => renderChildRow(sub, true))}
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="epic-add-child" onClick={e => e.stopPropagation()}>
                      <input
                        value={draft}
                        placeholder="Add child task to this epic…"
                        onChange={e => setChildDrafts(d => ({ ...d, [epic.id]: e.target.value }))}
                        onKeyDown={e => { if (e.key === "Enter") createChild(epic); }}
                        disabled={busyId === epic.id}
                      />
                      <button
                        type="button"
                        className="ghost"
                        disabled={!draft.trim() || busyId === epic.id}
                        onClick={() => createChild(epic)}
                      >
                        + Child
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
