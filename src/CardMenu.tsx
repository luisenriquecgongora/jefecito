import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { PRIORITIES, Priority, Project, ProjectStatus, Task } from "./types";
import { PRIORITY_LABELS } from "./priority";

export interface CardMenuActions {
  setStatus: (status: string) => void;
  setPriority: (p: Priority) => void;
  setEpic: (epicId: string | null) => void;
  setProject: (projectId: string) => void;
  archive: (() => void) | null;
  merge: (() => void) | null;
  clear: () => void;
}

/**
 * Right-click menu on board cards, acting on every selected card (or the clicked one).
 * Closes on Esc, on a click outside or after an action.
 */
export function CardMenu({ x, y, targets, statuses, epics, projects = [], actions, onClose }: {
  x: number; y: number;
  targets: Task[];
  statuses: ProjectStatus[];
  epics: Task[];
  /** Boards the tickets can move to (the current one is skipped). */
  projects?: Project[];
  actions: CardMenuActions;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    setPos({ left: Math.max(4, Math.min(x, window.innerWidth - box.width - 4)), top: Math.max(4, Math.min(y, window.innerHeight - box.height - 4)) });
  }, [x, y]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("mousedown", onDown, true);
    return () => { window.removeEventListener("keydown", onKey, true); window.removeEventListener("mousedown", onDown, true); };
  }, [onClose]);
  const n = targets.length;
  const run = (f: () => void) => () => { f(); onClose(); };
  const ids = new Set(targets.map(t => t.id));
  const epicChoices = epics.filter(e => !ids.has(e.id));
  return (
    <div ref={ref} className="card-menu" style={{ left: pos.left, top: pos.top }} role="menu" onContextMenu={e => e.preventDefault()}>
      <div className="card-menu-title">{n === 1 ? targets[0].id : `${n} tickets`}</div>
      <div className="card-menu-section">Move to</div>
      <div className="card-menu-chips">
        {statuses.map(s => (
          <button key={s.key} role="menuitem" onClick={run(() => actions.setStatus(s.key))} disabled={targets.every(t => t.status === s.key)}>
            <i style={{ background: s.color }} />{s.label}
          </button>
        ))}
      </div>
      <div className="card-menu-section">Priority</div>
      <div className="card-menu-chips">
        {PRIORITIES.map(p => <button key={p} role="menuitem" onClick={run(() => actions.setPriority(p))}>{PRIORITY_LABELS[p]}</button>)}
      </div>
      {epics.length > 0 && (
        <>
          <div className="card-menu-section">Epic</div>
          <select
            className="card-menu-select"
            value=""
            onChange={e => { const v = e.target.value; if (!v) return; actions.setEpic(v === "__none__" ? null : v); onClose(); }}
          >
            <option value="">Move under epic…</option>
            <option value="__none__">No epic (top level)</option>
            {epicChoices.map(e => <option key={e.id} value={e.id}>{e.title}</option>)}
          </select>
        </>
      )}
      {projects.some(p => !targets.every(t => t.projectId === p.id)) && (
        <>
          <div className="card-menu-section">Board</div>
          <select
            className="card-menu-select"
            value=""
            aria-label="Move to board"
            onChange={e => { const v = e.target.value; if (!v) return; actions.setProject(v); onClose(); }}
          >
            <option value="">Move to board…</option>
            {projects.filter(p => !targets.every(t => t.projectId === p.id)).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </>
      )}
      <div className="card-menu-sep" />
      {actions.merge && <button role="menuitem" className="card-menu-item" onClick={run(actions.merge)}>⇢ Merge {n} tickets into one…</button>}
      {actions.archive && <button role="menuitem" className="card-menu-item" onClick={run(actions.archive)}>🗄 Archive {n === 1 ? "ticket" : `${n} tickets`}</button>}
      {n > 1 && <button role="menuitem" className="card-menu-item muted" onClick={run(actions.clear)}>Clear selection (Esc)</button>}
    </div>
  );
}

/** Pick which ticket survives a merge; the others fold into it and go to the cancelled column. */
export function MergeDialog({ tasks, initialKeep, cancelledLabel, onCancel, onConfirm }: {
  tasks: Task[];
  initialKeep: string;
  cancelledLabel: string;
  onCancel: () => void;
  onConfirm: (keepId: string) => Promise<void>;
}) {
  const [keep, setKeep] = useState(initialKeep);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const others = tasks.filter(t => t.id !== keep);
  return (
    <div className="palette-overlay" onClick={onCancel}>
      <div className="modal merge-dialog" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Merge tickets">
        <h3 style={{ margin: 0 }}>Merge {tasks.length} tickets</h3>
        <div className="muted" style={{ fontSize: 12 }}>Choose the ticket to keep.</div>
        <div className="merge-list">
          {tasks.map(t => (
            <label key={t.id} className={`merge-row ${keep === t.id ? "keep" : ""}`}>
              <input type="radio" name="merge-keep" checked={keep === t.id} onChange={() => setKeep(t.id)} />
              <span className="mono muted">{t.id}</span>
              <span className="merge-title" title={t.title}>{t.title}</span>
              <span className="pill">{keep === t.id ? "keep" : "merge in"}</span>
            </label>
          ))}
        </div>
        <ul className="merge-explain">
          <li>The kept ticket gets the others' description, acceptance, notes and plan, each under "Merged from …", plus their screenshots and subtasks.</li>
          <li>{others.map(t => t.id).join(", ")} move{others.length === 1 ? "s" : ""} to <b>{cancelledLabel}</b> with a "Merged into {keep}" note, and their terminals stop. Nothing is deleted: they can be reopened.</li>
        </ul>
        {error && <div className="screens-error">{error}</div>}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button className="ghost" onClick={onCancel} disabled={busy}>Cancel</button>
          <button
            className="primary"
            disabled={busy}
            onClick={async () => { setBusy(true); setError(""); try { await onConfirm(keep); } catch (e: any) { setError(String(e?.message || e)); setBusy(false); } }}
          >{busy ? "Merging…" : `Merge into ${keep}`}</button>
        </div>
      </div>
    </div>
  );
}
