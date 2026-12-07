import { useEffect, useMemo, useState } from "react";
import { api } from "./api";
import type { RepoGraph, Task } from "./types";
import { highlightSet, layoutGraph } from "./graphLayout";
import { deploymentsByCommit } from "./deployState";

const ROW_H = 24;
const LANE_W = 14;
const LANE_COLORS = ["#2563eb", "#16a34a", "#ca8a04", "#7c3aed", "#dc2626", "#0891b2", "#db2777", "#65a30d"];
const STAGE_COLORS = ["#16a34a", "#2563eb", "#ca8a04", "#dc2626"];

function fmtDay(iso: string) {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : d.toLocaleDateString([], { month: "short", day: "2-digit" });
}

/**
 * Mount with `key={projectId}` so state resets when the project changes.
 *
 * Graph view, commits mode: `git log --graph` for one repo of the project,
 * drawn as SVG lanes. Stage branches are colored, ticket IDs are chips that
 * open the ticket, and picking a ticket or epic dims everything else.
 */
export function CommitGraph({ projectId, onOpen }: { projectId: string; onOpen: (taskId: string) => void }) {
  const [graph, setGraph] = useState<RepoGraph | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [repo, setRepo] = useState("");
  const [limit, setLimit] = useState(300);
  const [allBranches, setAllBranches] = useState(false);
  const [focus, setFocus] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [markFor, setMarkFor] = useState<{ hash: string; short: string } | null>(null);
  const [markEnv, setMarkEnv] = useState("prod");
  const [markNote, setMarkNote] = useState("");
  const [markMsg, setMarkMsg] = useState("");

  const markDeployed = () => {
    if (!markFor || !graph) return;
    setMarkMsg("");
    api.markDeployed(projectId, graph.repo, markEnv, markFor.hash, markNote)
      .then(d => { setMarkMsg(`Recorded: ${graph.repo} ${d.environment} = ${d.commitSha.slice(0, 8)}`); setMarkFor(null); setMarkNote(""); load(); })
      .catch(e => setMarkMsg(String(e?.message || e)));
  };

  const load = () => {
    setLoading(true);
    setError("");
    api.projectGraph(projectId, repo || undefined, limit, allBranches)
      .then(g => setGraph(g))
      .catch(e => { setGraph(null); setError(String(e?.message || e)); })
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, [projectId, repo, limit, allBranches]);
  useEffect(() => { api.listTasks(undefined, undefined, undefined, projectId).then(setTasks).catch(() => setTasks([])); }, [projectId]);

  const byId = useMemo(() => new Map(tasks.map(t => [t.id, t])), [tasks]);
  const layout = useMemo(() => layoutGraph(graph?.commits || []), [graph]);
  const ticketIds = useMemo(() => {
    const ids = new Set<string>();
    for (const c of graph?.commits || []) c.tickets.forEach(t => ids.add(t));
    return [...ids];
  }, [graph]);
  // Focus choices: tickets seen in this history plus the epics above them.
  const focusChoices = useMemo(() => {
    const out = new Set(ticketIds);
    for (const id of ticketIds) {
      let p = byId.get(id)?.parentId;
      while (p && !out.has(p)) { out.add(p); p = byId.get(p)?.parentId; }
    }
    return [...out].sort();
  }, [ticketIds, byId]);
  const lit = useMemo(() => highlightSet(focus, id => byId.get(id)?.parentId, ticketIds), [focus, byId, ticketIds]);
  const stageColor = useMemo(() => {
    const m = new Map<string, string>();
    (graph?.stages || []).forEach((s, i) => { m.set(s.gitRef, STAGE_COLORS[i % STAGE_COLORS.length]); m.set(s.stage, STAGE_COLORS[i % STAGE_COLORS.length]); });
    return m;
  }, [graph]);

  const deploysAt = useMemo(() => deploymentsByCommit(graph?.deployments || [], (graph?.commits || []).map(c => c.hash)), [graph]);

  const commits = graph?.commits || [];
  const svgW = layout.width * LANE_W + 8;
  const x = (col: number) => 4 + col * LANE_W + LANE_W / 2;
  const y = (row: number) => row * ROW_H + ROW_H / 2;
  const dimmed = (tickets: string[]) => !!focus && !tickets.some(t => lit.has(t));

  return (
    <div style={{ padding: 4 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 8, fontSize: 12 }}>
        <select value={repo || graph?.repo || ""} onChange={e => setRepo(e.target.value)} title="Repo">
          {(graph?.repos || []).map(r => <option key={r} value={r}>{r}</option>)}
        </select>
        <select value={focus} onChange={e => setFocus(e.target.value)} title="Highlight one ticket, or an epic and all its children">
          <option value="">All tickets</option>
          {focusChoices.map(id => <option key={id} value={id}>{id}{byId.get(id) ? ` · ${byId.get(id)!.title.slice(0, 50)}` : ""}{byId.get(id)?.kind === "epic" ? " (epic)" : ""}</option>)}
        </select>
        <select value={limit} onChange={e => setLimit(Number(e.target.value))} title="How many commits to load">
          {[100, 300, 1000].map(n => <option key={n} value={n}>last {n}</option>)}
        </select>
        <label title="Off: stage branches and branches named after a ticket. On: every local and remote branch.">
          <input type="checkbox" checked={allBranches} onChange={e => setAllBranches(e.target.checked)} /> All branches
        </label>
        <button className="ghost" onClick={load} disabled={loading}>{loading ? "Loading..." : "Refresh"}</button>
        {graph && (
          <span className="muted">
            {commits.length}{graph.truncated ? "+" : ""} commits · {graph.refsWalked} branches ·{" "}
            {graph.stages.map((s, i) => <span key={s.gitRef} className="pill" style={{ borderColor: STAGE_COLORS[i % STAGE_COLORS.length], color: STAGE_COLORS[i % STAGE_COLORS.length], marginRight: 4 }}>{s.stage} = {s.gitRef}</span>)}
          </span>
        )}
      </div>
      {error && <div style={{ fontSize: 12, color: "var(--red)", marginBottom: 6 }}>{error}</div>}
      {markFor && graph && (
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", fontSize: 12, marginBottom: 8, padding: 6, border: "1px solid #dc2626", borderRadius: "var(--radius)" }}>
          <span>🚀 Mark <span className="mono">{graph.repo} {markFor.short}</span> as deployed to</span>
          <input value={markEnv} onChange={e => setMarkEnv(e.target.value)} style={{ width: 90 }} list="jef-envs" />
          <datalist id="jef-envs"><option value="prod" /><option value="staging" /></datalist>
          <input value={markNote} onChange={e => setMarkNote(e.target.value)} placeholder="note (optional): version, release..." style={{ flex: 1, minWidth: 160 }} />
          <button className="primary" onClick={markDeployed} disabled={!markEnv.trim()}>Record</button>
          <button className="ghost" onClick={() => setMarkFor(null)}>Cancel</button>
        </div>
      )}
      {markMsg && <div className="muted" style={{ fontSize: 11, marginBottom: 6 }}>{markMsg}</div>}
      {graph?.warnings.map(w => <div key={w} style={{ fontSize: 11, color: "var(--accent)", marginBottom: 4 }}>⚠ {w}</div>)}
      {!graph && loading && <div className="muted" style={{ fontSize: 12 }}>Reading history...</div>}
      {graph && commits.length > 0 && (
        <div style={{ display: "flex", alignItems: "flex-start", fontSize: 12 }}>
          <svg width={svgW} height={commits.length * ROW_H} style={{ flex: "none" }}>
            {layout.rows.map((r, i) => r.edges.map((e, k) => {
              const color = LANE_COLORS[e.lane % LANE_COLORS.length];
              const x1 = x(e.from), x2 = x(e.to), y1 = y(i), y2 = y(i + 1);
              const d = x1 === x2 ? `M${x1},${y1} L${x2},${y2}` : `M${x1},${y1} C${x1},${y1 + ROW_H * 0.6} ${x2},${y2 - ROW_H * 0.6} ${x2},${y2}`;
              const faint = dimmed(commits[i].tickets) && (!commits[i + 1] || dimmed(commits[i + 1].tickets));
              return <path key={`${i}-${k}`} d={d} stroke={color} strokeWidth={2} fill="none" opacity={faint ? 0.25 : 0.9} />;
            }))}
            {layout.rows.map((r, i) => {
              const c = commits[i];
              const color = LANE_COLORS[r.col % LANE_COLORS.length];
              const merge = c.parents.length > 1;
              return (
                <circle key={c.hash} cx={x(r.col)} cy={y(i)} r={merge ? 3.5 : 4.5} fill={merge ? "var(--panel, #fff)" : color} stroke={color} strokeWidth={2} opacity={dimmed(c.tickets) ? 0.3 : 1}>
                  <title>{c.shortHash} {c.subject}</title>
                </circle>
              );
            })}
          </svg>
          <div style={{ flex: 1, minWidth: 0 }}>
            {commits.map(c => (
              <div
                key={c.hash}
                style={{ height: ROW_H, display: "flex", alignItems: "center", gap: 6, whiteSpace: "nowrap", overflow: "hidden", opacity: dimmed(c.tickets) ? 0.35 : 1, borderBottom: "1px solid var(--border)" }}
                title={`${c.hash}\n${c.author} · ${c.date}\n${c.subject}`}
              >
                <span className="mono" style={{ color: "var(--accent)", flex: "none" }}>{c.shortHash}</span>
                {c.refs.map(r => {
                  const sc = stageColor.get(r);
                  const tick = !sc && c.tickets.some(t => r.toUpperCase().includes(t));
                  return (
                    <span key={r} className="pill" style={{ flex: "none", fontSize: 10, ...(sc ? { borderColor: sc, color: sc, fontWeight: 700 } : tick ? { borderColor: "#7c3aed", color: "#7c3aed" } : {}) }}>{r}</span>
                  );
                })}
                {c.tickets.map(t => (
                  <button
                    key={t}
                    className="badge mono"
                    style={{ flex: "none", cursor: byId.has(t) ? "pointer" : "default", fontSize: 10, ...(lit.has(t) ? { borderColor: "#7c3aed", color: "#7c3aed" } : {}) }}
                    title={byId.get(t)?.title || "Not on this board"}
                    onClick={() => byId.has(t) && onOpen(t)}
                  >{t}</button>
                ))}
                {(deploysAt.get(c.hash) || []).map((d, k) => (
                  <span
                    key={k}
                    className="pill"
                    style={{ flex: "none", fontSize: 10, borderColor: "#dc2626", color: "#dc2626", fontWeight: d.live ? 700 : 400, opacity: d.live ? 1 : 0.6 }}
                    title={`${d.live ? "Live in" : "Was deployed to"} ${d.env} · ${d.at} · ${d.source}`}
                  >🚀 {d.env}{d.live ? "" : ` ${fmtDay(d.at)}`}</span>
                ))}
                <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{c.subject}</span>
                <span className="muted" style={{ marginLeft: "auto", flex: "none", paddingLeft: 8 }}>{c.author} · {fmtDay(c.date)}</span>
                <button
                  className="ghost"
                  style={{ flex: "none", padding: "0 4px", fontSize: 11, opacity: 0.5 }}
                  title="Mark this commit as deployed (e.g. to prod)"
                  onClick={() => { setMarkFor({ hash: c.hash, short: c.shortHash }); setMarkMsg(""); }}
                >🚀</button>
              </div>
            ))}
            {graph.truncated && <div className="muted" style={{ fontSize: 11, padding: 4 }}>Older history not loaded; raise the limit to see more.</div>}
          </div>
        </div>
      )}
      {graph && commits.length === 0 && !loading && <div className="empty">No commits to show for {graph.repo || "this project"}.</div>}
    </div>
  );
}
