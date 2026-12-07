import { CSSProperties, ReactNode, useEffect, useMemo, useState } from "react";
import { api } from "./api";
import type { MatrixCell, MatrixRow, PromotionMatrix as Matrix, Task } from "./types";
import { CellState, cellState, fullyPromoted, groupByEpic, hasPartial, MatrixItem } from "./matrixState";
import { progress } from "./epics";

const GLYPH: Record<CellState, string> = { full: "●", partial: "◐", none: "○", na: "·" };
const CELL_STYLE: Record<CellState, CSSProperties> = {
  full: { color: "var(--green)" },
  partial: { color: "var(--accent)", fontWeight: 700 },
  none: { color: "var(--muted, #999)" },
  na: { opacity: 0.35 },
};
const TD: CSSProperties = { padding: "4px 6px" };
const TDC: CSSProperties = { ...TD, textAlign: "center" };

function cellTitle(c: MatrixCell, state: CellState): string {
  if (state === "na") return `No repo touching this ticket has a ${c.stage} branch`;
  const missing = c.expectedIn.filter(r => !c.presentIn.includes(r));
  return `${c.stage}: in ${c.presentIn.join(", ") || "no repo"}` + (missing.length ? `; not yet in ${missing.join(", ")}` : "");
}

function fmtDay(iso: string) {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : d.toLocaleDateString([], { month: "short", day: "2-digit" });
}

type StatusMeta = Record<string, { label: string; color: string; isCancelled?: boolean } | undefined>;

/**
 * Graph view, promotion matrix mode: one row per ticket found in the project's
 * repos, one column per stage branch, aggregated across repos. Children are
 * grouped under their epic, whose cells roll up: ● only when every child is.
 */
export function PromotionMatrix({ projectId, tasks, query, statusMeta, onOpen }: {
  projectId: string;
  tasks: Task[];
  query: string;
  statusMeta: StatusMeta;
  onOpen: (taskId: string) => void;
}) {
  const [matrix, setMatrix] = useState<Matrix | null>(null);
  const [projectTasks, setProjectTasks] = useState<Task[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [hideDone, setHideDone] = useState(false);
  const [onlyPartial, setOnlyPartial] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState("");

  const sync = () => {
    setSyncing(true);
    setSyncMsg("");
    api.syncDeployments(projectId)
      .then(r => {
        setSyncMsg(`GitHub: ${r.added} new deployment(s) from ${r.checked.join(", ") || "no repo"}` + (r.warnings.length ? ` · ${r.warnings.length} warning(s): ${r.warnings.join("; ")}` : ""));
        load();
      })
      .catch(e => setSyncMsg(String(e?.message || e)))
      .finally(() => setSyncing(false));
  };

  const load = () => {
    setLoading(true);
    setError("");
    // Unfiltered project tickets, so epics group correctly even when the board search is active.
    api.listTasks(undefined, undefined, undefined, projectId).then(setProjectTasks).catch(() => setProjectTasks(null));
    api.projectMatrix(projectId)
      .then(m => setMatrix(m))
      .catch(e => { setMatrix(null); setError(String(e?.message || e)); })
      .finally(() => setLoading(false));
  };
  useEffect(() => { setMatrix(null); load(); }, [projectId]);

  const all = projectTasks || tasks;
  const byId = useMemo(() => new Map(all.map(t => [t.id.toUpperCase(), t])), [all]);
  const childrenOf = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const t of [...all].sort((a, b) => (a.position || 0) - (b.position || 0))) {
      if (!t.parentId || statusMeta[t.status]?.isCancelled) continue;
      m.set(t.parentId, [...(m.get(t.parentId) || []), t.id]);
    }
    return m;
  }, [all, statusMeta]);

  const items = useMemo<MatrixItem[]>(() => {
    if (!matrix) return [];
    const grouped = groupByEpic(matrix.rows, matrix.stages, id => byId.get(id)?.parentId, id => childrenOf.get(id) || []);
    const q = query.trim().toLowerCase();
    const matches = (id: string) => !q || id.toLowerCase().includes(q) || (byId.get(id)?.title || "").toLowerCase().includes(q);
    return grouped.filter(it => {
      if (it.kind === "row") {
        if (hideDone && fullyPromoted(it.row)) return false;
        if (onlyPartial && !hasPartial(it.row)) return false;
        return matches(it.row.taskId);
      }
      const applicable = it.states.filter(s => s !== "na");
      if (hideDone && applicable.length > 0 && applicable.every(s => s === "full")) return false;
      if (onlyPartial && !it.states.includes("partial") && !it.members.some(hasPartial)) return false;
      return matches(it.epicId) || it.members.some(m => matches(m.taskId));
    });
  }, [matrix, byId, childrenOf, hideDone, onlyPartial, query]);

  const partialCount = (matrix?.rows || []).filter(hasPartial).length;
  const source = matrix?.manifestPath ? matrix.manifestPath.split(/[\\/]/).pop() : "project paths";

  const ticketCells = (id: string, title: ReactNode, indent: boolean) => {
    const t = byId.get(id);
    const st = t ? statusMeta[t.status] : undefined;
    return (
      <>
        <td style={{ ...TD, paddingLeft: indent ? 22 : 6 }} className="mono">{indent && <span className="muted">↳ </span>}{id}</td>
        <td style={{ ...TD, maxWidth: 360, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {t ? title : <span className="muted">not on this board</span>}
        </td>
        <td style={TD}>{t && <span className="badge" style={{ borderColor: st?.color, color: st?.color }}>{st?.label || t.status}</span>}</td>
      </>
    );
  };

  const rowView = (r: MatrixRow, indent: boolean) => {
    const t = byId.get(r.taskId);
    return (
      <tr
        key={r.taskId}
        style={{ borderBottom: "1px solid var(--border)", cursor: t ? "pointer" : "default" }}
        onClick={() => t && onOpen(t.id)}
        title={t ? "Open ticket" : "No ticket with this ID on this board"}
      >
        {ticketCells(r.taskId, t?.title, indent)}
        <td style={TDC} title={r.branchIn.length ? `Branches in ${r.branchIn.join(", ")}` : "No ticket branch"}>{r.branchIn.length ? "●" : "·"}</td>
        {r.cells.map(c => {
          const s = cellState(c);
          return <td key={c.stage} style={{ ...TDC, ...CELL_STYLE[s] }} title={cellTitle(c, s)}>{GLYPH[s]}</td>;
        })}
        <td style={TD} className="muted">{fmtDay(r.lastSeen)}</td>
      </tr>
    );
  };

  const untracedView = (id: string, stages: string[]) => {
    const t = byId.get(id);
    return (
      <tr key={id} style={{ borderBottom: "1px solid var(--border)", cursor: "pointer", opacity: 0.75 }} onClick={() => onOpen(id)} title="No branch or commit mentions this ticket yet">
        {ticketCells(id, t?.title, true)}
        <td style={TDC}>·</td>
        {stages.map(s => <td key={s} style={{ ...TDC, ...CELL_STYLE.none }}>{GLYPH.none}</td>)}
        <td style={TD} className="muted">no commits</td>
      </tr>
    );
  };

  return (
    <div style={{ padding: 4 }}>
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginBottom: 8, fontSize: 12 }}>
        <button className="ghost" onClick={load} disabled={loading}>{loading ? "Scanning..." : "Refresh"}</button>
        <button className="ghost" onClick={sync} disabled={syncing} title="Import successful GitHub Deployments (Vercel, Render...) through the gh CLI">{syncing ? "Syncing..." : "🚀 Sync deployments"}</button>
        <label><input type="checkbox" checked={hideDone} onChange={e => setHideDone(e.target.checked)} /> Hide fully promoted</label>
        <label><input type="checkbox" checked={onlyPartial} onChange={e => setOnlyPartial(e.target.checked)} /> Only half-promoted ({partialCount})</label>
        {matrix && (
          <span className="muted">
            {matrix.rows.length} tickets in {matrix.scannedRepos} repos · source: <span className="mono">{source}</span> · prefixes {matrix.prefixes.join(", ")}
          </span>
        )}
      </div>
      <div className="muted" style={{ fontSize: 11, marginBottom: 8 }}>
        ● in every repo that touches the ticket · ◐ only in some (half-promoted) · ○ not yet · · stage not used. Epics roll up: ● only when every child is. Matched by ticket ID in branch names and commit messages.
      </div>
      {syncMsg && <div style={{ fontSize: 11, marginBottom: 6 }} className="muted">{syncMsg}</div>}
      {matrix && matrix.environments.length === 0 && (
        <div className="muted" style={{ fontSize: 11, marginBottom: 6 }}>
          No deployments recorded yet, so there is no prod column. Use 🚀 Sync deployments (GitHub), "Mark deployed" in the Commit graph, or <span className="mono">jefecito deploy mark</span> from a deploy script.
        </div>
      )}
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
              <th style={TD}>Ticket</th>
              <th style={TD}>Title</th>
              <th style={TD}>Status</th>
              <th style={TDC}>branch</th>
              {matrix.stages.map(s => {
                if (!matrix.environments.includes(s)) return <th key={s} style={TDC}>{s}</th>;
                const env = s.replace(/^deployed:/, "");
                const live = matrix.deployments.filter(d => d.environment === env);
                const tip = live.map(d => `${d.repo}: ${d.commitSha.slice(0, 8)} · ${fmtDay(d.deployedAt)} · ${d.source}`).join("\n") || "no deployments";
                return <th key={s} style={{ ...TDC, color: "#dc2626" }} title={`Deployed (${env}), latest per repo:\n${tip}`}>🚀 {env}</th>;
              })}
              <th style={TD}>Last commit</th>
            </tr>
          </thead>
          <tbody>
            {items.flatMap(it => {
              if (it.kind === "row") return [rowView(it.row, false)];
              const epic = byId.get(it.epicId);
              const open = !collapsed[it.epicId];
              const pr = epic ? progress(epic) : null;
              const own = it.members.find(m => m.taskId === it.epicId);
              const kids = it.members.filter(m => m.taskId !== it.epicId);
              const last = it.members.map(m => m.lastSeen).sort().pop() || "";
              const header = (
                <tr key={`epic:${it.epicId}`} style={{ borderBottom: "1px solid var(--border)", background: "var(--panel)", cursor: "pointer" }} onClick={() => epic && onOpen(epic.id)} title="Open epic">
                  {ticketCells(it.epicId, (
                    <span>
                      <button
                        className="ghost"
                        style={{ padding: "0 4px", fontSize: 11, marginRight: 4 }}
                        onClick={e => { e.stopPropagation(); setCollapsed(c => ({ ...c, [it.epicId]: open })); }}
                        title={open ? "Collapse" : "Expand"}
                      >{open ? "▾" : "▸"}</button>
                      <b>{epic?.title}</b>
                      {pr && <span className="muted"> · {pr.done}/{pr.total} done</span>}
                    </span>
                  ), false)}
                  <td style={TDC} title="Any child has a ticket branch">{it.members.some(m => m.branchIn.length) ? "●" : "·"}</td>
                  {it.states.map((s, i) => (
                    <td key={matrix.stages[i]} style={{ ...TDC, ...CELL_STYLE[s] }} title={`${matrix.stages[i]}: ${s === "full" ? "every child is here" : s === "partial" ? "some children are here" : s === "none" ? "no child is here yet" : "not used"}`}>{GLYPH[s]}</td>
                  ))}
                  <td style={TD} className="muted">{fmtDay(last)}</td>
                </tr>
              );
              if (!open) return [header];
              return [
                header,
                ...(own && kids.length ? [rowView(own, true)] : []),
                ...kids.map(k => rowView(k, true)),
                ...it.untraced.map(id => untracedView(id, matrix.stages)),
              ];
            })}
          </tbody>
        </table>
      )}
      {matrix && matrix.scannedRepos > 0 && items.length === 0 && (
        <div className="empty">No tickets match. Name branches like <span className="mono">feat/{matrix.prefixes[0] || "JEF"}-1A2B3C4D-slug</span> and put the ID in commit subjects.</div>
      )}
    </div>
  );
}
