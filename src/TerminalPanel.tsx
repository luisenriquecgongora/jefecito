import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api } from "./api";
import { Task } from "./types";
import { chunksAfterSnapshot, HARNESS_LAUNCHERS, launchKeystrokes, TerminalChunk } from "./terminalState";

type Status = "connecting" | "running" | "exited" | "error";

/**
 * The ticket's own shell, opened in its repo. Leaving the tab keeps the shell running;
 * coming back redraws its recent output.
 */
export function TerminalPanel({ task, onRunningChange }: { task: Task; onRunningChange: (taskId: string, alive: boolean) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<Status>("connecting");
  const [info, setInfo] = useState<{ cwd: string; shell: string } | null>(null);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [generation, setGeneration] = useState(0);
  const fitRef = useRef<FitAddon | null>(null);
  const runningChange = useRef(onRunningChange);
  runningChange.current = onRunningChange;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const taskId = task.id;
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: '"JetBrains Mono", "IBM Plex Mono", Consolas, monospace',
      fontSize: 12,
      scrollback: 5000,
      theme: { background: "#1F2328", foreground: "#E6E1D8", cursor: "#C2410C", selectionBackground: "#5A4A3A" },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    fitRef.current = fit;
    try { fit.fit(); } catch { /* not laid out yet */ }

    let disposed = false;
    let snapshotEnd: number | null = null;
    const pending: TerminalChunk[] = [];
    const unlisten: Array<() => void> = [];

    listen<TerminalChunk>("terminal-output", e => {
      if (e.payload.taskId !== taskId) return;
      if (snapshotEnd === null) pending.push(e.payload);
      else term.write(e.payload.data);
    }).then(u => (disposed ? u() : unlisten.push(u)));
    listen<{ taskId: string; code: number | null }>("terminal-exit", e => {
      if (e.payload.taskId !== taskId) return;
      term.write(`\r\n\x1b[2m[shell exited${e.payload.code === null ? "" : ` with code ${e.payload.code}`}]\x1b[0m\r\n`);
      setStatus("exited");
      runningChange.current(taskId, false);
    }).then(u => (disposed ? u() : unlisten.push(u)));

    const input = term.onData(data => { api.terminalWrite(taskId, data).catch(() => { /* shell gone; exit event explains */ }); });
    const resized = term.onResize(({ cols, rows }) => { api.terminalResize(taskId, cols, rows).catch(() => {}); });

    setStatus("connecting");
    setError("");
    api.terminalOpen(taskId, term.cols, term.rows)
      .then(snap => {
        if (disposed) return;
        if (snap.data) term.write(snap.data);
        for (const c of chunksAfterSnapshot(taskId, snap.end, pending)) term.write(c.data);
        snapshotEnd = snap.end;
        setInfo({ cwd: snap.cwd, shell: snap.shell });
        setStatus("running");
        runningChange.current(taskId, true);
        term.focus();
      })
      .catch(e => {
        if (disposed) return;
        setStatus("error");
        setError(String(e?.message || e));
      });

    const observer = new ResizeObserver(() => { try { fit.fit(); } catch { /* hidden */ } });
    observer.observe(el);

    return () => {
      disposed = true;
      observer.disconnect();
      input.dispose();
      resized.dispose();
      unlisten.forEach(u => u());
      fitRef.current = null;
      term.dispose();
    };
  }, [task.id, generation]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && e.shiftKey) setExpanded(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  const launch = (command: string) => { api.terminalWrite(task.id, launchKeystrokes(command)).catch(e => setError(String(e?.message || e))); };
  const stop = async () => { await api.terminalClose(task.id).catch(() => false); };
  const restart = async () => {
    await api.terminalClose(task.id).catch(() => false);
    // Give the old shell a moment to exit so open() starts a new one instead of reattaching.
    setTimeout(() => setGeneration(g => g + 1), 300);
  };

  return (
    <div className={`terminal-panel ${expanded ? "expanded" : ""}`}>
      <div className="terminal-toolbar">
        <span className={`terminal-dot ${status}`} title={status} />
        <span className="mono muted terminal-cwd" title={info?.cwd}>{info ? `${info.shell} · ${info.cwd}` : status === "error" ? "not started" : "starting..."}</span>
        <span style={{ flex: 1 }} />
        {HARNESS_LAUNCHERS.map(h => (
          <button key={h.key} className="ghost" disabled={status !== "running"} onClick={() => launch(h.command)} title={`Type "${h.command}" in this terminal`}>{h.label}</button>
        ))}
        {status === "running"
          ? <button className="ghost" onClick={stop} title="Stop this ticket's shell">Stop</button>
          : <button className="ghost" onClick={restart} title="Start a new shell">Restart</button>}
        <button className="ghost" onClick={() => setExpanded(v => !v)} title={expanded ? "Back to the side panel (Shift+Esc)" : "Fill the window"}>{expanded ? "Collapse" : "Expand"}</button>
      </div>
      {error && <div className="terminal-error">{error}</div>}
      <div className="terminal-host" ref={host} />
      <div className="muted terminal-hint">Runs in this ticket's repo with <span className="mono">JEFECITO_TASK_ID={task.id}</span>. Leaving the tab keeps it running.</div>
    </div>
  );
}
