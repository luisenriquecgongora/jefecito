import { HarnessUsageRow, shortTokens, windowLabel } from "./aiUsage";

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
export function AiUsagePanel({ rows, onOpenTask }: { rows: HarnessUsageRow[]; onOpenTask: (taskId: string) => void }) {
  return (
    <div className="ai-usage" aria-label="AI usage">
      <div className="ai-usage-head" title="Read from the agents' own files on this computer. Claude Code does not save its limits, so those show only when a terminal says it hit one.">AI usage</div>
      {rows.length === 0 && <span className="muted ai-usage-empty">No agent sessions in the last 24 h</span>}
      {rows.map(r => (
        <button
          key={r.key}
          type="button"
          className="ai-usage-row"
          disabled={!r.context}
          onClick={() => r.context && onOpenTask(r.context.taskId)}
          title={r.context ? `Fullest context: ${r.context.taskId}. Click to open its terminal.` : `${r.label}: no usage on disk`}
        >
          <div className="ai-usage-line">
            <strong>{r.label}</strong>
            <span className={r.atLimit ? "ai-usage-alert" : "muted"}>
              {r.atLimit ? `${r.atLimit} at limit` : r.running ? `${r.running} running` : "idle"}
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
      ))}
    </div>
  );
}
