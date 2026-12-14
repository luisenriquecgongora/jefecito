// A ticket's Board tab: a free canvas (Excalidraw) to draw, write, and drop
// screenshots and image assets on. Loaded lazily by App so the drawing code is
// only fetched when a Board tab is opened. Saved to the ticket's folder by
// src-tauri/src/boards.rs; the save logic lives in boardState.ts.

import { useCallback, useEffect, useRef, useState } from "react";
import { Excalidraw, MainMenu, convertToExcalidrawElements, exportToBlob, hashElementsVersion, serializeAsJSON } from "@excalidraw/excalidraw";
import type { AppState, BinaryFileData, BinaryFiles, ExcalidrawImperativeAPI, ExcalidrawInitialDataState } from "@excalidraw/excalidraw/types";
import "@excalidraw/excalidraw/index.css";
import { api } from "./api";
import { SAVE_DELAY_MS, SaveState, boardKey, contentBounds, needsSave, placeImages, saveLabel, screensToAdd } from "./boardState";

type Elements = Parameters<NonNullable<React.ComponentProps<typeof Excalidraw>["onChange"]>>[0];

function imageSize(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth || 320, height: img.naturalHeight || 240 });
    img.onerror = () => resolve({ width: 320, height: 240 });
    img.src = dataUrl;
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export default function BoardPanel({ taskId, theme = "light", onScreensChanged }: { taskId: string; theme?: "light" | "dark"; onScreensChanged?: () => void }) {
  const [initial, setInitial] = useState<ExcalidrawInitialDataState | null | undefined>(undefined);
  const [loadError, setLoadError] = useState("");
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const [busy, setBusy] = useState("");
  const [expanded, setExpanded] = useState(false);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const savedKey = useRef<string | null>(null);
  const latest = useRef<{ elements: Elements; appState: AppState; files: BinaryFiles } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  // A board that failed to load is never saved over: that would replace it with an empty one.
  const blocked = useRef(false);

  useEffect(() => {
    let alive = true;
    api.readTaskBoard(taskId)
      .then(json => {
        if (!alive) return;
        if (!json) { setInitial(null); return; }
        const data = JSON.parse(json);
        setInitial({ elements: data.elements || [], appState: { ...(data.appState || {}), collaborators: new Map() }, files: data.files || {}, scrollToContent: true });
      })
      .catch(e => { if (alive) { blocked.current = true; setLoadError(String(e?.message || e)); setInitial(null); } });
    return () => { alive = false; };
  }, [taskId]);

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const cur = latest.current;
    if (!cur || blocked.current) return;
    const key = boardKey(hashElementsVersion(cur.elements), Object.keys(cur.files));
    if (!needsSave(savedKey.current, key)) return;
    setSave({ kind: "saving" });
    try {
      await api.saveTaskBoard(taskId, serializeAsJSON(cur.elements, cur.appState, cur.files, "local"));
      savedKey.current = key;
      setSave({ kind: "saved", at: Date.now() });
    } catch (e: any) {
      setSave({ kind: "error", message: String(e?.message || e) });
    }
  }, [taskId]);

  // Save what is pending when the tab closes or another ticket is opened.
  useEffect(() => () => { void flush(); }, [flush]);

  const onChange = useCallback((elements: Elements, appState: AppState, files: BinaryFiles) => {
    latest.current = { elements, appState, files };
    const key = boardKey(hashElementsVersion(elements), Object.keys(files));
    if (savedKey.current === null) { savedKey.current = key; return; } // first call is the loaded board
    if (!needsSave(savedKey.current, key)) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { void flush(); }, SAVE_DELAY_MS);
  }, [flush]);

  async function addScreenshots() {
    const ex = apiRef.current;
    if (!ex) return;
    setBusy("Adding screenshots…");
    try {
      const todo = screensToAdd(await api.listTaskScreens(taskId), Object.keys(ex.getFiles()));
      if (!todo.length) { setBusy("All screenshots are already on the board"); window.setTimeout(() => setBusy(""), 2500); return; }
      const loaded: { id: string; dataUrl: string; mime: string; size: { width: number; height: number } }[] = [];
      for (const s of todo) {
        const dataUrl = await api.readTaskScreen(s.id);
        if (dataUrl) loaded.push({ id: s.id, dataUrl, mime: s.mime, size: await imageSize(dataUrl) });
      }
      ex.addFiles(loaded.map(l => ({ id: l.id, dataURL: l.dataUrl, mimeType: l.mime, created: Date.now() }) as unknown as BinaryFileData));
      const current = ex.getSceneElements().filter(e => !e.isDeleted);
      const boxes = placeImages(contentBounds(current), loaded.map(l => l.size));
      const added = convertToExcalidrawElements(loaded.map((l, i) => ({ type: "image", fileId: l.id, ...boxes[i] }) as any));
      ex.updateScene({ elements: [...ex.getSceneElements(), ...added] });
      ex.scrollToContent(added, { fitToContent: true, animate: true });
      setBusy("");
    } catch (e: any) {
      setBusy(`Could not add screenshots: ${String(e?.message || e)}`);
    }
  }

  async function snapshotToScreens() {
    const ex = apiRef.current;
    if (!ex) return;
    const elements = ex.getSceneElements().filter(e => !e.isDeleted);
    if (!elements.length) { setBusy("The board is empty"); window.setTimeout(() => setBusy(""), 2500); return; }
    setBusy("Saving a picture of the board…");
    try {
      const blob = await exportToBlob({ elements, appState: { ...ex.getAppState(), exportBackground: true }, files: ex.getFiles(), mimeType: "image/png", exportPadding: 24 });
      await api.addTaskScreenData(taskId, await blobToDataUrl(blob), "other", "Board snapshot");
      onScreensChanged?.();
      setBusy("Saved to the Screens tab");
      window.setTimeout(() => setBusy(""), 2500);
    } catch (e: any) {
      setBusy(`Could not save the picture: ${String(e?.message || e)}`);
    }
  }

  return (
    <div className={`board-panel ${expanded ? "expanded" : ""}`}>
      <div className="board-toolbar">
        <button type="button" onClick={addScreenshots} title="Put this ticket's screenshots on the board">Add screenshots</button>
        <button type="button" onClick={snapshotToScreens} title="Save a PNG of the board to this ticket's Screens tab">Save picture to Screens</button>
        <button type="button" onClick={() => setExpanded(x => !x)} title={expanded ? "Back to the ticket panel" : "Use the whole window"}>{expanded ? "Close full window" : "Full window"}</button>
        <span className={`board-status ${save.kind}`}>{busy || saveLabel(save)}</span>
      </div>
      {loadError ? <div className="board-error">Could not open the board: {loadError}. Changes here are not saved.</div> : null}
      <div className="board-canvas">
        {initial === undefined ? <div className="board-loading muted">Opening the board…</div> : (
          <Excalidraw
            initialData={initial}
            excalidrawAPI={a => { apiRef.current = a; }}
            onChange={onChange}
            theme={theme}
            UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, toggleTheme: false } }}
          >
            <MainMenu>
              <MainMenu.DefaultItems.SaveAsImage />
              <MainMenu.DefaultItems.Export />
              <MainMenu.DefaultItems.ClearCanvas />
              <MainMenu.DefaultItems.ChangeCanvasBackground />
            </MainMenu>
          </Excalidraw>
        )}
      </div>
      <div className="board-hint muted">Draw, write, and drop or paste images. Saved automatically with the ticket.</div>
    </div>
  );
}
