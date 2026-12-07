import { CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import type { PromotionMatrix, Task } from "./types";
import { buildInFlight, flightSignature, FlightCopy, FlightRow } from "./matrixState";

type StatusMeta = Record<string, { label: string; color: string; isDone?: boolean; isCancelled?: boolean } | undefined>;

const REFRESH_MS = 30_000;
const GAP = 40; // px between a box and the next station
const ROW_H = 108;
const MOVE = "0.9s cubic-bezier(.4,0,.2,1)";
const STATUS_COLORS = ["#C2410C", "#805AD5"];
const STAGE_COLORS = ["#2563EB", "#0F766E", "#7C3AED", "#B45309"];
const PROD_COLOR = "#2F7A4F";

function fmtDay(iso: string) {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : d.toLocaleDateString([], { month: "short", day: "2-digit" });
}

/**
 * Graph view, "In flight" mode: one row per ticket being worked on, across the
 * stations Working → Review → dev → master → prod. Each part of a ticket (one
 * per repo) sits at the station it reached; parts in different places show the
 * ticket once per place, with a tag naming the part, joined by a dashed line.
 * Boxes slide when a refresh (every 30 s) finds a part moved. Click a ticket
 * for its per-repo details.
 */
export function InFlightView({ projectId, tasks, query, statusMeta, onOpen }: {
  projectId: string;
  tasks: Task[];
  query: string;
  statusMeta: StatusMeta;
  onOpen: (taskId: string) => void;
}) {
  const [matrix, setMatrix] = useState<PromotionMatrix | null>(null);
  const [projectTasks, setProjectTasks] = useState<Task[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [moved, setMoved] = useState<{ ids: Set<string>; log: string[] }>({ ids: new Set(), log: [] });
  /** Stable row order across refreshes, so a moving ticket keeps its row. */
  const order = useRef<string[]>([]);
  const prevSig = useRef<Map<string, string> | null>(null);

  const load = () => {
    setLoading(true);
    setError("");
    api.listTasks(undefined, undefined, undefined, projectId).then(setProjectTasks).catch(() => setProjectTasks(null));
    api.projectMatrix(projectId)
      .then(setMatrix)
      .catch(e => { setMatrix(null); setError(String(e?.message || e)); })
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    setMatrix(null);
    setReady(false);
    order.current = [];
    prevSig.current = null;
    setMoved({ ids: new Set(), log: [] });
    load();
    const t = setInterval(load, REFRESH_MS);
    return () => clearInterval(t);
  }, [projectId]);

  const all = projectTasks || tasks;
  const flight = useMemo(() => buildInFlight(matrix, all, s => statusMeta[s]), [matrix, all, statusMeta]);
  const { stations } = flight;
  const n = stations.length;
  const colors = stations.map((s, i) => (s.key === "prod" ? PROD_COLOR : i < 2 ? STATUS_COLORS[i] : STAGE_COLORS[(i - 2) % STAGE_COLORS.length]));
  const where = (i: number) => stations[i]?.label || "?";

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const known = new Set(order.current);
    const fresh = flight.rows.filter(r => !known.has(r.taskId)).map(r => r.taskId);
    order.current = [...fresh, ...order.current.filter(id => flight.rows.some(r => r.taskId === id))];
    const idx = new Map(order.current.map((id, i) => [id, i]));
    return flight.rows
      .filter(r => !q || r.taskId.toLowerCase().includes(q) || (r.task?.title || "").toLowerCase().includes(q))
      .sort((a, b) => (idx.get(a.taskId) ?? 0) - (idx.get(b.taskId) ?? 0));
  }, [flight, query]);

  // After each scan: note what moved, then let boxes slide in.
  useEffect(() => {
    if (!matrix) return;
    const now = new Map(flight.rows.map(r => [r.taskId, flightSignature(r)]));
    const prev = prevSig.current;
    if (prev) {
      const ids = new Set<string>();
      const log: string[] = [];
      for (const r of flight.rows) {
        const before = prev.get(r.taskId);
        if (before === undefined) { ids.add(r.taskId); log.push(`${r.taskId} entered at ${r.copies.map(c => where(c.station)).join(", ")}`); }
        else if (before !== now.get(r.taskId)) { ids.add(r.taskId); log.push(`${r.taskId} now at ${r.copies.map(c => where(c.station)).join(", ")}`); }
      }
      for (const id of prev.keys()) if (!now.has(id)) log.push(`${id} left the graph (shipped or closed)`);
      if (log.length) setMoved({ ids, log });
    }
    prevSig.current = now;
    const raf = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(raf);
  }, [flight, matrix]);

  const counts = stations.map((_, i) => rows.filter(r => r.copies.some(c => c.station === i)).length);
  const colPct = 100 / n;
  const left = (i: number) => `${ready ? i * colPct : 0}%`;
  const boxW = `calc(${colPct}% - ${GAP}px)`;

  const tagOf = (r: FlightRow, c: FlightCopy) => {
    const total = r.parts.length;
    const names = c.parts.map(p => p.repo).join(" + ");
    if (!total) return "no commits yet";
    if (r.copies.length === 1) return total > 1 ? `all parts: ${names}` : names;
    return `${names} ${c.parts.length > 1 ? "parts" : "part"} · ${c.parts.length} of ${total}${c.parts.some(p => p.branchOnly) ? " · on branch" : ""}`;
  };

  const header: CSSProperties = { position: "relative", height: 34, borderBottom: "1px solid var(--border)", marginBottom: 2 };

  return (
    <div style={{ padding: 4 }}>
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginBottom: 6, fontSize: 12 }}>
        <button className="ghost" onClick={load} disabled={loading}>{loading ? "Scanning..." : "Refresh"}</button>
        <span className="muted">{rows.length} tickets in flight · one row per ticket · refreshes every 30 s. Shipped and not-started tickets are hidden.</span>
      </div>
      {moved.log.length > 0 && (
        <div style={{ fontSize: 12, marginBottom: 6, display: "flex", gap: "4px 16px", flexWrap: "wrap" }}>
          <strong className="muted">Last refresh:</strong>
          {moved.log.map(l => <span key={l} style={{ color: "var(--accent)" }}>▶ {l}</span>)}
        </div>
      )}
      {error && <div style={{ color: "#B42318", fontSize: 12, marginBottom: 6 }}>{error}</div>}
      {matrix && matrix.environments.length === 0 && (
        <div className="muted" style={{ fontSize: 11, marginBottom: 6 }}>No deployments recorded, so there is no prod station: tickets fully in the last branch count as shipped.</div>
      )}

      <div style={{ overflowX: "auto" }}>
        <div style={{ minWidth: n * 190 }}>
          <div style={header}>
            {stations.map((s, i) => (
              <div key={s.key} style={{ position: "absolute", left: `${i * colPct}%`, width: boxW, bottom: 6, display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                <span style={{ width: 10, height: 10, borderRadius: 3, background: colors[i], flexShrink: 0 }} />
                <strong>{s.label}</strong>
                <span className="pill">{counts[i]}</span>
                {i < n - 1 && <span className="muted" style={{ marginLeft: "auto" }}>→</span>}
              </div>
            ))}
          </div>

          {rows.length === 0 && !loading && <div className="empty" style={{ padding: 16 }}>Nothing in flight right now.</div>}

          {rows.map(r => {
            const st = r.task ? statusMeta[r.task.status] : undefined;
            const isOpen = !!open[r.taskId];
            const toggle = () => setOpen(o => ({ ...o, [r.taskId]: !o[r.taskId] }));
            return (
              <div key={r.taskId}>
                <div style={{ position: "relative", height: ROW_H, borderBottom: "1px solid var(--border)", background: moved.ids.has(r.taskId) ? "var(--accent-soft)" : undefined, transition: "background 2s" }}>
                  {r.copies.slice(1).map((c, i) => {
                    const from = r.copies[i].station;
                    return (
                      <div key={`l${c.station}`} style={{
                        position: "absolute", top: 46, height: 0, borderTop: "2px dashed var(--border-strong, #bbb)",
                        left: `calc(${ready ? from * colPct + colPct : 0}% - ${GAP}px)`,
                        width: `calc(${(c.station - from - 1) * colPct}% + ${GAP}px)`,
                        transition: `left ${MOVE}, width ${MOVE}`,
                      }} />
                    );
                  })}
                  {r.copies.map(c => (
                    <div key={`c${c.parts.map(p => p.repo).join("+") || "none"}`} style={{ position: "absolute", top: 12, left: left(c.station), width: boxW, display: "flex", flexDirection: "column", gap: 5, transition: `left ${MOVE}` }}>
                      <button
                        onClick={toggle}
                        onDoubleClick={() => r.task && onOpen(r.task.id)}
                        aria-expanded={isOpen}
                        title={`${where(c.station)} · click for details, double-click to open the ticket`}
                        style={{ height: 68, boxSizing: "border-box", padding: "6px 9px", borderRadius: 8, border: `2px solid ${colors[c.station]}`, background: "var(--panel, #fff)", boxShadow: "0 1px 3px rgba(0,0,0,.14)", textAlign: "left", display: "flex", flexDirection: "column", gap: 2, width: "100%" }}
                      >
                        <span style={{ display: "flex", justifyContent: "space-between", gap: 6, width: "100%", fontSize: 11 }}>
                          <span className="mono muted">{r.taskId}</span>
                          {r.task && <span className="badge" style={{ borderColor: st?.color, color: st?.color, whiteSpace: "nowrap" }}>{st?.label || r.task.status}</span>}
                        </span>
                        <span style={{ fontSize: 12, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", width: "100%" }}>
                          {r.task?.title || <span className="muted">not on this board</span>}
                        </span>
                        <span className="muted" style={{ fontSize: 11 }}>{fmtDay(r.lastSeen)}</span>
                      </button>
                      <span style={{ alignSelf: "flex-start", maxWidth: "100%", boxSizing: "border-box", fontSize: 11, fontWeight: 600, color: colors[c.station], border: `1px solid ${colors[c.station]}`, borderRadius: 10, padding: "0 8px", background: "var(--panel, #fff)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {tagOf(r, c)}
                      </span>
                    </div>
                  ))}
                </div>
                {isOpen && (
                  <div style={{ background: "var(--panel, #fff)", borderBottom: "1px solid var(--border)", padding: "10px 14px", fontSize: 12 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginBottom: 6 }}>
                      <span className="muted">
                        Where each part of <strong>{r.taskId}</strong> is:{" "}
                        {r.parts.length === 0 ? "no branch or commit mentions it yet." : r.copies.length > 1 ? `split across ${r.copies.map(c => where(c.station)).join(", ")}.` : `every part is in ${where(r.copies[0].station)}.`}
                      </span>
                      {r.task && <button className="ghost" onClick={() => onOpen(r.task!.id)}>Open ticket</button>}
                    </div>
                    {r.parts.length > 0 && (
                      <table style={{ borderCollapse: "collapse" }}>
                        <thead>
                          <tr className="muted">
                            <th style={{ textAlign: "left", padding: "2px 10px 2px 0" }}>Repo</th>
                            <th style={{ textAlign: "left", padding: "2px 10px" }}>Reached</th>
                            {(matrix?.stages || []).map(s => <th key={s} style={{ padding: "2px 10px" }}>{s}</th>)}
                          </tr>
                        </thead>
                        <tbody>
                          {r.parts.map(p => (
                            <tr key={p.repo}>
                              <td style={{ padding: "2px 10px 2px 0" }}><strong>{p.repo}</strong></td>
                              <td style={{ padding: "2px 10px", color: colors[p.station], fontWeight: 600 }}>{p.branchOnly ? "branch only" : where(p.station)}</td>
                              {p.stages.map((s, i) => (
                                <td key={i} style={{ padding: "2px 10px", textAlign: "center", color: s === "yes" ? colors[2 + i] : undefined }} className={s === "yes" ? "" : "muted"} title={s === "na" ? "This repo has no such stage" : undefined}>
                                  {s === "yes" ? "●" : s === "no" ? "○" : "·"}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>
        Box border = station colour · dashed line = copies of the same ticket · tag = which part (repo) the copy is · highlighted row = moved on the last refresh. Click a box for details, double-click to open the ticket.
      </div>
    </div>
  );
}
