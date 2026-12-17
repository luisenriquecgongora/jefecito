import { useEffect, useState } from "react";
import { api } from "./api";
import type { CuriosityToday } from "./outside";
import type { Project, Task } from "./types";

/**
 * Research lab: the board's curiosity switch. Off by default. When on, agents working this board
 * may file research proposals (never code, branches or merges), up to a daily budget. Proposals
 * wait here until a person accepts one (it becomes an ordinary task) or deletes it (to the Trash).
 */
export function ResearchPanel({ project, proposals, onClose, onSaved, onChanged, onOpen }: {
  project: Project;
  proposals: Task[];
  onClose: () => void;
  onSaved: (p: Project) => void;
  onChanged: () => void;
  onOpen: (id: string) => void;
}) {
  const [enabled, setEnabled] = useState(Boolean(project.curiosityEnabled));
  const [topics, setTopics] = useState(project.curiosityTopics || "");
  const [budget, setBudget] = useState(project.curiosityBudget ?? 3);
  const [today, setToday] = useState<CuriosityToday | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dirty = enabled !== Boolean(project.curiosityEnabled) || topics !== (project.curiosityTopics || "") || budget !== (project.curiosityBudget ?? 3);

  useEffect(() => { api.curiosityToday(project.id).then(setToday).catch(() => {}); }, [project.id, project.curiosityEnabled, proposals.length]);

  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try { await f(); }
    catch (e: any) { setError(String(e?.message || e)); }
    finally { setBusy(false); }
  };
  const save = () => run(async () => {
    const p = await api.setProjectCuriosity(project.id, enabled, topics, budget);
    if (p) onSaved(p);
  });

  return (
    <div className="palette-overlay" style={{ zIndex: 70 }} onClick={onClose}>
      <div className="modal research-panel" role="dialog" aria-label="Research lab" style={{ width: "min(720px, calc(100vw - 24px))" }} onClick={e => e.stopPropagation()}>
        <div className="trash-head">
          <strong>🔬 Research lab</strong>
          <span className="pill">{project.name}</span>
          {today && <span className="pill">{today.used}/{today.budget} proposals today</span>}
          <span style={{ flex: 1 }} />
          <button className="ghost" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <p className="muted trash-hint">
          With curiosity on, agents working this board may write down ideas beyond their ticket as <b>proposals</b>.
          They never start, branch or merge anything for a proposal; it waits here for you.
        </p>
        {error && <div className="trash-error">{error}</div>}
        <div className="research-form">
          <label className="research-switch">
            <input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />
            <span>Curiosity {enabled ? "on" : "off"}</span>
          </label>
          <label className="research-budget">
            Up to
            <input type="number" min={1} max={20} value={budget} onChange={e => setBudget(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} />
            proposals a day
          </label>
          <label className="research-topics">
            Topics (one per line, optional)
            <textarea rows={3} value={topics} placeholder={"performance\nsecurity\ndeveloper experience"} onChange={e => setTopics(e.target.value)} />
          </label>
          <div className="research-save">
            <button disabled={busy || !dirty} onClick={save}>Save</button>
          </div>
        </div>
        <h4 className="research-sub">Proposals waiting ({proposals.length})</h4>
        {proposals.length === 0
          ? <div className="muted trash-empty">No proposals yet.</div>
          : (
            <ul className="trash-list">
              {proposals.map(t => (
                <li key={t.id}>
                  <code>{t.id}</code>
                  <span className="trash-title" title={t.description || t.title}>{t.title}</span>
                  <span className="muted trash-age">{t.sourceHarness}</span>
                  <button className="ghost" onClick={() => onOpen(t.id)}>Open</button>
                  <button disabled={busy} onClick={() => run(async () => { await api.acceptProposal(t.id); onChanged(); })}>Accept</button>
                  <button className="ghost" disabled={busy} title="Moves it to the Trash" onClick={() => run(async () => { await api.deleteTask(t.id); onChanged(); })}>Delete</button>
                </li>
              ))}
            </ul>
          )}
      </div>
    </div>
  );
}
