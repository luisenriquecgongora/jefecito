import { useEffect, useState } from "react";
import { api } from "./api";
import { TicketTrace } from "./types";
import { unevenStages } from "./ticketTrace";

function fmtDay(iso: string) {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString([], { month: "short", day: "2-digit" });
}

/** "Across repos": where this ticket's branches and commits are, and which stages they reached. */
export function TicketTracePanel({ taskId }: { taskId: string }) {
  const [trace, setTrace] = useState<TicketTrace | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const load = () => {
    setLoading(true);
    setError("");
    api.ticketTrace(taskId)
      .then(t => setTrace(t))
      .catch(e => { setTrace(null); setError(String(e?.message || e)); })
      .finally(() => setLoading(false));
  };
  useEffect(() => { setTrace(null); setExpanded({}); load(); }, [taskId]);

  const uneven = trace ? unevenStages(trace) : [];
  const source = trace?.manifestPath ? trace.manifestPath.split(/[\\/]/).pop() : "project paths";

  return (
    <div style={{ marginBottom: 12 }}>
      <div className="section-title" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span>Across repos</span>
        <button className="ghost" style={{ padding: "2px 6px", fontSize: 11 }} onClick={load} disabled={loading}>{loading ? "Scanning..." : "Refresh"}</button>
      </div>
      {error && <div style={{ fontSize: 11, color: "var(--red)", marginBottom: 6 }}>{error}</div>}
      {!trace && loading && <div className="muted" style={{ fontSize: 11 }}>Scanning the project's repos for {taskId}...</div>}
      {trace && (
        <>
          <div className="muted" style={{ fontSize: 11, marginBottom: 6 }}>
            Found in {trace.repos.length} of {trace.scannedRepos} repos · source: <span className="mono">{source}</span> · matched by ticket ID in branch names and commit messages
          </div>
          {trace.warnings.map(w => <div key={w} style={{ fontSize: 11, color: "var(--accent)", marginBottom: 4 }}>⚠ {w}</div>)}
          {uneven.map(u => (
            <div key={u.stage} style={{ fontSize: 11, color: "var(--accent)", marginBottom: 4 }}>
              ◐ <b>{u.stage}</b> has this ticket in {u.presentIn.join(", ")} but not in {u.missingIn.join(", ")}
            </div>
          ))}
          {trace.repos.length === 0 && (
            <div className="muted" style={{ fontSize: 11 }}>
              No branch or commit mentions {taskId} yet. Name branches like <span className="mono">feat/{taskId}-short-slug</span> so commits link automatically.
            </div>
          )}
          <div style={{ display: "grid", gap: 8 }}>
            {trace.repos.map(r => {
              const open = !!expanded[r.repo];
              const shown = open ? r.commits : r.commits.slice(0, 4);
              return (
                <div key={r.repo} style={{ border: "1px solid var(--border)", borderRadius: "var(--radius)", padding: 8, background: "var(--panel)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span className="mono" style={{ fontWeight: 650, fontSize: 12 }}>{r.repo}</span>
                    <span style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                      {r.stages.map(s => (
                        <span
                          key={s.stage}
                          className="badge"
                          title={s.gitRef ? `${s.gitRef}: ${s.commitCount} matching commit(s)` : `No ${s.stage} branch in this repo`}
                          style={s.present
                            ? { color: "var(--green)", borderColor: "var(--green)", background: "#EEF7F1" }
                            : s.gitRef ? {} : { borderStyle: "dashed", opacity: 0.6 }}
                        >
                          {s.present ? "●" : "○"} {s.stage}{s.present ? ` ${s.commitCount}` : ""}
                        </span>
                      ))}
                    </span>
                  </div>
                  {r.branches.length > 0 && (
                    <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 6 }}>
                      {r.branches.map(b => <span key={b} className="pill">{b}</span>)}
                    </div>
                  )}
                  <div style={{ display: "grid", gap: 2, marginTop: 6 }}>
                    {shown.map(c => (
                      <div key={c.hash} style={{ display: "grid", gridTemplateColumns: "auto 1fr auto", gap: 8, fontSize: 11, alignItems: "baseline" }}>
                        <span className="mono" style={{ color: "var(--accent)" }}>{c.shortHash}</span>
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={c.subject}>{c.subject}</span>
                        <span className="muted">{fmtDay(c.date)}</span>
                      </div>
                    ))}
                    {r.commits.length > 4 && (
                      <button className="ghost" style={{ justifySelf: "start", padding: "1px 6px", fontSize: 11 }} onClick={() => setExpanded(x => ({ ...x, [r.repo]: !open }))}>
                        {open ? "Show fewer" : `Show all ${r.commits.length} commits`}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
