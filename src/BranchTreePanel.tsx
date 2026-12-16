import { useEffect, useMemo, useState } from "react";
import { api } from "./api";
import type { RepoBranches } from "./types";
import { ageLabel, buildBranchTree, BranchKind, DEAD_AFTER_DAYS } from "./branchTree";

const KIND_LABEL: Record<BranchKind, string> = { stage: "Stages", active: "Active", dead: "Dead", merged: "Merged" };
const KIND_HINT: Record<BranchKind, string> = {
  stage: "Promotion branches such as dev",
  active: "Has work the trunk lacks, touched recently",
  dead: `Has work the trunk lacks, untouched for ${DEAD_AFTER_DAYS}+ days`,
  merged: "The trunk already has everything on it",
};
const ALL_KINDS: BranchKind[] = ["stage", "active", "dead", "merged"];

/**
 * Opened by clicking a factory belt: the repo's trunk (main/master) as a line,
 * with every other branch forking off it, coloured by kind. Branches named after
 * a ticket link to that ticket.
 */
export function BranchTreePanel({ projectId, repo, onOpenTicket, onClose }: {
  projectId: string;
  repo: string;
  onOpenTicket: (taskId: string) => void;
  onClose: () => void;
}) {
  const [currentRepo, setCurrentRepo] = useState(repo);
  const [data, setData] = useState<RepoBranches | null>(null);
  const [error, setError] = useState("");
  const [show, setShow] = useState<Set<BranchKind>>(() => new Set<BranchKind>(["stage", "active", "dead"]));

  useEffect(() => {
    let live = true;
    setData(null);
    setError("");
    api.repoBranches(projectId, currentRepo)
      .then(d => { if (live) setData(d); })
      .catch(e => { if (live) setError(String(e?.message || e)); });
    return () => { live = false; };
  }, [projectId, currentRepo]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const now = Date.now();
  const model = useMemo(() => (data ? buildBranchTree(data, now, show) : null), [data, show]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (k: BranchKind) => setShow(cur => { const n = new Set(cur); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  return (
    <div className="palette-overlay" onClick={onClose}>
      <div className="modal branch-tree" role="dialog" aria-modal="true" aria-label={`Branches of ${currentRepo}`} onClick={e => e.stopPropagation()}>
        <div className="branch-tree-head">
          <span>🌳 Branches of</span>
          {data && data.repos.length > 1 ? (
            <select value={data.repo || currentRepo} onChange={e => setCurrentRepo(e.target.value)} aria-label="Repo">
              {data.repos.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
          ) : <b className="mono">{data?.repo || currentRepo}</b>}
          <button className="ghost" style={{ marginLeft: "auto" }} onClick={onClose} aria-label="Close">×</button>
        </div>

        {model && (
          <div className="branch-tree-filters">
            {ALL_KINDS.map(k => (
              <button key={k} type="button" className={`branch-chip kind-${k} ${show.has(k) ? "on" : ""}`} title={KIND_HINT[k]} aria-pressed={show.has(k)} onClick={() => toggle(k)}>
                <i />{KIND_LABEL[k]} {model.counts[k]}
              </button>
            ))}
          </div>
        )}

        <div className="branch-tree-body">
          {error && <div className="screens-error">{error}</div>}
          {!data && !error && <div className="muted">Reading git…</div>}
          {data && data.warnings.map(w => <div key={w} className="muted branch-warning">⚠ {w}</div>)}
          {data && data.trunk && model && (
            <ol className="branch-rows">
              <li className="branch-row trunk">
                <svg className="branch-svg" width="64" height="34" aria-hidden><line x1="14" y1="17" x2="14" y2="34" /><circle cx="14" cy="17" r="7" /></svg>
                <div className="branch-label">
                  <b className="mono">{data.trunk}</b>
                  <span className="muted mono"> {data.trunkRef !== data.trunk ? `(${data.trunkRef}) ` : ""}{data.trunkHead}</span>
                  <span className="muted"> · trunk · {ageLabel(data.trunkLastCommitAt, now) || "?"}</span>
                </div>
              </li>
              {model.rows.map((b, i) => (
                <li key={b.name} className={`branch-row kind-${b.kind}`}>
                  <svg className="branch-svg" width="64" height="34" aria-hidden>
                    <line className="trunk-line" x1="14" y1="0" x2="14" y2={i === model.rows.length - 1 ? 17 : 34} />
                    <path className="fork" d="M14 26 C 14 17, 26 17, 44 17" />
                    {b.kind === "merged" && <path className="merge-back" d="M44 17 C 30 17, 14 12, 14 4" />}
                    <circle className="tip" cx="48" cy="17" r="5" />
                    {b.kind === "dead" && <path className="dead-x" d="M44 13 L52 21 M52 13 L44 21" />}
                  </svg>
                  <div className="branch-label">
                    <span className="mono branch-name" title={`${b.gitRef}\n${b.subject}`}>{b.name}</span>
                    {b.tickets.map(t => (
                      <button key={t} type="button" className="branch-ticket" onClick={() => onOpenTicket(t)} title={`Open ${t}`}>{t}</button>
                    ))}
                    <span className="branch-meta muted">
                      {b.ahead > 0 && <span title="Commits the trunk does not have">+{b.ahead}</span>}
                      {b.behind > 0 && <span title="Trunk commits this branch does not have">−{b.behind}</span>}
                      {b.mergedInto.filter(s => s !== data.trunk).map(s => <span key={s} className="pill">in {s}</span>)}
                      {!b.local && <span title="Only on the remote">remote</span>}
                      <span title={b.lastCommitAt}>{b.age}</span>
                    </span>
                    <div className="branch-subject muted" title={b.subject}>{b.subject}</div>
                  </div>
                </li>
              ))}
            </ol>
          )}
          {data?.truncated && <div className="muted">Showing the 120 most recently updated branches.</div>}
          {model && model.rows.length === 0 && data?.trunk && <div className="muted">No branches of the chosen kinds.</div>}
        </div>
      </div>
    </div>
  );
}
