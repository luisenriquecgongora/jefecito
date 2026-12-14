import { useEffect, useState } from "react";
import { api } from "./api";
import { CompareSlider } from "./ScreensPanel";
import { previewSlides, PreviewSlide, stepSlide } from "./screenPreview";
import { TaskScreen } from "./types";

function FullShot({ shot }: { shot: TaskScreen }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setSrc(null);
    api.readTaskScreen(shot.id).then(u => { if (live) setSrc(u); }).catch(() => {});
    return () => { live = false; };
  }, [shot.id]);
  return src ? <img className="screen-preview-img" src={src} alt={shot.caption} draggable={false} /> : <div className="muted screen-preview-loading">Loading…</div>;
}

function slideLabel(s: PreviewSlide): string {
  if (s.type === "compare") return "Before → after";
  return `${s.shot.kind}${s.shot.caption ? ` · ${s.shot.caption}` : ""}`;
}

/**
 * A ticket's screenshots large, over the board: opened from a card thumbnail. Starts on the
 * before/after compare slider when there is a pair; ← → step through every screenshot, Esc closes.
 */
export function ScreenPreview({ taskId, title, onClose, onOpenTab }: { taskId: string; title: string; onClose: () => void; onOpenTab: () => void }) {
  const [slides, setSlides] = useState<PreviewSlide[] | null>(null);
  const [index, setIndex] = useState(0);
  useEffect(() => {
    let live = true;
    api.listTaskScreens(taskId).then(list => { if (live) setSlides(previewSlides(list)); }).catch(() => { if (live) setSlides([]); });
    return () => { live = false; };
  }, [taskId]);
  const count = slides?.length ?? 0;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); }
      else if (e.key === "ArrowRight") setIndex(i => stepSlide(i, 1, count));
      else if (e.key === "ArrowLeft") setIndex(i => stepSlide(i, -1, count));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [count, onClose]);
  const slide = slides?.[index];
  return (
    <div className="screen-preview" onClick={onClose} role="dialog" aria-modal="true" aria-label={`Screenshots of ${taskId}`}>
      <div className="screen-preview-box" onClick={e => e.stopPropagation()}>
        <div className="screen-preview-head">
          <span className="mono muted">{taskId}</span>
          <strong className="screen-preview-title" title={title}>{title}</strong>
          {slide && <span className="muted">{slideLabel(slide)}</span>}
          <span className="screen-preview-spacer" />
          {count > 1 && <span className="muted">{index + 1} / {count}</span>}
          <button className="ghost" onClick={onOpenTab} title="Open the ticket on its Screens tab (add, caption or delete screenshots there)">Open Screens tab</button>
          <button className="ghost" onClick={onClose} title="Close (Esc)" aria-label="Close">✕</button>
        </div>
        <div className="screen-preview-body">
          {count > 1 && <button className="screen-preview-nav prev" onClick={() => setIndex(i => stepSlide(i, -1, count))} aria-label="Previous screenshot" title="Previous (←)">‹</button>}
          <div className="screen-preview-stage">
            {!slides && <div className="muted screen-preview-loading">Loading…</div>}
            {slides && !slide && <div className="muted screen-preview-loading">This ticket has no screenshots any more.</div>}
            {slide?.type === "compare" && <CompareSlider before={slide.before} after={slide.after} />}
            {slide?.type === "shot" && <FullShot shot={slide.shot} />}
          </div>
          {count > 1 && <button className="screen-preview-nav next" onClick={() => setIndex(i => stepSlide(i, 1, count))} aria-label="Next screenshot" title="Next (→)">›</button>}
        </div>
      </div>
    </div>
  );
}
