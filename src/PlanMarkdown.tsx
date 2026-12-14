import { useEffect, useMemo, useRef, useState } from "react";
import type React from "react";
import type { PlanComment } from "./types";
import { findCommentMatch, openPlanComments } from "./planComments";

let mermaidInitDone = false;
let diagramCounter = 0;

async function loadMermaid() {
  const mod = await import("mermaid");
  const mermaid = mod.default;
  if (!mermaidInitDone) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: "base",
      themeVariables: {
        fontFamily: '"IBM Plex Sans", "Aptos", "Segoe UI", sans-serif',
        fontSize: "13px",
        primaryColor: "#FFFDFC",
        primaryTextColor: "#1F2328",
        primaryBorderColor: "#C8C0B4",
        lineColor: "#5C6570",
        secondaryColor: "#F1ECE4",
        tertiaryColor: "#F6F4EF",
      },
    });
    mermaidInitDone = true;
  }
  return mermaid;
}

interface PlanMarkdownProps {
  html: string;
  className?: string;
  onClick?: React.MouseEventHandler<HTMLDivElement>;
  comments?: PlanComment[];
  activeCommentId?: string | null;
  onHighlightClick?: (commentId: string) => void;
}

function unwrapHighlights(root: HTMLElement) {
  const marks = Array.from(root.querySelectorAll<HTMLElement>("mark.plan-highlight"));
  for (const m of marks) {
    const parent = m.parentNode;
    if (!parent) continue;
    while (m.firstChild) parent.insertBefore(m.firstChild, m);
    parent.removeChild(m);
    parent.normalize();
  }
}

function collectTextSegments(root: HTMLElement): { fullText: string; segments: Array<{ node: Text; start: number; end: number }> } {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || parent.closest(".md-mermaid")) return NodeFilter.FILTER_REJECT;
      return node.nodeValue ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  const segments: Array<{ node: Text; start: number; end: number }> = [];
  let fullText = "";
  let cur: Node | null;
  while ((cur = walker.nextNode())) {
    const t = cur as Text;
    const len = t.nodeValue?.length || 0;
    if (!len) continue;
    segments.push({ node: t, start: fullText.length, end: fullText.length + len });
    fullText += t.nodeValue || "";
  }
  return { fullText, segments };
}

/**
 * Renders pre-escaped Markdown HTML and lazily hydrates fenced `mermaid`
 * placeholders into SVG diagrams with a Full view lightbox, Source toggle,
 * inline comment highlights, and clean fallback to raw source if Mermaid parsing fails.
 */
export function PlanMarkdown({ html, className = "markdown-body", onClick, comments, activeCommentId, onHighlightClick }: PlanMarkdownProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const markup = useMemo(() => ({ __html: html }), [html]);
  const [expandedSvg, setExpandedSvg] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    if (!expandedSvg) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.stopPropagation();
        setExpandedSvg(null);
      } else if (ev.key === "+" || ev.key === "=") {
        setZoom((z) => Math.min(3, Math.round((z + 0.25) * 100) / 100));
      } else if (ev.key === "-") {
        setZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100));
      } else if (ev.key === "0") {
        setZoom(1);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [expandedSvg]);

  useEffect(() => {
    const root = hostRef.current;
    if (!root) return;
    const blocks = Array.from(root.querySelectorAll<HTMLElement>(".md-mermaid[data-mermaid]"));
    if (blocks.length === 0) return;

    let cancelled = false;

    (async () => {
      let mermaid: Awaited<ReturnType<typeof loadMermaid>>;
      try {
        mermaid = await loadMermaid();
      } catch {
        return; // Keep escaped <pre><code> fallback intact.
      }
      if (cancelled) return;

      for (const el of blocks) {
        if (cancelled) return;
        if (el.classList.contains("is-rendered")) continue;
        const source = el.getAttribute("data-mermaid") || "";
        if (!source.trim()) continue;

        const id = `jef-mmd-${++diagramCounter}`;
        try {
          const { svg } = await mermaid.render(id, source);
          if (cancelled) return;

          const head = document.createElement("div");
          head.className = "md-mermaid-head";

          const label = document.createElement("span");
          label.className = "md-mermaid-label";
          label.textContent = "Mermaid diagram";

          const actions = document.createElement("span");
          actions.className = "md-mermaid-actions";

          const expandBtn = document.createElement("button");
          expandBtn.type = "button";
          expandBtn.className = "ghost md-mermaid-toggle";
          expandBtn.title = "Open diagram in full view";
          expandBtn.textContent = "Full view";

          const toggle = document.createElement("button");
          toggle.type = "button";
          toggle.className = "ghost md-mermaid-toggle";
          toggle.textContent = "Source";

          actions.append(expandBtn, toggle);
          head.append(label, actions);

          const svgWrap = document.createElement("div");
          svgWrap.className = "md-mermaid-svg";
          svgWrap.title = "Click to open full view";
          svgWrap.innerHTML = svg;

          const pre = document.createElement("pre");
          pre.className = "md-mermaid-src";
          pre.hidden = true;
          const code = document.createElement("code");
          code.textContent = source;
          pre.append(code);

          const openFull = (ev: Event) => {
            ev.stopPropagation();
            setZoom(1);
            setExpandedSvg(svg);
          };

          expandBtn.addEventListener("click", openFull);
          svgWrap.addEventListener("click", openFull);

          toggle.addEventListener("click", (ev) => {
            ev.stopPropagation();
            const showSource = pre.hidden;
            pre.hidden = !showSource;
            svgWrap.hidden = showSource;
            expandBtn.hidden = showSource;
            toggle.textContent = showSource ? "Diagram" : "Source";
          });

          el.replaceChildren(head, svgWrap, pre);
          el.classList.add("is-rendered");
        } catch (err) {
          // Clean up any temporary error SVG Mermaid may attach to document.body.
          document.getElementById(`d${id}`)?.remove();
          document.getElementById(id)?.remove();
          if (cancelled) return;

          const note = document.createElement("div");
          note.className = "md-mermaid-error";
          const msg = err instanceof Error ? err.message : String(err);
          note.textContent = `Mermaid syntax error: ${msg.split("\n")[0]}`;
          if (!el.querySelector(".md-mermaid-error")) {
            el.prepend(note);
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [html]);

  useEffect(() => {
    const root = hostRef.current;
    if (!root) return;
    unwrapHighlights(root);
    const open = comments ? openPlanComments(comments) : [];
    if (open.length === 0) return;

    const { fullText, segments } = collectTextSegments(root);
    const matches: Array<{ id: string; start: number; end: number }> = [];
    for (const c of open) {
      const m = findCommentMatch(fullText, c);
      if (m) matches.push({ id: c.id, start: m.start, end: m.end });
    }
    // Sort and drop overlaps so DOM wrapping stays clean.
    matches.sort((a, b) => a.start - b.start);
    const clean: typeof matches = [];
    for (const m of matches) {
      const prev = clean[clean.length - 1];
      if (!prev || m.start >= prev.end) clean.push(m);
    }

    // Wrap matching text slices from right to left so earlier node offsets stay valid.
    for (let i = clean.length - 1; i >= 0; i--) {
      const m = clean[i];
      for (let s = segments.length - 1; s >= 0; s--) {
        const seg = segments[s];
        if (seg.end <= m.start || seg.start >= m.end) continue;
        const localStart = Math.max(0, m.start - seg.start);
        const localEnd = Math.min(seg.end - seg.start, m.end - seg.start);
        if (localEnd <= localStart) continue;
        let target = seg.node;
        if (localEnd < (target.nodeValue?.length || 0)) {
          target.splitText(localEnd);
        }
        if (localStart > 0) {
          target = target.splitText(localStart);
        }
        const mark = document.createElement("mark");
        mark.className = `plan-highlight${m.id === activeCommentId ? " active" : ""}`;
        mark.setAttribute("data-comment-id", m.id);
        mark.title = "View review comment";
        target.parentNode?.insertBefore(mark, target);
        mark.appendChild(target);
      }
    }
  }, [html, comments, activeCommentId]);

  useEffect(() => {
    if (!activeCommentId || !hostRef.current) return;
    const target = hostRef.current.querySelector<HTMLElement>(`mark.plan-highlight[data-comment-id="${CSS.escape(activeCommentId)}"]`);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [activeCommentId]);

  const handleClick: React.MouseEventHandler<HTMLDivElement> = (ev) => {
    const mark = (ev.target as HTMLElement | null)?.closest<HTMLElement>("mark.plan-highlight[data-comment-id]");
    if (mark && onHighlightClick) {
      const cid = mark.getAttribute("data-comment-id");
      if (cid) {
        ev.stopPropagation();
        onHighlightClick(cid);
        return;
      }
    }
    onClick?.(ev);
  };

  return (
    <>
      <div
        ref={hostRef}
        className={className}
        onClick={handleClick}
        dangerouslySetInnerHTML={markup}
      />
      {expandedSvg && (
        <div
          className="mermaid-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="Mermaid diagram full view"
          onClick={() => setExpandedSvg(null)}
        >
          <div className="mermaid-lightbox-head" onClick={(e) => e.stopPropagation()}>
            <span className="md-mermaid-label">Mermaid diagram · Full view</span>
            <span className="md-mermaid-actions">
              <button
                type="button"
                className="ghost md-mermaid-toggle"
                onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100))}
                title="Zoom out (-)"
              >
                -
              </button>
              <button
                type="button"
                className="ghost md-mermaid-toggle mono"
                onClick={() => setZoom(1)}
                title="Reset zoom (0)"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                className="ghost md-mermaid-toggle"
                onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.25) * 100) / 100))}
                title="Zoom in (+)"
              >
                +
              </button>
              <button
                type="button"
                className="ghost md-mermaid-toggle"
                onClick={() => setExpandedSvg(null)}
                title="Close (Esc)"
              >
                Close
              </button>
            </span>
          </div>
          <div className="mermaid-lightbox-body" onClick={(e) => e.stopPropagation()}>
            <div
              className="mermaid-lightbox-canvas"
              style={{ transform: `scale(${zoom})`, transformOrigin: "top center" }}
              dangerouslySetInnerHTML={{ __html: expandedSvg }}
            />
          </div>
        </div>
      )}
    </>
  );
}
