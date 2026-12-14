import { useEffect, useMemo, useRef, useState } from "react";
import type React from "react";
import { PlanMarkdown } from "./PlanMarkdown";
import { openPlanComments } from "./planComments";
import type { PlanComment, TaskPlan } from "./types";

interface PendingHighlight {
  quote: string;
  prefix: string;
  suffix: string;
  section: string;
  top: number;
  left: number;
}

interface PlanFullscreenModalProps {
  taskId: string;
  taskTitle: string;
  plan: TaskPlan;
  planHtml: string;
  comments: PlanComment[];
  terminalRunning: boolean;
  fmtDate: (iso?: string | null) => string;
  onPlanClick: React.MouseEventHandler<HTMLDivElement>;
  onEdit: () => void;
  onClose: () => void;
  onAddComment: (quote: string, prefix: string, suffix: string, section: string, body: string) => Promise<PlanComment | null>;
  onToggleStatus: (commentId: string, nextStatus: "open" | "resolved") => Promise<void>;
  onDeleteComment: (commentId: string) => Promise<void>;
  onSendToTerminal: () => Promise<void>;
  onCopyPrompt: () => Promise<void>;
  onExplain?: (quote: string, context: string) => void;
}

function nearestHeadingText(root: HTMLElement, node: Node): string {
  const headings = Array.from(root.querySelectorAll<HTMLElement>("h1, h2, h3, h4"));
  let last = "";
  for (const h of headings) {
    const rel = h.compareDocumentPosition(node);
    if (rel === 0 || (rel & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 || (rel & Node.DOCUMENT_POSITION_CONTAINED_BY) !== 0) {
      last = (h.textContent || "").trim();
    } else {
      break;
    }
  }
  return last;
}

function selectionContext(root: HTMLElement, range: Range): { quote: string; prefix: string; suffix: string; section: string } | null {
  const quote = range.toString().trim();
  if (quote.length < 2) return null;
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  if ((range.startContainer.parentElement || (range.startContainer as HTMLElement))?.closest?.(".md-mermaid")) return null;

  let prefix = "";
  let suffix = "";
  try {
    const before = document.createRange();
    before.selectNodeContents(root);
    before.setEnd(range.startContainer, range.startOffset);
    prefix = before.toString().slice(-32);

    const after = document.createRange();
    after.selectNodeContents(root);
    after.setStart(range.endContainer, range.endOffset);
    suffix = after.toString().slice(0, 32);
  } catch { /* fallback to empty context */ }

  return { quote, prefix, suffix, section: nearestHeadingText(root, range.startContainer) };
}

/**
 * Full-screen Plan review workspace: highlight any text in the Markdown plan to attach
 * persistent comments, review them in the right-hand rail, and send them directly to
 * the ticket's terminal so any coding harness can revise the plan.
 */
export function PlanFullscreenModal({
  taskId,
  taskTitle,
  plan,
  planHtml,
  comments,
  terminalRunning,
  fmtDate,
  onPlanClick,
  onEdit,
  onClose,
  onAddComment,
  onToggleStatus,
  onDeleteComment,
  onSendToTerminal,
  onCopyPrompt,
  onExplain,
}: PlanFullscreenModalProps) {
  const docWrapRef = useRef<HTMLDivElement>(null);
  const [showRail, setShowRail] = useState(true);
  const [filter, setFilter] = useState<"open" | "all">("open");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingHighlight | null>(null);
  const [draft, setDraft] = useState<{ quote: string; prefix: string; suffix: string; section: string } | null>(null);
  const [draftBody, setDraftBody] = useState("");
  const [saving, setSaving] = useState(false);

  const openList = useMemo(() => openPlanComments(comments), [comments]);
  const visibleComments = useMemo(
    () => (filter === "open" ? openList : comments),
    [filter, openList, comments],
  );

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        if (draft) {
          ev.stopPropagation();
          setDraft(null);
          setDraftBody("");
        } else if (pending) {
          ev.stopPropagation();
          setPending(null);
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [draft, pending]);

  const checkSelection = () => {
    const root = docWrapRef.current;
    if (!root) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setPending(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const ctx = selectionContext(root, range);
    if (!ctx) {
      setPending(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setPending(null);
      return;
    }
    setPending({
      ...ctx,
      top: Math.max(58, rect.top - 38),
      left: Math.min(window.innerWidth - 150, Math.max(16, rect.left + rect.width / 2 - 54)),
    });
  };

  const startCommentFromSelection = () => {
    if (!pending) return;
    setDraft({ quote: pending.quote, prefix: pending.prefix, suffix: pending.suffix, section: pending.section });
    setDraftBody("");
    setPending(null);
    setShowRail(true);
    window.getSelection()?.removeAllRanges();
  };

  const submitComment = async () => {
    if (!draft || !draftBody.trim() || saving) return;
    setSaving(true);
    try {
      const created = await onAddComment(draft.quote, draft.prefix, draft.suffix, draft.section, draftBody.trim());
      setDraft(null);
      setDraftBody("");
      if (created) setActiveId(created.id);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="plan-fullscreen" role="dialog" aria-modal="true" aria-label={`Plan for ${taskId}`}>
      <div className="plan-fullscreen-head">
        <div style={{ minWidth: 0 }}>
          <div className="mono muted" style={{ fontSize: 11 }}>{taskId} · Plan review</div>
          <div className="plan-fullscreen-title">{taskTitle}</div>
        </div>
        <span style={{ display: "flex", gap: 6, flexShrink: 0, alignItems: "center", flexWrap: "wrap" }}>
          {openList.length > 0 && (
            <>
              <button
                type="button"
                className="primary"
                style={{ fontSize: 12, padding: "4px 10px" }}
                onClick={() => void onSendToTerminal()}
                title={terminalRunning
                  ? "Send a review instruction straight to this ticket's running terminal"
                  : "Copy the review prompt and open the Terminal tab"}
              >
                {terminalRunning ? `Send ${openList.length} to terminal` : `Review in terminal (${openList.length})`}
              </button>
              <button
                type="button"
                className="ghost"
                style={{ fontSize: 12, padding: "4px 9px" }}
                onClick={() => void onCopyPrompt()}
                title="Copy all open comments as a Markdown review prompt"
              >
                Copy prompt
              </button>
            </>
          )}
          <button
            type="button"
            className="ghost"
            style={{ fontSize: 12, padding: "4px 9px" }}
            onClick={() => setShowRail(v => !v)}
            title="Show or hide the plan comments panel"
          >
            💬 {openList.length}
          </button>
          <button type="button" className="ghost" onClick={onEdit}>Edit</button>
          <button type="button" className="ghost" title="Close (Esc)" onClick={onClose} style={{ fontSize: 16, lineHeight: 1, padding: "4px 10px" }}>×</button>
        </span>
      </div>

      <div className={`plan-fullscreen-workspace ${showRail ? "with-rail" : ""}`}>
        <div
          className="plan-fullscreen-body"
          onMouseUp={checkSelection}
          onContextMenu={e => {
            if (!onExplain) return;
            const root = docWrapRef.current;
            const sel = window.getSelection();
            if (!root || !sel || sel.isCollapsed || sel.rangeCount === 0) return;
            const ctx = selectionContext(root, sel.getRangeAt(0));
            if (!ctx) return;
            e.preventDefault();
            setPending({
              ...ctx,
              top: Math.max(54, e.clientY - 40),
              left: Math.min(window.innerWidth - 260, Math.max(16, e.clientX)),
            });
          }}
          onScroll={() => pending && setPending(null)}
        >
          <div ref={docWrapRef} className="plan-fullscreen-doc-wrap">
            <PlanMarkdown
              className="markdown-body plan-fullscreen-doc"
              html={planHtml}
              onClick={onPlanClick}
              comments={comments}
              activeCommentId={activeId}
              onHighlightClick={(cid) => {
                setShowRail(true);
                setActiveId(cid);
              }}
            />
            <div className="muted" style={{ fontSize: 11, marginTop: 16 }}>
              Updated {fmtDate(plan.updatedAt)} by {plan.updatedBy || "?"}/{plan.updatedHarness || "?"} · Highlight any text to add a comment or ask “What is this?”
            </div>
          </div>
        </div>

        {showRail && (
          <aside className="plan-comments-rail" aria-label="Plan review comments">
            <div className="plan-comments-head">
              <span style={{ fontWeight: 600, fontSize: 12 }}>
                Comments <span className="mono muted">({openList.length} open)</span>
              </span>
              <span style={{ display: "inline-flex", gap: 4 }}>
                <button
                  type="button"
                  className={`preset-pill ${filter === "open" ? "active" : ""}`}
                  style={{ fontSize: 10, padding: "2px 7px" }}
                  onClick={() => setFilter("open")}
                >
                  Open
                </button>
                <button
                  type="button"
                  className={`preset-pill ${filter === "all" ? "active" : ""}`}
                  style={{ fontSize: 10, padding: "2px 7px" }}
                  onClick={() => setFilter("all")}
                >
                  All ({comments.length})
                </button>
              </span>
            </div>

            {draft && (
              <div className="plan-comment-composer">
                {draft.section && <div className="mono muted" style={{ fontSize: 10 }}>{draft.section}</div>}
                <blockquote className="plan-comment-quote">“{draft.quote}”</blockquote>
                <textarea
                  autoFocus
                  rows={3}
                  value={draftBody}
                  onChange={e => setDraftBody(e.target.value)}
                  onKeyDown={e => {
                    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                      e.preventDefault();
                      void submitComment();
                    }
                  }}
                  placeholder="Write your feedback or change request… (Ctrl+Enter to save)"
                />
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                  <button type="button" className="ghost" style={{ fontSize: 11, padding: "3px 8px" }} onClick={() => { setDraft(null); setDraftBody(""); }}>Cancel</button>
                  <button type="button" className="primary" style={{ fontSize: 11, padding: "3px 10px" }} disabled={saving || !draftBody.trim()} onClick={() => void submitComment()}>
                    {saving ? "Saving…" : "Add comment"}
                  </button>
                </div>
              </div>
            )}

            <div className="plan-comments-list">
              {visibleComments.length === 0 ? (
                <div className="muted" style={{ fontSize: 12, padding: "14px 10px", border: "1px dashed var(--border)", borderRadius: 6, textAlign: "center", lineHeight: 1.45 }}>
                  {filter === "open"
                    ? "No open comments. Highlight any text in the plan on the left to leave feedback for your agent."
                    : "No comments on this plan yet."}
                </div>
              ) : (
                visibleComments.map(c => {
                  const resolved = c.status === "resolved";
                  const active = c.id === activeId;
                  return (
                    <div
                      key={c.id}
                      className={`plan-comment-card ${active ? "active" : ""} ${resolved ? "resolved" : ""}`}
                      onClick={() => setActiveId(c.id)}
                    >
                      <div className="plan-comment-meta">
                        <span className="mono" style={{ fontSize: 10, color: "var(--muted)" }}>
                          {c.id}{c.section ? ` · ${c.section}` : ""}
                        </span>
                        <span className="mono muted" style={{ fontSize: 10 }}>{fmtDate(c.createdAt)}</span>
                      </div>
                      <blockquote className="plan-comment-quote">“{c.quote}”</blockquote>
                      <div className="plan-comment-body">{c.body}</div>
                      <div className="plan-comment-actions" onClick={e => e.stopPropagation()}>
                        <button
                          type="button"
                          className="ghost"
                          style={{ fontSize: 11, padding: "2px 7px" }}
                          onClick={() => void onToggleStatus(c.id, resolved ? "open" : "resolved")}
                        >
                          {resolved ? "Reopen" : "✓ Resolve"}
                        </button>
                        <button
                          type="button"
                          className="ghost"
                          style={{ fontSize: 11, padding: "2px 7px", color: "var(--red)" }}
                          onClick={() => void onDeleteComment(c.id)}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        )}
      </div>

      {pending && (
        <div
          className="plan-selection-popover-group"
          style={{ top: pending.top, left: pending.left }}
          onMouseDown={e => e.preventDefault()}
        >
          <button
            type="button"
            className="primary plan-selection-btn"
            onClick={startCommentFromSelection}
          >
            💬 + Comment
          </button>
          {onExplain && (
            <button
              type="button"
              className="ghost plan-selection-btn"
              onClick={() => {
                const p = pending;
                setPending(null);
                window.getSelection()?.removeAllRanges();
                onExplain(p.quote, `${p.prefix}${p.quote}${p.suffix}`);
              }}
              title="Ask Emiliano's fast local model to explain this highlight"
            >
              💡 What is this?
            </button>
          )}
        </div>
      )}
    </div>
  );
}
