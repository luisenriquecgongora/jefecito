import { useEffect, useState } from "react";
import { api } from "./api";
import type { TrashItem } from "./types";
import { trashAge } from "./trashState";

/**
 * Trash: tickets deleted on this board (or every board). Deleting a ticket moves it here with
 * its steps, plan, screens and history; Restore puts it back exactly as it was. Only "Delete
 * forever" and "Empty Trash" remove anything for good, and both ask first.
 */
export function TrashPanel({ projectId, projectName, onClose, onRestored }: {
  projectId: string | null;
  projectName: string;
  onClose: () => void;
  onRestored: (id: string) => void;
}) {
  const [items, setItems] = useState<TrashItem[]>([]);
  const [allBoards, setAllBoards] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const scope = allBoards ? null : projectId;

  const load = () => api.listTrash(scope).then(setItems).catch(e => setError(String(e?.message || e)));
  useEffect(() => { setConfirming(null); load(); }, [scope]);

  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try { await f(); await load(); }
    catch (e: any) { setError(String(e?.message || e)); }
    finally { setBusy(false); setConfirming(null); }
  };

  return (
    <div className="palette-overlay" style={{ zIndex: 70 }} onClick={onClose}>
      <div className="modal trash-panel" role="dialog" aria-label="Trash" style={{ width: "min(760px, calc(100vw - 24px))" }} onClick={e => e.stopPropagation()}>
        <div className="trash-head">
          <strong>🗑 Trash</strong>
          <span className="pill">{allBoards ? "All boards" : projectName}</span>
          <span className="pill">{items.length} ticket{items.length === 1 ? "" : "s"}</span>
          <label className="trash-scope">
            <input type="checkbox" checked={allBoards} onChange={e => setAllBoards(e.target.checked)} /> every board
          </label>
          <span style={{ flex: 1 }} />
          {items.length > 0 && (confirming === "*"
            ? <button className="ghost danger" disabled={busy} onClick={() => run(() => api.purgeTrash(null, scope))}>Really delete {items.length} for good?</button>
            : <button className="ghost" disabled={busy} onClick={() => setConfirming("*")}>Empty Trash</button>)}
          <button className="ghost" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <p className="muted trash-hint">Deleted tickets wait here with their steps, plan, screens and history. Restore puts one back on its board.</p>
        {error && <div className="trash-error">{error}</div>}
        {items.length === 0
          ? <div className="muted trash-empty">The Trash is empty.</div>
          : (
            <ul className="trash-list">
              {items.map(t => (
                <li key={t.taskId}>
                  <code>{t.taskId}</code>
                  <span className="trash-title" title={t.title}>{t.title}</span>
                  <span className="pill">{t.status}</span>
                  <span className="muted" title={t.deletedAt}>{trashAge(t.deletedAt, Date.now())}</span>
                  <button disabled={busy} onClick={() => run(async () => { await api.restoreFromTrash(t.taskId); onRestored(t.taskId); })}>Restore</button>
                  {confirming === t.taskId
                    ? <button className="ghost danger" disabled={busy} onClick={() => run(() => api.purgeTrash(t.taskId, null))}>Really?</button>
                    : <button className="ghost" disabled={busy} title="Delete for good" onClick={() => setConfirming(t.taskId)}>Delete forever</button>}
                </li>
              ))}
            </ul>
          )}
      </div>
    </div>
  );
}
