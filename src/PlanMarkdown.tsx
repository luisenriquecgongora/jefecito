import { useEffect, useMemo, useRef, useState } from "react";
import type React from "react";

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
}

/**
 * Renders pre-escaped Markdown HTML and lazily hydrates fenced `mermaid`
 * placeholders into SVG diagrams with a Full view lightbox, Source toggle,
 * and clean fallback to raw source if Mermaid parsing fails.
 */
export function PlanMarkdown({ html, className = "markdown-body", onClick }: PlanMarkdownProps) {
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

  return (
    <>
      <div
        ref={hostRef}
        className={className}
        onClick={onClick}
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
