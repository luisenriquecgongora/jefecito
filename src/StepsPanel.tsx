import { useEffect, useState } from "react";
import { api } from "./api";
import type { StepStatus, Task, TaskStep } from "./types";
import { currentStepId, moveStep, nextStepStatus, stepProgress } from "./stepsState";
import { HARNESS_LAUNCHERS } from "./terminalState";

const STATUS_LABEL: Record<StepStatus, string> = { todo: "To do", doing: "Doing", done: "Done", skipped: "Skipped" };

/**
 * Details tab, "Steps" section: the ticket's ordered steps drawn as a node flow
 * (click a node to advance it) plus an editable list. Agents use the same steps
 * through `jefecito step`, so this reloads whenever the ticket changes.
 */
export function StepsPanel({ task, onChanged }: { task: Task; onChanged: () => Promise<void> | void }) {
  const [steps, setSteps] = useState<TaskStep[]>([]);
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [noteOpenId, setNoteOpenId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () => api.listTaskSteps(task.id).then(setSteps).catch(() => setSteps([]));
  useEffect(() => { setError(""); load(); }, [task.id, task.updatedAt, task.stepCount, task.stepDone]);
  useEffect(() => { setDraft(""); setEditingId(null); setNoteOpenId(null); }, [task.id]);

  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try { await f(); await load(); await onChanged(); }
    catch (e: any) { setError(String(e?.message || e)); }
    finally { setBusy(false); }
  };
  const setStatus = (s: TaskStep, status: StepStatus) => run(() => api.updateTaskStep(s.id, { status }));
  const add = () => { const title = draft.trim(); if (title) run(async () => { await api.addTaskStep(task.id, title); setDraft(""); }); };
  const saveTitle = (s: TaskStep) => {
    const title = titleDraft.replace(/\s+/g, " ").trim();
    setEditingId(null);
    if (title && title !== s.title) run(() => api.updateTaskStep(s.id, { title }));
  };
  const move = (s: TaskStep, dir: -1 | 1) => {
    const ids = moveStep(steps.map(x => x.id), s.id, dir);
    if (ids.join() !== steps.map(x => x.id).join()) run(() => api.reorderTaskSteps(task.id, ids));
  };

  const { done, total } = stepProgress(steps);
  const current = currentStepId(steps);
  const pct = total ? Math.round((done / total) * 100) : 0;

  return (
    <div className="field steps-panel">
      <label>
        Steps
        {total > 0 && <span className="steps-count">{done}/{total}</span>}
        <span className="muted steps-hint">agents: <code>jefecito step list {task.id}</code></span>
      </label>
      {total > 0 && <div className="steps-bar" aria-hidden><i style={{ width: `${pct}%` }} /></div>}

      {steps.length > 0 && (
        <ol className="steps-flow" aria-label="Step flow">
          {steps.map((s, i) => (
            <li key={s.id} className={`step-node is-${s.status} ${s.id === current ? "is-current" : ""}`}>
              {i > 0 && <span className="step-link" aria-hidden />}
              <button
                type="button"
                className="step-dot"
                disabled={busy}
                title={`${s.title}\n${STATUS_LABEL[s.status]} · click to mark ${STATUS_LABEL[nextStepStatus(s.status)]}`}
                aria-label={`Step ${i + 1}: ${s.title}, ${STATUS_LABEL[s.status]}`}
                onClick={() => setStatus(s, nextStepStatus(s.status))}
              >{s.status === "done" ? "✓" : s.status === "skipped" ? "–" : i + 1}</button>
              <span className="step-node-title" title={s.title}>{s.title}</span>
            </li>
          ))}
        </ol>
      )}

      <ul className="steps-list">
        {steps.map((s, i) => (
          <li key={s.id} className={`step-row is-${s.status}`}>
            <div className="step-row-main">
              <select
                className="step-status"
                value={s.status}
                disabled={busy}
                aria-label={`Status of step ${i + 1}`}
                onChange={e => setStatus(s, e.target.value as StepStatus)}
              >
                {(Object.keys(STATUS_LABEL) as StepStatus[]).map(k => <option key={k} value={k}>{STATUS_LABEL[k]}</option>)}
              </select>
              {editingId === s.id ? (
                <input
                  className="step-title-input"
                  autoFocus
                  value={titleDraft}
                  onChange={e => setTitleDraft(e.target.value)}
                  onBlur={() => saveTitle(s)}
                  onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); else if (e.key === "Escape") { e.stopPropagation(); setEditingId(null); } }}
                />
              ) : (
                <span className="step-title" title="Double-click to rename" onDoubleClick={() => { setEditingId(s.id); setTitleDraft(s.title); }}>{s.title}</span>
              )}
              <select
                className="step-agent"
                value={s.harness}
                disabled={busy}
                title="Agent meant to run this step"
                aria-label={`Agent for step ${i + 1}`}
                onChange={e => run(() => api.updateTaskStep(s.id, { harness: e.target.value }))}
              >
                <option value="">Any agent</option>
                {HARNESS_LAUNCHERS.map(h => <option key={h.key} value={h.key}>{h.label}</option>)}
                {s.harness && !HARNESS_LAUNCHERS.some(h => h.key === s.harness) && <option value={s.harness}>{s.harness}</option>}
              </select>
              <span className="step-actions">
                <button type="button" className="ghost" title="Note" aria-label="Edit note" onClick={() => { setNoteOpenId(noteOpenId === s.id ? null : s.id); setNoteDraft(s.note); }}>✎</button>
                <button type="button" className="ghost" title="Move up" aria-label="Move up" disabled={busy || i === 0} onClick={() => move(s, -1)}>↑</button>
                <button type="button" className="ghost" title="Move down" aria-label="Move down" disabled={busy || i === steps.length - 1} onClick={() => move(s, 1)}>↓</button>
                <button type="button" className="ghost" title="Remove step" aria-label="Remove step" disabled={busy} onClick={() => run(() => api.deleteTaskStep(s.id))}>×</button>
              </span>
            </div>
            {noteOpenId === s.id ? (
              <textarea
                className="step-note-input"
                rows={2}
                autoFocus
                value={noteDraft}
                placeholder="What was done, links, what's left…"
                onChange={e => setNoteDraft(e.target.value)}
                onBlur={() => { setNoteOpenId(null); if (noteDraft !== s.note) run(() => api.updateTaskStep(s.id, { note: noteDraft })); }}
                onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); setNoteOpenId(null); } }}
              />
            ) : s.note ? <div className="step-note muted">{s.note}</div> : null}
          </li>
        ))}
      </ul>

      <div className="steps-add">
        <input
          value={draft}
          disabled={busy}
          placeholder={steps.length ? "+ Add a step…" : "+ Break this ticket into steps…"}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") add(); }}
        />
        <button type="button" disabled={busy || !draft.trim()} onClick={add}>Add</button>
      </div>
      {error && <div className="screens-error">{error}</div>}
    </div>
  );
}
