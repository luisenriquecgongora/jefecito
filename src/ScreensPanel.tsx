import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { TaskScreen } from "./types";
import { describeAttach, firstImageFile, formatBytes, groupScreens, pairRows, SCREEN_KINDS, ScreenKind } from "./screensState";

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/**
 * Newest before and newest after stacked on one stage: drag (or use the arrow keys on the slider)
 * to wipe between them and see exactly what changed.
 */
export function CompareSlider({ before, after }: { before: TaskScreen; after: TaskScreen }) {
  const [src, setSrc] = useState<{ before: string | null; after: string | null }>({ before: null, after: null });
  const [pos, setPos] = useState(50);
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    Promise.all([api.readTaskScreen(before.id).catch(() => null), api.readTaskScreen(after.id).catch(() => null)])
      .then(([b, a]) => { if (live) setSrc({ before: b, after: a }); });
    return () => { live = false; };
  }, [before.id, after.id]);
  if (!src.before || !src.after) return null;
  const moveTo = (clientX: number) => {
    const box = stage.current?.getBoundingClientRect();
    if (box && box.width > 0) setPos(Math.round(Math.min(100, Math.max(0, ((clientX - box.left) / box.width) * 100))));
  };
  return (
    <div className="screens-slider">
      <div className="section-title">Compare</div>
      <div
        ref={stage}
        className="screens-slider-stage"
        onPointerDown={e => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); moveTo(e.clientX); }}
        onPointerMove={e => { if (e.buttons & 1) moveTo(e.clientX); }}
        title="Drag left or right to wipe between Before and After"
      >
        <img src={src.before} alt={`Before: ${before.caption}`} draggable={false} />
        <img className="slider-after" src={src.after} alt={`After: ${after.caption}`} draggable={false} style={{ clipPath: `inset(0 0 0 ${pos}%)` }} />
        <div className="screens-slider-line" style={{ left: `${pos}%` }} />
      </div>
      <input type="range" min={0} max={100} value={pos} onChange={e => setPos(Number(e.target.value))} aria-label="Before / after position" />
      <div className="screens-slider-labels muted"><span>◀ Before{before.caption ? `: ${before.caption}` : ""}</span><span>After{after.caption ? `: ${after.caption}` : ""} ▶</span></div>
    </div>
  );
}

/** One screenshot: loads its image on demand and offers caption, kind and delete. */
function Shot({ shot, onOpen, onChanged }: { shot: TaskScreen; onOpen: (src: string, shot: TaskScreen) => void; onChanged: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(shot.caption);
  useEffect(() => {
    let live = true;
    api.readTaskScreen(shot.id).then(u => { if (live) setSrc(u); }).catch(() => { if (live) setSrc(null); });
    return () => { live = false; };
  }, [shot.id]);
  return (
    <figure className="shot">
      <button type="button" className="shot-img" onClick={() => src && onOpen(src, shot)} title="Open full size">
        {src ? <img src={src} alt={shot.caption || `${shot.kind} screenshot`} draggable={false} /> : <span className="muted">loading...</span>}
      </button>
      <figcaption>
        {editing ? (
          <form className="shot-caption-edit" onSubmit={e => { e.preventDefault(); api.updateTaskScreen(shot.id, shot.kind, draft).then(() => { setEditing(false); onChanged(); }); }}>
            <input autoFocus value={draft} onChange={e => setDraft(e.target.value)} placeholder="What does this show?" onKeyDown={e => { if (e.key === "Escape") { setEditing(false); setDraft(shot.caption); } }} />
            <button className="ghost" type="submit">Save</button>
          </form>
        ) : (
          <div className="shot-caption">{shot.caption || <span className="muted">No caption</span>}</div>
        )}
        <div className="muted shot-meta">
          {describeAttach(shot, new Date())} · {formatBytes(shot.bytes)}
        </div>
        <div className="shot-actions">
          <select value={shot.kind} onChange={e => api.updateTaskScreen(shot.id, e.target.value, shot.caption).then(onChanged)} title="Move to Before / After / Other">
            {SCREEN_KINDS.map(k => <option key={k.key} value={k.key}>{k.label}</option>)}
          </select>
          <button className="ghost" onClick={() => { setDraft(shot.caption); setEditing(true); }}>Caption</button>
          {confirmDelete
            ? <button className="ghost danger" onClick={() => api.deleteTaskScreen(shot.id).then(onChanged)}>Really delete?</button>
            : <button className="ghost" onClick={() => setConfirmDelete(true)}>Delete</button>}
        </div>
      </figcaption>
    </figure>
  );
}

/**
 * Screenshots of a ticket's UI: before and after the change side by side, plus any others.
 * Add with Ctrl+V (paste), drag and drop, the file picker, or `jefecito shot add` from an agent.
 */
export function ScreensPanel({ taskId, onCount }: { taskId: string; onCount: (n: number) => void }) {
  const [screens, setScreens] = useState<TaskScreen[]>([]);
  const [kind, setKind] = useState<ScreenKind>("after");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [viewer, setViewer] = useState<{ src: string; shot: TaskScreen } | null>(null);
  const countRef = useRef(onCount);
  countRef.current = onCount;

  const load = () => api.listTaskScreens(taskId)
    .then(s => { setScreens(s); countRef.current(s.length); })
    .catch(e => setError(String(e?.message || e)));
  useEffect(() => { setScreens([]); setError(""); load(); }, [taskId]); // eslint-disable-line

  const addData = async (file: File, source: "paste" | "drop") => {
    setBusy(true); setError("");
    try { await api.addTaskScreenData(taskId, await readAsDataUrl(file), kind, "", source); await load(); }
    catch (e: any) { setError(String(e?.message || e)); }
    finally { setBusy(false); }
  };
  const addFromPicker = async () => {
    setError("");
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const picked = await open({ multiple: true, title: "Add screenshots", filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "gif", "webp"] }] });
      const paths = picked === null ? [] : Array.isArray(picked) ? picked : [picked];
      if (!paths.length) return;
      setBusy(true);
      for (const p of paths) await api.addTaskScreenFile(taskId, String(p), kind, "", "file");
      await load();
    } catch (e: any) { setError(String(e?.message || e)); }
    finally { setBusy(false); }
  };

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      const file = e.clipboardData ? firstImageFile(e.clipboardData.items) : null;
      if (file) { e.preventDefault(); addData(file, "paste"); }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }); // re-bound each render so it sees the current kind

  useEffect(() => {
    if (!viewer) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setViewer(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [viewer]);

  const g = groupScreens(screens);
  const open = (src: string, shot: TaskScreen) => setViewer({ src, shot });

  return (
    <div
      className={`screens-panel ${dragging ? "dragging" : ""}`}
      onDragOver={e => { if (!e.dataTransfer?.types?.includes("Files")) return; e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={e => { if (!e.dataTransfer?.types?.includes("Files")) return; e.preventDefault(); setDragging(false); const f = firstImageFile(e.dataTransfer.items); if (f) addData(f, "drop"); }}
    >
      <div className="screens-toolbar">
        <span className="muted">Add as</span>
        <select value={kind} onChange={e => setKind(e.target.value as ScreenKind)}>
          {SCREEN_KINDS.map(k => <option key={k.key} value={k.key}>{k.label}</option>)}
        </select>
        <button className="ghost" onClick={addFromPicker} disabled={busy}>Add files...</button>
        <span className="muted screens-hint">or paste (Ctrl+V) / drop an image here</span>
        {busy && <span className="muted">saving...</span>}
      </div>
      {error && <div className="screens-error">{error}</div>}

      {screens.length === 0 && (
        <div className="muted screens-empty">
          No screenshots yet. For a UX change, add one <b>before</b> and one <b>after</b>. Agents can run
          <span className="mono"> jefecito shot add {taskId} shot.png --after --caption "..."</span>
        </div>
      )}

      {g.before.length > 0 && g.after.length > 0 && (
        <CompareSlider before={g.before[g.before.length - 1]} after={g.after[g.after.length - 1]} />
      )}

      {g.compare ? (
        <div className="screens-compare">
          <div className="screens-col-head">Before</div>
          <div className="screens-col-head">After</div>
          {pairRows(g).map(([b, a], i) => (
            <div className="screens-pair" key={i}>
              <div>{b && <Shot shot={b} onOpen={open} onChanged={load} />}</div>
              <div>{a && <Shot shot={a} onOpen={open} onChanged={load} />}</div>
            </div>
          ))}
        </div>
      ) : (
        [...g.before, ...g.after].length > 0 && (
          <div>
            <div className="section-title">{g.before.length ? "Before" : "After"}</div>
            <div className="screens-grid">{[...g.before, ...g.after].map(s => <Shot key={s.id} shot={s} onOpen={open} onChanged={load} />)}</div>
          </div>
        )
      )}

      {g.other.length > 0 && (
        <div>
          <div className="section-title">Other</div>
          <div className="screens-grid">{g.other.map(s => <Shot key={s.id} shot={s} onOpen={open} onChanged={load} />)}</div>
        </div>
      )}

      {viewer && (
        <div className="screens-viewer" onClick={() => setViewer(null)} title="Click or Esc to close">
          <img src={viewer.src} alt={viewer.shot.caption} draggable={false} />
          <div className="screens-viewer-caption">{viewer.shot.kind} · {viewer.shot.caption}</div>
        </div>
      )}
    </div>
  );
}
