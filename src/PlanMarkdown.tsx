import { useEffect, useMemo, useRef } from "react";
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
 * placeholders into SVG diagrams with a Diagram / Source toggle and a clean
 * fallback to raw source if Mermaid parsing fails.
 */
export function PlanMarkdown({ html, className = "markdown-body", onClick }: PlanMarkdownProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const markup = useMemo(() => ({ __html: html }), [html]);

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

          const toggle = document.createElement("button");
          toggle.type = "button";
          toggle.className = "ghost md-mermaid-toggle";
          toggle.textContent = "Source";

          head.append(label, toggle);

          const svgWrap = document.createElement("div");
          svgWrap.className = "md-mermaid-svg";
          svgWrap.innerHTML = svg;

          const pre = document.createElement("pre");
          pre.className = "md-mermaid-src";
          pre.hidden = true;
          const code = document.createElement("code");
          code.textContent = source;
          pre.append(code);

          toggle.addEventListener("click", (ev) => {
            ev.stopPropagation();
            const showSource = pre.hidden;
            pre.hidden = !showSource;
            svgWrap.hidden = showSource;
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
    <div
      ref={hostRef}
      className={className}
      onClick={onClick}
      dangerouslySetInnerHTML={markup}
    />
  );
}
