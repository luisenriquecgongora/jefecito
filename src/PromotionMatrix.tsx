import { CSSProperties, useEffect, useMemo, useState } from "react";
import { api } from "./api";
import type { MatrixCell, PromotionMatrix as Matrix, Task } from "./types";
import { CellState, cellState, fullyPromoted, hasPartial } from "./matrixState";

const GLYPH: Record<CellState, string> = { full: "●", partial: "◐", none: "○", na: "·" };
const CELL_STYLE: Record<CellState, CSSProperties> = {
  full: { color: "var(--green)" },
  partial: { color: "var(--accent)", fontWeight: 700 },
  none: { color: "var(--muted, #999)" },
  na: { opacity: 0.35 },
};

function cellTitle(c: MatrixCell, state: CellState): string {
  if (state === "na") return `No repo touching this ticket has a ${c.stage} branch`;
  const missing = c.expectedIn.filter(r => !c.presentIn.includes(r));
  return `${c.stage}: in ${c.presentIn.join(", ") || "no repo"}` + (missing.length ? `; not yet in ${missing.join(", ")}` : "");
}

function fmtDay(iso: string) {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : d.toLocaleDateString([], { month: "short", day: "2-digit" });
}

/**
 * Graph view, promotion matrix mode: one row per ticket found in the project's
 * repos, one column per stage branch, aggregated across repos.
 */
export function PromotionMatrix({ projectId, tasks, query, statusMeta, onOpen }: {
  projectId: string;
  tasks: Task[];
  query: string;
  statusMeta: Record<string, { label: string; color: string } | undefined>;
  onOpen: (taskId: string) => void;
}) {
  const [matrix, setMatrix] = useState<Matrix | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [hideDone, setHideDone] = useState(false);
  const [onlyPartial, setOnlyPartial] = useState(false);

  const load = () => {
    setLoading(true);
    setError("");
    api.projectMatrix(projectId)
      .then(m => setMatrix(m))
      .catch(e => { setMatrix(null); setError(String(e?.message || e)); })
      .finally(() => setLoading(false));
  };
  useEffect(() => { setMatrix(null); load(); }, [projectId]);

  const byId = useMemo(() => new Map(tasks.map(t => [t.id.toUpperCase(), t])), [tasks]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (matrix?.rows || []).filter(r => {
      if (hideDone && fullyPromoted(r)) return false;
      if (onlyPartial && !hasPartial(r)) return false;
      if (!q) return true;
      const t = byId.get(r.taskId);
      return r.taskId.toLowerCase().includes(q) || (t?.title || "").toLowerCase().includes(q);
    });
  }, [matrix, hideDone, onlyPartial, query, byId]);
  const partialCount = (matrix?.rows || []).filter(hasPartial).length;
  const source = matrix?.manifestPath ? matrix.manifestPath.split(/[\\/]/).pop() : "project paths";

  return (
    <div style={{ padding: 4 }}>
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginBottom: 8, fontSize: 12 }}>
        <button className="ghost" onClick={load} disabled={loading}>{loading ? "Scanning..." : "Refresh"}</button>
        <label><input type="checkbox" checked={hideDone} onChange={e => setHideDone(e.target.checked)} /> Hide fully promoted</label>
        <label><input type="checkbox" checked={onlyPartial} onChange={e => setOnlyPartial(e.target.checked)} /> Only half-promoted ({partialCount})</label>
        {matrix && (
          <span className="muted">
            {matrix.rows.length} tickets in {matrix.scannedRepos} repos · source: <span className="mono">{source}</span> · prefixes {matrix.prefixes.join(", ")}
          </span>
        )}
      </div>
      <div className="muted" style={{ fontSize: 11, marginBottom: 8 }}>
        ● in every repo that touches the ticket · ◐ only in some (half-promoted) · ○ not yet · · stage not used. Matched by ticket ID in branch names and commit messages.
      </div>
      {error && <div style={{ fontSize: 12, color: "var(--red)", marginBottom: 6 }}>{error}</div>}
      {matrix?.warnings.map(w => <div key={w} style={{ fontSize: 11, color: "var(--accent)", marginBottom: 4 }}>⚠ {w}</div>)}
      {!matrix && loading && <div className="muted" style={{ fontSize: 12 }}>Scanning the project's repos...</div>}
      {matrix && matrix.scannedRepos === 0 && (
        <div className="empty">No git repos for this project. Add repo folders under Paths, or a <span className="mono">*.repos</span> manifest next to them.</div>
      )}
      {matrix && matrix.scannedRepos > 0 && (
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
          <thead>
            <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border)" }}>
              <th style={{ padding: "4px 6px" }}>Ticket</th>
              <th style={{ padding: "4px 6px" }}>Title</th>
              <th style={{ padding: "4px 6px" }}>Status</th>
              <th style={{ padding: "4px 6px", textAlign: "center" }}>branch</th>
              {matrix.stages.map(s => <th key={s} style={{ padding: "4px 6px", textAlign: "center" }}>{s}</th>)}
              <th style={{ padding: "4px 6px" }}>Last commit</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => {
              const t = byId.get(r.taskId);
              const st = t ? statusMeta[t.status] : undefined;
              return (
                <tr
                  key={r.taskId}
                  style={{ borderBottom: "1px solid var(--border)", cursor: t ? "pointer" : "default" }}
                  onClick={() => t && onOpen(t.id)}
                  title={t ? "Open ticket" : "No ticket with this ID on this board"}
                >
                  <td style={{ padding: "4px 6px" }} className="mono">{r.taskId}</td>
                  <td style={{ padding: "4px 6px", maxWidth: 360, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {t ? t.title : <span className="muted">not on this board</span>}
                  </td>
                  <td style={{ padding: "4px 6px" }}>
                    {t && <span className="badge" style={{ borderColor: st?.color, color: st?.color }}>{st?.label || t.status}</span>}
                  </td>
                  <td style={{ padding: "4px 6px", textAlign: "center" }} title={r.branchIn.length ? `Branches in ${r.branchIn.join(", ")}` : "No ticket branch"}>
                    {r.branchIn.length ? "●" : "·"}
                  </td>
                  {r.cells.map(c => {
                    const s = cellState(c);
                    return (
                      <td key={c.stage} style={{ padding: "4px 6px", textAlign: "center", ...CELL_STYLE[s] }} title={cellTitle(c, s)}>
                        {GLYPH[s]}
                      </td>
                    );
                  })}
                  <td style={{ padding: "4px 6px" }} className="muted">{fmtDay(r.lastSeen)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {matrix && matrix.scannedRepos > 0 && rows.length === 0 && (
        <div className="empty">No tickets match. Name branches like <span className="mono">feat/{matrix.prefixes[0] || "JEF"}-1A2B3C4D-slug</span> and put the ID in commit subjects.</div>
      )}
    </div>
  );
}
