import { useEffect, useState } from "react";
import { HarnessUsageRow, shortTokens, UsageScope, windowLabel } from "./aiUsage";
import { liveStatus } from "./terminalState";

function Bar({ percent }: { percent: number }) {
  const tone = percent >= 90 ? "high" : percent >= 70 ? "mid" : "low";
  return <div className={`ai-usage-bar ${tone}`}><i style={{ width: `${Math.max(2, Math.min(100, percent))}%` }} /></div>;
}

function resetText(resetsAt: number | null): string {
  if (!resetsAt) return "";
  const d = new Date(resetsAt * 1000);
  return isNaN(d.getTime()) ? "" : ` · resets ${d.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}`;
}

/**
 * The AI usage panel at the bottom of the rail (Advanced mode): per harness, how many run now,
 * the fullest context among recent sessions and the reported usage limit. Unknown numbers are left out.
 */
export interface LiveTicketInfo { title: string; board: string }

export function AiUsagePanel({ rows, onOpenTask, describe, scope, onScope }: {
  rows: HarnessUsageRow[];
  /** This board's tickets only, or every board's. */
  scope: UsageScope;
  onScope: (scope: UsageScope) => void;
  /** Opens the ticket (switching board if needed) on its Terminal tab. */
  onOpenTask: (taskId: string) => void;
  /** Title and board of a ticket, loaded on demand for tickets on other boards. */
  describe: (taskId: string) => Promise<LiveTicketInfo | null>;
}) {
  // Clicking a harness row lists the tickets where it runs; clicking one opens its terminal.
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [info, setInfo] = useState<Record<string, LiveTicketInfo | null>>({});
  const openRow = rows.find(r => r.key === openKey) || null;
  useEffect(() => {
    if (!openRow) return;
    const ids = [...openRow.live.map(l => l.taskId), ...(openRow.context ? [openRow.context.taskId] : [])].filter(id => !(id in info));
    if (!ids.length) return;
    let live = true;
    Promise.all(ids.map(id => describe(id).catch(() => null).then(v => [id, v] as const)))
      .then(pairs => { if (live) setInfo(prev => ({ ...prev, ...Object.fromEntries(pairs) })); });
    return () => { live = false; };
  }, [openRow, info, describe]);
  return (
    <div className="ai-usage" aria-label="AI usage">
      <div className="ai-usage-head">
        <span title="Read from the agents' own files on this computer. Claude Code does not save its limits, so those show only when a terminal says it hit one.">AI usage</span>
        <span className="ai-usage-scope" role="group" aria-label="Which tickets to count">
          {(["board", "all"] as const).map(s => (
            <button
              key={s}
              type="button"
              className={scope === s ? "active" : ""}
              aria-pressed={scope === s}
              onClick={() => onScope(s)}
              title={s === "board" ? "Only this board's tickets (usage limits are for the whole account and always show)" : "Tickets of every board"}
            >{s === "board" ? "This board" : "All"}</button>
          ))}
        </span>
      </div>
      {rows.length === 0 && <span className="muted ai-usage-empty">{scope === "board" ? "No agent sessions on this board in the last 24 h" : "No agent sessions in the last 24 h"}</span>}
      {rows.map(r => {
        const expanded = openKey === r.key;
        const canOpen = r.live.length > 0 || !!r.context;
        return (
          <div key={r.key} className="ai-usage-item">
            <button
              type="button"
              className="ai-usage-row"
              disabled={!canOpen}
              aria-expanded={expanded}
              onClick={() => setOpenKey(expanded ? null : r.key)}
              title={canOpen ? `${expanded ? "Hide" : "Show"} the tickets where ${r.label} runs` : `${r.label}: no usage on disk`}
            >
              <div className="ai-usage-line">
                <strong>{canOpen ? (expanded ? "▾ " : "▸ ") : ""}{r.label}</strong>
                <span className={r.atLimit ? "ai-usage-alert" : "muted"}>
                  {r.atLimit ? `${r.atLimit} at limit · ${r.running} running` : r.running ? `${r.running} running` : "idle"}
                </span>
              </div>
              {r.context && (
                <>
                  <div className="ai-usage-line muted">
                    <span>Context</span>
                    <span>{r.context.percent != null ? `${r.context.percent}% · ` : ""}{shortTokens(r.context.tokens)}</span>
                  </div>
                  {r.context.percent != null && <Bar percent={r.context.percent} />}
                </>
              )}
              {r.limit && (
                <>
                  <div className="ai-usage-line muted" title={`Usage limit reported by ${r.label}${resetText(r.limit.resetsAt)}`}>
                    <span>{windowLabel(r.limit.windowMinutes)} limit</span>
                    <span>{Math.round(r.limit.usedPercent)}%</span>
                  </div>
                  <Bar percent={r.limit.usedPercent} />
                </>
              )}
            </button>
            {expanded && (
              <div className="ai-usage-list">
                {r.live.length === 0 && <span className="muted">Not running in any ticket now</span>}
                {r.live.map(l => {
                  const st = liveStatus({ lines: [], state: l.state, quietSecs: 0, harness: r.label });
                  const t = info[l.taskId];
                  return (
                    <button key={l.taskId} type="button" className="ai-usage-ticket" onClick={() => onOpenTask(l.taskId)} title={`${l.taskId}${t ? ` · ${t.title} · ${t.board}` : ""}. ${st.title}. Click to open its terminal.`}>
                      <span className={`live-badge small ${l.state}`}>{st.label.replace(`${r.label} · `, "")}</span>
                      <span className="mono">{l.taskId}</span>
                      <span className="ai-usage-ticket-title">{t ? t.title : ""}</span>
                      {t && <span className="muted ai-usage-ticket-board">{t.board}</span>}
                    </button>
                  );
                })}
                {r.context && (
                  <button type="button" className="ai-usage-ticket" onClick={() => onOpenTask(r.context!.taskId)} title="The ticket whose conversation uses the most context. Click to open its terminal.">
                    <span className="muted">Fullest context</span>
                    <span className="mono">{r.context.taskId}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
