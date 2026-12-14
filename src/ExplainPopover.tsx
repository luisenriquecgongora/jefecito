import { useEffect, useState } from "react";
import { api } from "./api";

interface ExplainPopoverProps {
  selection: string;
  context: string;
  taskTitle: string;
  localModels: string[];
  defaultModel?: string;
  onChangeDefaultModel?: (model: string) => void;
  onClose: () => void;
}

/**
 * Instant "What is this?" explanation dialog powered by Emiliano's fast local Ollama models
 * ($0 cloud cost, 1-2s latency). Can be triggered from highlighted text or right-click.
 */
export function ExplainPopover({
  selection,
  context,
  taskTitle,
  localModels,
  defaultModel = "",
  onChangeDefaultModel,
  onClose,
}: ExplainPopoverProps) {
  const [model, setModel] = useState(defaultModel || localModels[0] || "");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [answer, setAnswer] = useState<{ explanation: string; model: string; provider: string } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    setAnswer(null);
    api.explainSelection(selection, context, taskTitle, model || undefined)
      .then(res => {
        if (!alive) return;
        setAnswer(res);
        setLoading(false);
      })
      .catch((e: any) => {
        if (!alive) return;
        setError(String(e?.message || e || "Could not explain selection"));
        setLoading(false);
      });
    return () => { alive = false; };
  }, [selection, context, taskTitle, model]);

  const copyAnswer = async () => {
    if (!answer?.explanation) return;
    try {
      await navigator.clipboard.writeText(answer.explanation);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* ignore clipboard failure */ }
  };

  return (
    <div className="palette-overlay" style={{ zIndex: 95 }} onClick={onClose}>
      <div
        className="modal explain-modal"
        role="dialog"
        aria-modal="true"
        aria-label="What is this?"
        onClick={e => e.stopPropagation()}
      >
        <div className="explain-head">
          <strong style={{ fontSize: 13 }}>💡 What is this?</strong>
          <span className="pill" style={{ fontSize: 10 }}>
            {answer ? `${answer.provider} · ${answer.model}` : `Emiliano · ${model || "local"}`}
          </span>
          <span style={{ flex: 1 }} />
          {localModels.length > 0 && (
            <select
              value={model}
              onChange={e => {
                setModel(e.target.value);
                onChangeDefaultModel?.(e.target.value);
              }}
              title="Local Emiliano model for fast explanations"
              style={{ width: "auto", fontSize: 11, padding: "2px 6px" }}
            >
              {localModels.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          )}
          <button type="button" className="ghost" style={{ padding: "2px 8px" }} onClick={onClose} title="Close (Esc)">×</button>
        </div>

        <blockquote className="plan-comment-quote" style={{ margin: "0 0 10px" }}>
          “{selection.length > 240 ? `${selection.slice(0, 239)}…` : selection}”
        </blockquote>

        <div className="explain-body">
          {loading ? (
            <div className="muted" style={{ padding: "12px 0", fontSize: 12 }}>
              🤖 Asking Emiliano ({model || "local model"})…
            </div>
          ) : error ? (
            <div style={{ padding: 10, borderRadius: 6, border: "1px solid var(--red)", color: "var(--red)", fontSize: 12 }}>
              {error}
            </div>
          ) : (
            <div className="explain-text">{answer?.explanation}</div>
          )}
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 12, gap: 8 }}>
          <span className="muted" style={{ fontSize: 11 }}>Runs locally via Emiliano ($0 cloud quota)</span>
          <span style={{ display: "inline-flex", gap: 6 }}>
            {answer?.explanation && (
              <button type="button" className="ghost" style={{ fontSize: 11, padding: "4px 9px" }} onClick={copyAnswer}>
                {copied ? "Copied" : "Copy"}
              </button>
            )}
            <button type="button" className="primary" style={{ fontSize: 11, padding: "4px 10px" }} onClick={onClose}>
              Done
            </button>
          </span>
        </div>
      </div>
    </div>
  );
}
