import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api } from "./api";
import { Task } from "./types";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebglAddon } from "@xterm/addon-webgl";
import { chunksAfterSnapshot, defaultPromptMode, HARNESS_LAUNCHERS, lastHarness, launchKeystrokes, PROMPT_MODES, PromptMode, promptLaunchCommand, RESUME_LAUNCHERS, TERMINAL_OPTIONS, TerminalChunk, terminalWindowTitle } from "./terminalState";

type Status = "connecting" | "running" | "exited" | "error";

/**
 * The ticket's own shell, opened in its repo. Leaving the tab keeps the shell running;
 * coming back redraws its recent output.
 */
export function TerminalPanel({ task, onRunningChange, standalone = false, buildPrompt }: {
  task: Task;
  onRunningChange: (taskId: string, alive: boolean) => void;
  /** True in the ticket's own terminal window: no Expand / Own window buttons, fills the window. */
  standalone?: boolean;
  /** The ticket's prompt text for a mode (the same text as the ticket's Copy menu). */
  buildPrompt?: (mode: PromptMode) => string | Promise<string>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<Status>("connecting");
  const [info, setInfo] = useState<{ cwd: string; shell: string } | null>(null);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [promptMode, setPromptMode] = useState<PromptMode>(() => defaultPromptMode(task));
  const [promptFile, setPromptFile] = useState("");
  const [message, setMessage] = useState("");
  // One harness choice drives Start, Resume and Send; it defaults to the one this ticket last ran.
  const [harnessKey, setHarnessKey] = useState(() => {
    const last = lastHarness(localStorage, task.id);
    return HARNESS_LAUNCHERS.find(h => h.label === last)?.key || HARNESS_LAUNCHERS[0].key;
  });
  const [composerOpen, setComposerOpen] = useState(false);
  const loadPreset = async (mode: PromptMode) => {
    if (!buildPrompt) return;
    setPromptMode(mode);
    try { setMessage(await buildPrompt(mode)); } catch (e: any) { setError(String(e?.message || e)); }
  };
  const fitRef = useRef<FitAddon | null>(null);
  const runningChange = useRef(onRunningChange);
  runningChange.current = onRunningChange;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const taskId = task.id;
    const term = new Terminal(TERMINAL_OPTIONS);
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = "11";
    term.open(el);
    // GPU rendering like VS Code; falls back to the DOM renderer if WebGL is unavailable or lost.
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => webgl.dispose());
      term.loadAddon(webgl);
    } catch { /* DOM renderer */ }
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

  const launchWithMessage = async (harnessKey: string, text: string) => {
    if (!info) return;
    setError("");
    try {
      const path = await api.writeTicketPrompt(task.id, text);
      const command = promptLaunchCommand(harnessKey, info.shell, path);
      if (!command) return;
      setPromptFile(path);
      await api.terminalWrite(task.id, launchKeystrokes(command));
    } catch (e: any) {
      setError(String(e?.message || e));
    }
  };
  const harness = HARNESS_LAUNCHERS.find(h => h.key === harnessKey) || HARNESS_LAUNCHERS[0];
  const resume = RESUME_LAUNCHERS.find(r => r.harness === harness.label);
  const ready = status === "running";
  const launch = (command: string) => { api.terminalWrite(task.id, launchKeystrokes(command)).catch(e => setError(String(e?.message || e))); };
  const stop = async () => { await api.terminalClose(task.id).catch(() => false); };
  const restart = async () => {
    await api.terminalClose(task.id).catch(() => false);
    // Give the old shell a moment to exit so open() starts a new one instead of reattaching.
    setTimeout(() => setGeneration(g => g + 1), 300);
  };

  return (
    <div className={`terminal-panel ${expanded ? "expanded" : ""} ${standalone ? "standalone" : ""}`}>
      <div className="terminal-toolbar">
        <span className={`terminal-dot ${status}`} title={status} />
        <span className="mono muted terminal-cwd" title={info?.cwd}>{info ? `${info.shell} · ${info.cwd}` : status === "error" ? "not started" : "starting..."}</span>
        <span style={{ flex: 1 }} />
        {status === "running"
          ? <button className="ghost" onClick={stop} title="Stop this ticket's shell">Stop</button>
          : <button className="ghost" onClick={restart} title="Start a new shell">Restart</button>}
        {!standalone && (
          <>
            <button className="ghost" onClick={() => api.openTerminalWindow(task.id, terminalWindowTitle(task.id, task.title)).catch(e => setError(String(e?.message || e)))} title="Open this terminal in its own window (same shell; it keeps running here too)">Own window</button>
            <button className="ghost" onClick={() => setExpanded(v => !v)} title={expanded ? "Back to the side panel (Shift+Esc)" : "Fill the window"}>{expanded ? "Collapse" : "Expand"}</button>
          </>
        )}
      </div>
      <div className="terminal-toolbar terminal-prompt-row">
        <select value={harnessKey} onChange={e => setHarnessKey(e.target.value)} title="Harness used by Start, Resume and Send">
          {HARNESS_LAUNCHERS.map(h => <option key={h.key} value={h.key}>{h.label}</option>)}
        </select>
        <button className="ghost" disabled={!ready} onClick={() => launch(harness.command)} title={`Type "${harness.command}": a new session with no message`}>Start</button>
        {resume && (
          <span className="resume-group">
            <button className="ghost" disabled={!ready} onClick={() => launch(resume.last)} title={`Type "${resume.last}": continue the most recent ${harness.label} conversation in this folder (history is kept on disk, so a Jefecito restart does not lose it)`}>⟲ Resume</button>
            {resume.pick !== resume.last && <button className="ghost resume-pick" disabled={!ready} onClick={() => launch(resume.pick)} title={`Type "${resume.pick}": choose which conversation to reopen (use this when several tickets share the folder)`}>…</button>}
          </span>
        )}
        {buildPrompt && (
          <button className="ghost" onClick={() => { const open = !composerOpen; setComposerOpen(open); if (open && !message) loadPreset(promptMode); }} aria-expanded={composerOpen} title="Write or load a first message, then Send starts the harness with it">
            {composerOpen ? "▾" : "▸"} Message
          </button>
        )}
      </div>
      {buildPrompt && composerOpen && (
        <div className="terminal-composer">
          <div className="terminal-toolbar terminal-prompt-row">
            <span className="muted">Preset</span>
            <select value={promptMode} onChange={e => loadPreset(e.target.value as PromptMode)} title={PROMPT_MODES.find(m => m.key === promptMode)?.title}>
              {PROMPT_MODES.map(m => <option key={m.key} value={m.key} title={m.title}>{m.label}</option>)}
            </select>
            {promptFile && <span className="muted mono terminal-prompt-file" title={promptFile}>{promptFile.split(/[\\/]/).pop()}</span>}
            <span style={{ flex: 1 }} />
            <button
              className="primary"
              disabled={!ready || !message.trim()}
              onClick={() => launchWithMessage(harness.key, message)}
              title={`Start ${harness.label} with this message (Ctrl+Enter)`}
            >Send to {harness.label}</button>
          </div>
          <textarea
            className="mono terminal-message"
            rows={6}
            value={message}
            onChange={e => setMessage(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && ready && message.trim()) { e.preventDefault(); launchWithMessage(harness.key, message); } }}
            placeholder="Pick a preset or type what the harness should do first"
          />
        </div>
      )}
      {error && <div className="terminal-error">{error}</div>}
      <div className="terminal-host" ref={host} />
      <div className="muted terminal-hint">Runs in this ticket's repo with <span className="mono">JEFECITO_TASK_ID={task.id}</span>. Leaving the tab keeps it running.</div>
    </div>
  );
}
