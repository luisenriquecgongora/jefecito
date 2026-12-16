import { useMemo, useState } from "react";
import { api } from "./api";
import {
  focusAlignmentSummary,
  FocusCap,
  GOAL_COLORS,
  hydratePriorityItems,
  nextFocusCap,
  nudgePriorityId,
  reorderPriorityIds,
  searchImportableTickets,
} from "./priorityBoard";
import type { TerminalTail } from "./terminalState";
import type { PriorityBoardData, Project, Task } from "./types";

interface PriorityBoardPanelProps {
  board: PriorityBoardData;
  allTasks: Task[];
  projects: Project[];
  terminalTails: Record<string, TerminalTail>;
  selectedTaskId: string | null;
  focusCap: FocusCap;
  onChangeFocusCap: (cap: FocusCap) => void;
  onReload: () => Promise<void> | void;
  onOpenTask: (taskId: string) => void;
  onPromoteToTicket: (title: string, note: string) => void;
  onClose: () => void;
  /** Current width in px; the left edge can be dragged to change it. */
  width?: number;
  onResizeStart?: (e: React.PointerEvent<HTMLDivElement>) => void;
  onResizeKey?: (key: string) => boolean;
  onResetWidth?: () => void;
}

export function PriorityBoardPanel({
  board,
  allTasks,
  projects,
  terminalTails,
  selectedTaskId,
  focusCap,
  onChangeFocusCap,
  onReload,
  onOpenTask,
  onPromoteToTicket,
  onClose,
  width,
  onResizeStart,
  onResizeKey,
  onResetWidth,
}: PriorityBoardPanelProps) {
  const [newTitle, setNewTitle] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [importQ, setImportQ] = useState("");
  const [showAddGoal, setShowAddGoal] = useState(false);
  const [goalDraft, setGoalDraft] = useState("");
  const [goalColor, setGoalColor] = useState<string>(GOAL_COLORS[0]);
  const [activeGoalFilter, setActiveGoalFilter] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; side: "before" | "after" } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editNote, setEditNote] = useState("");
  const [showDone, setShowDone] = useState(false);

  const { active, completed } = useMemo(
    () => hydratePriorityItems(board.items, board.goals, allTasks, projects),
    [board.items, board.goals, allTasks, projects],
  );

  const visibleActive = useMemo(
    () => (activeGoalFilter ? active.filter(h => h.item.goalId === activeGoalFilter) : active),
    [active, activeGoalFilter],
  );

  const pinnedTaskIds = useMemo(
    () => new Set(board.items.map(i => i.taskId).filter((id): id is string => Boolean(id))),
    [board.items],
  );

  const importCandidates = useMemo(
    () => (showImport ? searchImportableTickets(allTasks, projects, pinnedTaskIds, importQ, 20) : []),
    [showImport, allTasks, projects, pinnedTaskIds, importQ],
  );

  const alignment = useMemo(() => focusAlignmentSummary(active, focusCap), [active, focusCap]);

  const handleQuickAdd = async () => {
    const clean = newTitle.trim();
    if (!clean) return;
    setNewTitle("");
    await api.addPriorityItem({
      kind: "freeform",
      title: clean,
      goalId: activeGoalFilter,
      toTop: false,
    });
    await onReload();
  };

  const handleImportTicket = async (task: Task) => {
    await api.addPriorityItem({
      kind: "ticket",
      taskId: task.id,
      title: task.title,
      goalId: activeGoalFilter,
      toTop: false,
    });
    setImportQ("");
    await onReload();
  };

  const handleAddGoal = async () => {
    const clean = goalDraft.trim();
    if (!clean) return;
    setGoalDraft("");
    setShowAddGoal(false);
    await api.addPriorityGoal(clean, goalColor);
    const nextIdx = (GOAL_COLORS.indexOf(goalColor as (typeof GOAL_COLORS)[number]) + 1) % GOAL_COLORS.length;
    setGoalColor(GOAL_COLORS[nextIdx]);
    await onReload();
  };

  const commitOrder = async (nextIds: string[]) => {
    const fullOrder = [...nextIds, ...completed.map(c => c.item.id)];
    await api.reorderPriorityItems(fullOrder);
    await onReload();
  };

  const handleDrop = async (targetId: string, side: "before" | "after") => {
    const src = dragId;
    setDragId(null);
    setDropTarget(null);
    if (!src || src === targetId) return;
    const activeIds = active.map(h => h.item.id);
    const nextIds = reorderPriorityIds(activeIds, src, targetId, side);
    await commitOrder(nextIds);
  };

  const handleNudge = async (id: string, dir: "up" | "down" | "top") => {
    const activeIds = active.map(h => h.item.id);
    const nextIds = nudgePriorityId(activeIds, id, dir);
    await commitOrder(nextIds);
  };

  const cycleItemGoal = async (itemId: string, currentGoalId: string | null) => {
    if (board.goals.length === 0) {
      setShowAddGoal(true);
      return;
    }
    const idx = currentGoalId ? board.goals.findIndex(g => g.id === currentGoalId) : -1;
    const nextGoal = idx + 1 < board.goals.length ? board.goals[idx + 1].id : null;
    await api.updatePriorityItem(itemId, { goalId: nextGoal });
    await onReload();
  };

  const saveEdit = async (id: string) => {
    const nextT = editTitle.trim();
    setEditingId(null);
    if (!nextT) return;
    await api.updatePriorityItem(id, { title: nextT, note: editNote.trim() });
    await onReload();
  };

  return (
    <aside className="priority-dock" aria-label="Global Priority Board" style={width ? { width } : undefined}>
      {onResizeStart && (
        <div
          className="priority-dock-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize the Priority Board"
          aria-valuenow={width}
          tabIndex={0}
          title="Drag to resize · double-click to reset · ←/→ when focused"
          onPointerDown={onResizeStart}
          onDoubleClick={onResetWidth}
          onKeyDown={e => { if (onResizeKey?.(e.key)) e.preventDefault(); }}
        />
      )}
      <div className="priority-dock-head">
        <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          <span style={{ fontWeight: 700, fontSize: 13 }}>📌 Priority Board</span>
          <span className="pill" style={{ fontSize: 10 }}>{active.length}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button
            type="button"
            className="ghost"
            style={{ padding: "2px 6px", fontSize: 10 }}
            onClick={() => onChangeFocusCap(nextFocusCap(focusCap))}
            title="Cycle Focus Line cap (Top 3 -> Top 5 -> Off)"
          >
            {focusCap > 0 ? `Top ${focusCap}` : "No cap"}
          </button>
          <button
            type="button"
            className="ghost"
            style={{ padding: "2px 6px", fontSize: 12, lineHeight: 1 }}
            onClick={onClose}
            title="Hide Priority Board (Alt+P)"
            aria-label="Hide Priority Board"
          >
            ✕
          </button>
        </div>
      </div>

      {/* North Star Goals Strip */}
      <div className="priority-goals-section">
        <div className="priority-goals-head">
          <span className="muted" style={{ fontSize: 10, fontWeight: 650, letterSpacing: "0.04em", textTransform: "uppercase" }}>
            🎯 North Star Goals
          </span>
          {board.goals.length > 0 && alignment.focusCount > 0 && (
            <span className="muted" style={{ fontSize: 10 }} title="Focus items linked to one of your North Star goals">
              {alignment.alignedCount}/{alignment.focusCount} aligned
            </span>
          )}
          <button
            type="button"
            className="ghost"
            style={{ padding: "1px 6px", fontSize: 10, marginLeft: "auto" }}
            onClick={() => setShowAddGoal(v => !v)}
          >
            {showAddGoal ? "Cancel" : "+ Goal"}
          </button>
        </div>

        {showAddGoal && (
          <div className="priority-goal-form">
            <input
              autoFocus
              value={goalDraft}
              onChange={e => setGoalDraft(e.target.value)}
              onKeyDown={e => {
                if (e.key === "Enter") void handleAddGoal();
                else if (e.key === "Escape") setShowAddGoal(false);
              }}
              placeholder="e.g. Launch PlaatoOS, Health, Finance…"
              style={{ fontSize: 11.5, padding: "4px 7px" }}
            />
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              {GOAL_COLORS.map(c => (
                <button
                  key={c}
                  type="button"
                  className="priority-color-dot"
                  style={{ background: c, outline: goalColor === c ? "2px solid var(--text)" : "none" }}
                  onClick={() => setGoalColor(c)}
                  aria-label={`Goal color ${c}`}
                />
              ))}
              <button type="button" className="primary" style={{ marginLeft: "auto", padding: "2px 8px", fontSize: 11 }} onClick={() => void handleAddGoal()}>
                Add
              </button>
            </div>
          </div>
        )}

        {board.goals.length > 0 ? (
          <div className="priority-goals-chips">
            {board.goals.map(g => {
              const selected = activeGoalFilter === g.id;
              return (
                <span
                  key={g.id}
                  className={`priority-goal-chip ${selected ? "active" : ""}`}
                  style={{ borderColor: g.color, background: selected ? g.color : undefined, color: selected ? "#fff" : undefined }}
                >
                  <button
                    type="button"
                    className="priority-goal-chip-btn"
                    onClick={() => setActiveGoalFilter(selected ? null : g.id)}
                    title={selected ? "Clear goal filter" : `Filter priorities aligned to "${g.title}"`}
                  >
                    <span className="priority-goal-swatch" style={{ background: selected ? "#fff" : g.color }} />
                    <span>{g.title}</span>
                  </button>
                  <button
                    type="button"
                    className="priority-goal-del"
                    onClick={async e => {
                      e.stopPropagation();
                      if (activeGoalFilter === g.id) setActiveGoalFilter(null);
                      await api.deletePriorityGoal(g.id);
                      await onReload();
                    }}
                    title="Remove goal"
                    aria-label={`Remove goal ${g.title}`}
                  >
                    ×
                  </button>
                </span>
              );
            })}
          </div>
        ) : !showAddGoal ? (
          <div className="muted" style={{ fontSize: 11 }}>
            Add 1–3 life or project goals to check alignment.
          </div>
        ) : null}
      </div>

      {/* Quick Add + Cross-Board Ticket Import */}
      <div className="priority-capture">
        <div style={{ display: "flex", gap: 4 }}>
          <input
            value={newTitle}
            onChange={e => setNewTitle(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") void handleQuickAdd(); }}
            placeholder="+ Add life or work priority…"
            style={{ fontSize: 12, padding: "5px 8px", flex: 1 }}
          />
          <button type="button" className="primary" style={{ padding: "4px 9px", fontSize: 11 }} onClick={() => void handleQuickAdd()} title="Add priority">
            +
          </button>
        </div>
        <button
          type="button"
          className={`ghost ${showImport ? "active" : ""}`}
          style={{ width: "100%", fontSize: 11, padding: "4px 8px", textAlign: "left" }}
          onClick={() => { setShowImport(v => !v); setImportQ(""); }}
        >
          {showImport ? "▾ Hide ticket import" : "📥 Import ticket from any board…"}
        </button>

        {showImport && (
          <div className="priority-import-box">
            <input
              autoFocus
              value={importQ}
              onChange={e => setImportQ(e.target.value)}
              placeholder="Search ticket ID, title, or board…"
              style={{ fontSize: 11.5, padding: "4px 7px" }}
            />
            <div className="priority-import-list">
              {importCandidates.length === 0 ? (
                <div className="muted" style={{ fontSize: 11, padding: 6 }}>No matching open tickets.</div>
              ) : (
                importCandidates.map(({ task, projectName, statusLabel }) => (
                  <button
                    key={task.id}
                    type="button"
                    className="priority-import-row"
                    onClick={() => void handleImportTicket(task)}
                    title={`Pin ${task.id} (${projectName}) to Priority Board`}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 5, width: "100%" }}>
                      <span className="mono" style={{ fontSize: 10, fontWeight: 700, color: "var(--accent)" }}>{task.id}</span>
                      <span className="pill" style={{ fontSize: 9.5, padding: "0 5px" }}>{projectName}</span>
                      <span className="muted" style={{ fontSize: 10, marginLeft: "auto" }}>{statusLabel}</span>
                    </div>
                    <div className="priority-import-title">{task.title}</div>
                  </button>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      {/* Forced-Ranked 1..N Priority Stack */}
      <div className="priority-list">
        {visibleActive.length === 0 ? (
          <div className="priority-empty muted">
            {activeGoalFilter
              ? "No priorities tagged with this goal yet."
              : "Your global Priority Board is clear. Add a life priority above or import a ticket from any board."}
          </div>
        ) : (
          visibleActive.map((h, idx) => {
            const { item, rank, task, projectName, statusLabel, goal, displayTitle } = h;
            const inFocus = focusCap > 0 && rank !== null && rank <= focusCap;
            const showFocusDivider =
              !activeGoalFilter &&
              focusCap > 0 &&
              idx === focusCap &&
              visibleActive.length > focusCap;
            const tail = task ? terminalTails[task.id] : undefined;
            const isSelected = Boolean(task && selectedTaskId === task.id);
            const isDropBefore = dropTarget?.id === item.id && dropTarget.side === "before";
            const isDropAfter = dropTarget?.id === item.id && dropTarget.side === "after";
            const isEditing = editingId === item.id;

            return (
              <div key={item.id}>
                {showFocusDivider && (
                  <div className="priority-focus-divider" title="Cowan's working-memory sweet spot: keep your active focus above this line">
                    <span>Top {focusCap} Focus Line</span>
                  </div>
                )}
                <div
                  className={`priority-row ${inFocus ? "in-focus" : ""} ${isSelected ? "selected" : ""} ${isDropBefore ? "drop-before" : ""} ${isDropAfter ? "drop-after" : ""}`}
                  draggable={!isEditing && !activeGoalFilter}
                  onDragStart={e => {
                    setDragId(item.id);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragOver={e => {
                    if (!dragId || dragId === item.id || activeGoalFilter) return;
                    e.preventDefault();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const side = e.clientY - rect.top < rect.height / 2 ? "before" : "after";
                    setDropTarget({ id: item.id, side });
                  }}
                  onDragLeave={() => setDropTarget(t => (t?.id === item.id ? null : t))}
                  onDrop={e => {
                    e.preventDefault();
                    const side = dropTarget?.id === item.id ? dropTarget.side : "before";
                    void handleDrop(item.id, side);
                  }}
                  onDragEnd={() => { setDragId(null); setDropTarget(null); }}
                >
                  <span className={`priority-rank mono ${inFocus ? "focus" : ""}`} title="Forced rank (drag to reorder)">
                    #{rank}
                  </span>

                  <div className="priority-row-main">
                    {isEditing ? (
                      <div style={{ display: "grid", gap: 4 }}>
                        <input
                          autoFocus
                          value={editTitle}
                          onChange={e => setEditTitle(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === "Enter") void saveEdit(item.id);
                            else if (e.key === "Escape") setEditingId(null);
                          }}
                          style={{ fontSize: 12, padding: "3px 6px" }}
                        />
                        <input
                          value={editNote}
                          onChange={e => setEditNote(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === "Enter") void saveEdit(item.id);
                            else if (e.key === "Escape") setEditingId(null);
                          }}
                          placeholder="When / why (implementation intention)…"
                          style={{ fontSize: 11, padding: "3px 6px" }}
                        />
                        <div style={{ display: "flex", gap: 4, justifyContent: "flex-end" }}>
                          <button type="button" className="ghost" style={{ fontSize: 10, padding: "2px 6px" }} onClick={() => setEditingId(null)}>Cancel</button>
                          <button type="button" className="primary" style={{ fontSize: 10, padding: "2px 7px" }} onClick={() => void saveEdit(item.id)}>Save</button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="priority-row-top">
                          {item.kind === "freeform" ? (
                            <input
                              type="checkbox"
                              checked={item.completed}
                              onChange={async () => {
                                await api.updatePriorityItem(item.id, { completed: !item.completed });
                                await onReload();
                              }}
                              style={{ width: "auto", margin: "2px 0 0", flexShrink: 0, cursor: "pointer" }}
                              aria-label={`Complete ${displayTitle}`}
                            />
                          ) : (
                            <span
                              className="priority-live-dot"
                              style={{
                                background: tail?.state === "working" ? "#22C55E"
                                  : tail?.state === "waiting" ? "#F59E0B"
                                    : tail?.state === "limit" ? "#EF4444"
                                      : tail?.state === "plan" ? "#A855F7"
                                        : "var(--accent)",
                              }}
                              title={tail ? `Live agent: ${tail.state}` : `Linked ticket (${statusLabel || "open"})`}
                            />
                          )}
                          <span
                            className={`priority-row-title ${task ? "clickable" : ""}`}
                            onClick={() => { if (task) onOpenTask(task.id); }}
                            onDoubleClick={() => {
                              if (item.kind === "freeform") {
                                setEditingId(item.id);
                                setEditTitle(item.title);
                                setEditNote(item.note);
                              }
                            }}
                            title={task ? `Open ${task.id} (${projectName})` : "Double-click to edit title or add a note"}
                          >
                            {displayTitle}
                          </span>
                        </div>

                        {item.note && (
                          <div className="priority-row-note muted">{item.note}</div>
                        )}

                        <div className="priority-row-meta">
                          {task ? (
                            <>
                              <span className="mono" style={{ fontSize: 10, fontWeight: 650, color: "var(--accent)" }}>{task.id}</span>
                              {projectName && <span className="pill" style={{ fontSize: 9.5, padding: "0 5px" }}>{projectName}</span>}
                              {statusLabel && <span className="muted" style={{ fontSize: 10 }}>{statusLabel}</span>}
                            </>
                          ) : (
                            <span className="pill" style={{ fontSize: 9.5, padding: "0 5px" }}>Life / Note</span>
                          )}
                          {goal && (
                            <span
                              className="priority-item-goal"
                              style={{ borderColor: goal.color, color: goal.color }}
                              onClick={() => void cycleItemGoal(item.id, item.goalId)}
                              title={`Goal: ${goal.title} (click to cycle)`}
                            >
                              {goal.title}
                            </span>
                          )}
                        </div>

                        <div className="priority-row-actions">
                          {!activeGoalFilter && (
                            <>
                              {rank !== 1 && (
                                <button type="button" className="ghost" onClick={() => void handleNudge(item.id, "top")} title="Move to #1">⤒</button>
                              )}
                              {rank !== 1 && (
                                <button type="button" className="ghost" onClick={() => void handleNudge(item.id, "up")} title="Move up">↑</button>
                              )}
                              {rank !== active.length && (
                                <button type="button" className="ghost" onClick={() => void handleNudge(item.id, "down")} title="Move down">↓</button>
                              )}
                            </>
                          )}
                          <button
                            type="button"
                            className="ghost"
                            onClick={() => void cycleItemGoal(item.id, item.goalId)}
                            title={board.goals.length ? "Tag / cycle North Star goal" : "Add a North Star goal first"}
                          >
                            🎯
                          </button>
                          {item.kind === "freeform" && (
                            <>
                              <button
                                type="button"
                                className="ghost"
                                onClick={() => { setEditingId(item.id); setEditTitle(item.title); setEditNote(item.note); }}
                                title="Edit title / note"
                              >
                                ✎
                              </button>
                              <button
                                type="button"
                                className="ghost"
                                onClick={() => onPromoteToTicket(item.title, item.note)}
                                title="Promote this item to a real ticket on the active board"
                              >
                                → Ticket
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            className="ghost"
                            style={{ marginLeft: "auto" }}
                            onClick={async () => {
                              await api.deletePriorityItem(item.id);
                              await onReload();
                            }}
                            title="Remove from Priority Board"
                            aria-label={`Remove ${displayTitle}`}
                          >
                            ×
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}

        {/* Completed items collapsible footer */}
        {completed.length > 0 && (
          <div className="priority-done-section">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
              <button type="button" className="ghost" style={{ fontSize: 11, padding: "2px 6px" }} onClick={() => setShowDone(v => !v)}>
                {showDone ? "▾" : "▸"} Completed ({completed.length})
              </button>
              <button
                type="button"
                className="ghost"
                style={{ fontSize: 10.5, padding: "2px 6px" }}
                onClick={async () => {
                  await api.clearCompletedPriorityItems();
                  for (const c of completed) {
                    if (!c.item.completed && c.effectiveDone) {
                      await api.deletePriorityItem(c.item.id);
                    }
                  }
                  await onReload();
                }}
                title="Remove all completed items from Priority Board"
              >
                Clear done
              </button>
            </div>
            {showDone && (
              <div style={{ display: "grid", gap: 4, marginTop: 6 }}>
                {completed.map(({ item, task, displayTitle }) => (
                  <div key={item.id} className="priority-done-row">
                    {item.kind === "freeform" ? (
                      <input
                        type="checkbox"
                        checked
                        onChange={async () => {
                          await api.updatePriorityItem(item.id, { completed: false });
                          await onReload();
                        }}
                        style={{ width: "auto", margin: 0 }}
                      />
                    ) : (
                      <span style={{ color: "var(--green)", fontWeight: 700 }}>✓</span>
                    )}
                    <span
                      className="priority-done-title"
                      onClick={() => { if (task) onOpenTask(task.id); }}
                      style={{ cursor: task ? "pointer" : "default" }}
                    >
                      {displayTitle}
                    </span>
                    <button
                      type="button"
                      className="ghost"
                      style={{ fontSize: 10, padding: "0 4px" }}
                      onClick={async () => {
                        await api.deletePriorityItem(item.id);
                        await onReload();
                      }}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
