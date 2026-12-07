import { useEffect, useMemo, useState } from "react";
import { api } from "./api";
import type { Task } from "./types";
import { TASK_KINDS, isEpicLike, parentCandidates, progress } from "./epics";

/**
 * Details tab, "Epic" section: kind, parent ticket, and the children with
 * progress. Children are created or attached here; rules (same project, no
 * cycles, max 3 levels) are enforced by the backend.
 */
export function EpicPanel({ task, statusMeta, onChanged, onOpen, onKind }: {
  task: Task;
  statusMeta: Record<string, { label: string; color: string; isDone?: boolean; isCancelled?: boolean } | undefined>;
  onChanged: () => Promise<void> | void;
  onOpen: (taskId: string) => void;
  onKind: (kind: string) => void;
}) {
  const [projectTasks, setProjectTasks] = useState<Task[]>([]);
  const [children, setChildren] = useState<Task[]>([]);
  const [draft, setDraft] = useState("");
  const [attachId, setAttachId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () => {
    api.listTasks(undefined, undefined, undefined, task.projectId).then(setProjectTasks).catch(() => setProjectTasks([]));
    api.listChildren(task.id).then(setChildren).catch(() => setChildren([]));
  };
  useEffect(() => { setError(""); setDraft(""); setAttachId(""); load(); }, [task.id, task.parentId, task.childCount, task.childDone]);

  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try { await f(); await onChanged(); load(); }
    catch (e: any) { setError(String(e?.message || e)); }
    finally { setBusy(false); }
  };

  const candidates = useMemo(() => projectTasks.length ? parentCandidates(projectTasks, { ...task, parentId: task.parentId ?? null }) : [], [projectTasks, task]);
  const childIds = new Set(children.map(c => c.id));
  // Tickets that can be attached as a child: same project, top-level leaves that aren't this ticket's ancestors.
  const ancestors = useMemo(() => {
    const byId = new Map(projectTasks.map(t => [t.id, t]));
    const out = new Set<string>();
    let cur = task.parentId;
    while (cur && !out.has(cur)) { out.add(cur); cur = byId.get(cur)?.parentId; }
    return out;
  }, [projectTasks, task.parentId]);
  const attachable = projectTasks.filter(t => t.id !== task.id && !childIds.has(t.id) && !ancestors.has(t.id) && !t.parentId && !(t.childCount || 0));
  const prog = progress(task);
  const parent = projectTasks.find(t => t.id === task.parentId);

  return (
    <div style={{ border: "1px solid var(--border)", borderRadius: "var(--radius)", padding: 8, background: "var(--panel)", display: "grid", gap: 8 }}>
      <div className="grid2">
        <div className="field" style={{ margin: 0 }}><label>Kind</label>
          <select value={task.kind || "task"} onChange={e => onKind(e.target.value)}>
            {[...new Set([...TASK_KINDS, task.kind || "task"])].map(k => <option key={k} value={k}>{k}</option>)}
          </select>
        </div>
        <div className="field" style={{ margin: 0 }}><label>Parent (epic)</label>
          <select
            value={task.parentId || ""}
            disabled={busy}
            onChange={e => { const v = e.target.value || null; run(() => api.setTaskParent(task.id, v)); }}
          >
            <option value="">— none (top level) —</option>
            {task.parentId && !candidates.some(c => c.id === task.parentId) && <option value={task.parentId}>{task.parentId}{parent ? ` · ${parent.title}` : ""}</option>}
            {candidates.map(c => <option key={c.id} value={c.id}>{c.id} · {c.title.slice(0, 60)}{isEpicLike(c) ? " (epic)" : ""}</option>)}
          </select>
        </div>
      </div>
      {parent && (
        <div style={{ fontSize: 11 }} className="muted">
          Part of <button className="ghost" style={{ padding: "0 4px", fontSize: 11 }} onClick={() => onOpen(parent.id)}>{parent.id}</button> {parent.title}
        </div>
      )}

      <div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
          <label style={{ fontSize: 11, fontWeight: 600 }}>Children {children.length > 0 && `(${children.length})`}</label>
          {prog && <span className="muted" style={{ fontSize: 11 }}>{prog.done}/{prog.total} done · {prog.pct}%</span>}
        </div>
        {prog && (
          <div style={{ height: 4, background: "var(--border)", borderRadius: 2, marginBottom: 6 }}>
            <div style={{ width: `${prog.pct}%`, height: 4, background: "var(--green)", borderRadius: 2 }} />
          </div>
        )}
        <div style={{ display: "grid", gap: 2 }}>
          {children.map(c => {
            const st = statusMeta[c.status];
            const cp = progress(c);
            return (
              <div key={c.id} style={{ display: "grid", gridTemplateColumns: "auto 1fr auto auto", gap: 6, alignItems: "center", fontSize: 12 }}>
                <button className="ghost mono" style={{ padding: "0 4px", fontSize: 11 }} onClick={() => onOpen(c.id)}>{c.id}</button>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textDecoration: st?.isCancelled ? "line-through" : undefined }} title={c.title}>{c.title}</span>
                <span className="badge" style={{ borderColor: st?.color, color: st?.color }}>{st?.label || c.status}{cp ? ` ${cp.done}/${cp.total}` : ""}</span>
                <button className="ghost" title="Detach from this epic" style={{ padding: "0 4px", fontSize: 11 }} disabled={busy} onClick={() => run(() => api.setTaskParent(c.id, null))}>✕</button>
              </div>
            );
          })}
          {children.length === 0 && <div className="muted" style={{ fontSize: 11 }}>No children. Add sub-tasks below to turn this ticket into an epic; agents then pick up the children, not the epic.</div>}
        </div>
        <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
          <input
            value={draft}
            placeholder="New child ticket title…"
            onChange={e => setDraft(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter" && draft.trim()) run(async () => { await api.createTask({ title: draft.trim(), projectId: task.projectId, parentId: task.id }); setDraft(""); }); }}
          />
          <button disabled={busy || !draft.trim()} onClick={() => run(async () => { await api.createTask({ title: draft.trim(), projectId: task.projectId, parentId: task.id }); setDraft(""); })}>+ Child</button>
        </div>
        {attachable.length > 0 && (
          <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
            <select value={attachId} onChange={e => setAttachId(e.target.value)} style={{ flex: 1 }}>
              <option value="">Attach an existing ticket…</option>
              {attachable.map(t => <option key={t.id} value={t.id}>{t.id} · {t.title.slice(0, 60)}</option>)}
            </select>
            <button className="ghost" disabled={busy || !attachId} onClick={() => run(async () => { await api.setTaskParent(attachId, task.id); setAttachId(""); })}>Attach</button>
          </div>
        )}
        {error && <div style={{ fontSize: 11, color: "var(--red)", marginTop: 4 }}>{error}</div>}
      </div>
    </div>
  );
}
