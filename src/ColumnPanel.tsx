import { useEffect, useMemo, useState } from "react";
import { api } from "./api";
import { prChip, type PullRequest } from "./cardSignals";
import { columnBrief, columnSummary } from "./columnBrief";
import { TerminalPanel } from "./TerminalPanel";
import type { Project, ProjectStatus, Task, TaskApproval } from "./types";

/**
 * Column panel (click a board column's ⌨ button): in place of one ticket, a summary of every
 * ticket in the column (PR, CI, gates waiting, with Approve / Reject right here) and a terminal for
 * the whole column. Its agent reviews the tickets and requests merge gates; the person approves.
 */
export function ColumnPanel({ project, column, tickets, approvals, prs, onClose, onOpenTicket, onDecided, onRunningChange }: {
  project: Project;
  column: ProjectStatus;
  tickets: Task[];
  approvals: TaskApproval[];
  prs: Record<string, PullRequest>;
  onClose: () => void;
  onOpenTicket: (id: string) => void;
  onDecided: (ap: TaskApproval, decision: "approved" | "rejected") => Promise<void>;
  onRunningChange: (taskId: string, alive: boolean) => void;
}) {
  const [columnTicket, setColumnTicket] = useState<Task | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const summary = useMemo(() => columnSummary(tickets, approvals, prs), [tickets, approvals, prs]);

  useEffect(() => {
    let live = true;
    setColumnTicket(null);
    setError("");
    api.columnTicket(project.id, column.key)
      .then(t => { if (live) setColumnTicket(t); })
      .catch(e => { if (live) setError(String(e?.message || e)); });
    return () => { live = false; };
  }, [project.id, column.key]);

  const decide = async (ap: TaskApproval, decision: "approved" | "rejected") => {
    setBusy(ap.id);
    try { await onDecided(ap, decision); }
    catch (e: any) { setError(String(e?.message || e)); }
    finally { setBusy(""); }
  };

  return (
    <div className="column-panel">
      <div className="detail-head stacked">
        <div>
          <div className="mono muted" style={{ fontSize: 11, marginBottom: 4 }}>{columnTicket?.id || "column"} · {project.name}</div>
          <h2 style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 6 }}>
            <span className="status-dot" style={{ background: column.color }} /> {column.label}
          </h2>
        </div>
        <div className="detail-actions">
          <button className="ghost" onClick={onClose} aria-label="Close column panel">✕</button>
        </div>
      </div>

      <div className="column-stats">
        <span className="pill">{summary.rows.length} ticket{summary.rows.length === 1 ? "" : "s"}</span>
        {summary.pendingGates > 0 && <span className="pill column-stat-gate">{summary.pendingGates} gate{summary.pendingGates === 1 ? "" : "s"} waiting</span>}
        {summary.failing > 0 && <span className="pill column-stat-fail">{summary.failing} CI failing</span>}
        {summary.noPr > 0 && <span className="pill">{summary.noPr} without PR</span>}
      </div>
      {error && <div className="trash-error" style={{ margin: 0 }}>{error}</div>}

      {summary.rows.length === 0
        ? <div className="muted trash-empty">No tickets in this column.</div>
        : (
          <ul className="column-list">
            {summary.rows.map(({ task, pr, pending }) => {
              const chip = prChip(pr, task.branch);
              return (
                <li key={task.id} className={pending.length ? "has-gate" : ""}>
                  <div className="column-row-main">
                    <button type="button" className="column-row-id mono" title="Open the ticket" onClick={() => onOpenTicket(task.id)}>{task.id}</button>
                    <span className="column-row-title" title={task.title}>{task.title}</span>
                    {chip && (pr?.url
                      ? <button type="button" className={`pr-chip ${chip.tone}`} title={`${chip.title} · click to open on GitHub`} onClick={() => { api.openExternalUrl(pr.url).catch(() => {}); }}>{chip.text}</button>
                      : <span className={`pr-chip ${chip.tone}`} title={chip.title}>{chip.text}</span>)}
                  </div>
                  {pending.map(ap => (
                    <div key={ap.id} className="column-gate">
                      <span className="column-gate-text" title={ap.summary}>🚦 {ap.gateKey} → {ap.targetBranch || "?"}{ap.summary ? ` · ${ap.summary}` : ""}</span>
                      <button className="close-ticket" disabled={busy === ap.id} onClick={() => decide(ap, "approved")}>Approve</button>
                      <button className="ghost" disabled={busy === ap.id} onClick={() => decide(ap, "rejected")}>Reject</button>
                    </div>
                  ))}
                </li>
              );
            })}
          </ul>
        )}

      <div className="column-terminal">
        <div className="section-title">Column terminal</div>
        <p className="muted column-terminal-hint">
          Start an agent here and it gets every ticket above: it reviews each one, requests the merge gate, and merges only after you approve it here.
        </p>
        {columnTicket
          ? <TerminalPanel key={columnTicket.id} task={columnTicket} onRunningChange={onRunningChange} buildPrompt={() => columnBrief(columnTicket, column.label, summary, project)} />
          : !error && <div className="muted">Opening the column terminal…</div>}
      </div>
    </div>
  );
}
