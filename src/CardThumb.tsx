import { useEffect, useState } from "react";
import { api } from "./api";
import { thumbSize } from "./screenThumbs";

/*
 * Small screenshot previews on board cards. The backend keeps the originals (~400 KB each), so the
 * first time a screenshot is shown here the window shrinks it on a canvas and saves the small copy
 * beside it (screens::save_thumb); after that cards only load the ~10 KB copy.
 */

const cache = new Map<string, Promise<string | null>>();
let running = 0;
const waiting: (() => void)[] = [];

/** At most two originals are read and shrunk at once, so opening a board stays smooth. */
async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= 2) await new Promise<void>(r => waiting.push(r));
  running++;
  try { return await work(); } finally { running--; waiting.shift()?.(); }
}

function shrink(src: string): Promise<string | null> {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const { width, height } = thumbSize(img.naturalWidth, img.naturalHeight);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return resolve(null);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, width, height);
      const webp = canvas.toDataURL("image/webp", 0.8);
      resolve(webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export function loadThumb(id: string): Promise<string | null> {
  let p = cache.get(id);
  if (!p) {
    p = (async () => {
      const saved = await api.readTaskScreenThumb(id).catch(() => null);
      if (saved) return saved;
      return slot(async () => {
        const full = await api.readTaskScreen(id).catch(() => null);
        if (!full) return null;
        const small = await shrink(full);
        if (small) api.saveTaskScreenThumb(id, small).catch(() => {});
        return small || full;
      });
    })();
    cache.set(id, p);
    p.then(v => { if (!v) cache.delete(id); });
  }
  return p;
}

function useThumb(id: string | null): string | null {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!id) { setSrc(null); return; }
    let live = true;
    loadThumb(id).then(v => { if (live) setSrc(v); });
    return () => { live = false; };
  }, [id]);
  return src;
}

/**
 * The card's picture on its right side. With a before, hovering the card fades between before and
 * after so the change is visible at a glance. Clicking opens the ticket's Screens tab.
 */
export function CardThumb({ main, before, onOpen }: { main: string; before: string | null; onOpen: () => void }) {
  const after = useThumb(main);
  const old = useThumb(before);
  if (!after) return <div className="card-thumb loading" aria-hidden />;
  const pair = !!old;
  return (
    <button
      type="button"
      className={`card-thumb ${pair ? "pair" : ""}`}
      onClick={e => { e.stopPropagation(); onOpen(); }}
      onMouseDown={e => e.stopPropagation()}
      draggable={false}
      title={pair ? "Before → after (hover the card to see the change) · click to see the screenshots large" : "Latest screenshot · click to see it large"}
    >
      {pair && <img className="card-thumb-before" src={old!} alt="" draggable={false} />}
      <img className="card-thumb-after" src={after} alt="" draggable={false} />
      {pair && <span className="card-thumb-badge">B→A</span>}
    </button>
  );
}
