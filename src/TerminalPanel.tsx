import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api } from "./api";
import { Task } from "./types";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebglAddon } from "@xterm/addon-webgl";
import { briefForOtherTicket, chunksAfterSnapshot, clipboardKey, createTerminalWriter, createWheelAccumulator, freeShell, handoffPrompt, handoffTarget, pasteHasText, defaultPromptMode, HARNESS_LAUNCHERS, lastHarness, launchKeystrokes, PROMPT_MODES, PromptMode, promptLaunchCommand, RESUME_LAUNCHERS, resumeCommand, startCommand, defaultHarnessKey, TERMINAL_OPTIONS, TerminalChunk, terminalWindowTitle, foldStoppedTerminal, wheelCellCoords, wheelReportSequence } from "./terminalState";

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
  const messageRef = useRef(message);
  messageRef.current = message;
  // One harness choice drives Start, Resume and Send; it defaults to the ticket's assigned harness or the one it last ran.
  const [harnessKey, setHarnessKey] = useState(() => defaultHarnessKey([], lastHarness(localStorage, task.id), task.preferredHarness));
  const [localModels, setLocalModels] = useState<string[]>([]);
  const [localModel, setLocalModel] = useState(() => task.preferredModel || "");
  const harnessPicked = useRef(false);
  const [resumeNote, setResumeNote] = useState("");
  // A stopped shell folds to one bar (foldStoppedTerminal); this unfolds its last output.
  const [showStoppedOutput, setShowStoppedOutput] = useState(false);
  const folded = foldStoppedTerminal(status, showStoppedOutput);
  useEffect(() => {
    let live = true;
    api.listLocalModels()
      .then(models => {
        if (!live) return;
        setLocalModels(models);
        setLocalModel(prev => prev || task.preferredModel || models[0] || "");
      })
      .catch(() => {});
    return () => { live = false; };
  }, [task.id, task.preferredModel]);
  // The ticket's assigned harness or recorded harness sessions decide which harness the dropdown starts on.
  useEffect(() => {
    let live = true;
    harnessPicked.current = false;
    setResumeNote("");
    // A message, prompt file or hand-off loaded for the previous ticket must not carry over.
    setMessage("");
    messageRef.current = "";
    setPromptFile("");
    setHandoffFromKey("");
    setError("");
    setLocalModel(prev => task.preferredModel || prev);
    api.harnessSessions(task.id)
      .then(list => {
        if (!live) return;
        if (!harnessPicked.current) setHarnessKey(defaultHarnessKey(list, lastHarness(localStorage, task.id), task.preferredHarness));
        // Earlier agent sessions on this ticket mean there is work to continue (unless a brief is already loaded).
        if (!messageRef.current) setPromptMode(defaultPromptMode(task, list.length));
      })
      .catch(() => {});
    return () => { live = false; };
  }, [task.id, task.preferredHarness]);
  const [composerOpen, setComposerOpen] = useState(false);
  // Hand-off: the harness that got stuck (for example at its usage limit) and whose conversation was loaded.
  const [handoffFromKey, setHandoffFromKey] = useState("");
  const loadHandoff = async () => {
    if (!buildPrompt || !info) return;
    const from = handoffFromKey || harnessKey;
    const fromLabel = HARNESS_LAUNCHERS.find(h => h.key === from)?.label || from;
    setError("");
    try {
      const saved = await api.harnessHandoff(task.id, from, info.cwd);
      const base = await buildPrompt("continuation");
      setHandoffFromKey(from);
      setPromptMode("continuation");
      setMessage(handoffPrompt(base, saved.path, fromLabel));
      harnessPicked.current = true;
      if (harnessKey === from) setHarnessKey(handoffTarget(from));
      setResumeNote(`${fromLabel} conversation ${saved.sessionId.slice(0, 8)}… saved for the hand-off: ${saved.turns} messages${saved.notes ? ` and ${saved.notes} plan file${saved.notes > 1 ? "s" : ""}` : ""}. Send stops ${fromLabel} first if it is still running.`);
    } catch (e: any) { setError(String(e?.message || e)); }
  };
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
    const writer = createTerminalWriter(data => api.terminalWrite(taskId, data));
    let mouseEncoding: "default" | "sgr" | "sgr_pixels" = "default";
    const decset = term.parser.registerCsiHandler({ prefix: "?", final: "h" }, params => {
      for (const p of params) {
        const code = Array.isArray(p) ? p[0] : p;
        if (code === 1006) mouseEncoding = "sgr";
        else if (code === 1016) mouseEncoding = "sgr_pixels";
      }
      return false;
    });
    const decrst = term.parser.registerCsiHandler({ prefix: "?", final: "l" }, params => {
      for (const p of params) {
        const code = Array.isArray(p) ? p[0] : p;
        if (code === 1006 || code === 1016) mouseEncoding = "default";
      }
      return false;
    });
    const ris = term.parser.registerEscHandler({ final: "c" }, () => {
      mouseEncoding = "default";
      return false;
    });

    // Paste and copy go through the browser, which hands xterm the text (see clipboardKey).
    term.attachCustomKeyEventHandler(e => clipboardKey(e, term.hasSelection()) === null);
    // Forward wheel events cleanly in mouse-capture / alt-screen TUIs (works around xterm.js 6.0.0's
    // consumeWheelEvent rounding sub-50px deltas to 0 and collapsing notched ticks to 1 step).
    const wheelAcc = createWheelAccumulator();
    term.attachCustomWheelEventHandler(ev => {
      const mouseMode = term.modes.mouseTrackingMode;
      const altScreen = term.buffer.active.type === "alternate";
      if (mouseMode === "none" && !altScreen) return true;
      if (mouseMode !== "none" && mouseEncoding === "sgr_pixels") return true;
      if (ev.deltaY === 0) return false;
      const screen = term.element?.querySelector(".xterm-screen") ?? term.element;
      const rect = screen?.getBoundingClientRect();
      const { col, row } = rect
        ? wheelCellCoords(ev.clientX, ev.clientY, rect, term.cols, term.rows)
        : { col: 1, row: 1 };
      const steps = wheelAcc.consume(ev.deltaY, ev.deltaMode, term.rows);
      const seq = wheelReportSequence({
        steps,
        col,
        row,
        mouseMode,
        sgrMouse: mouseEncoding === "sgr",
        altScreen,
        appCursor: term.modes.applicationCursorKeysMode,
        shiftKey: ev.shiftKey,
        altKey: ev.altKey,
        ctrlKey: ev.ctrlKey,
      });
      if (seq === null) return true;
      if (seq) writer.send(seq);
      ev.preventDefault();
      ev.stopPropagation();
      return false;
    });
    const onPaste = (e: ClipboardEvent) => {
      if (e.clipboardData && !pasteHasText(Array.from(e.clipboardData.types))) {
        e.preventDefault();
        e.stopPropagation();
        writer.send("\x16");
      }
    };
    // Capture phase on the outer element runs before xterm's own paste handler.
    term.element?.addEventListener("paste", onPaste, true);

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
      setShowStoppedOutput(false);
      runningChange.current(taskId, false);
    }).then(u => (disposed ? u() : unlisten.push(u)));

    const input = term.onData(data => { writer.send(data); });
    const binary = term.onBinary(data => { writer.send(data); });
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
      writer.dispose();
      observer.disconnect();
      decset.dispose();
      decrst.dispose();
      ris.dispose();
      input.dispose();
      binary.dispose();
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
    const others = briefForOtherTicket(text, task.id);
    if (others.length) {
      setError(`This message is about ${others.join(", ")}, not ${task.id}. Load this ticket's brief or edit the text, then Send again.`);
      return;
    }
    try {
      await toShellPrompt();
      const path = await api.writeTicketPrompt(task.id, text);
      const started = await api.harnessStart(task.id, harnessKey, info.cwd);
      const command = promptLaunchCommand(harnessKey, info.shell, path, started.sessionId, harnessKey === "emiliano" ? localModel : undefined);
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
  /** Start fresh, recording the start so Resume can find this conversation later. */
  /** Stops a harness still running in this terminal, so the launch line reaches the shell (see freeShell). */
  const toShellPrompt = async () => {
    const stopped = await freeShell(
      async () => (await api.terminalTails(1))[task.id]?.harness || null,
      keys => api.terminalWrite(task.id, keys),
    );
    if (stopped) setResumeNote(`Stopped ${stopped} first, so the command went to the shell and not into ${stopped}'s chat.`);
  };
  const startHarness = async () => {
    if (!info) return;
    setError("");
    try {
      await toShellPrompt();
      const started = await api.harnessStart(task.id, harness.key, info.cwd);
      const command = startCommand(harness.key, started.sessionId, harness.key === "emiliano" ? localModel : undefined);
      if (command) await api.terminalWrite(task.id, launchKeystrokes(command));
    } catch (e: any) { setError(String(e?.message || e)); }
  };
  /** Reopen this ticket's own conversation; fall back to the folder's most recent one. */
  const resumeHarness = async () => {
    if (!info) return;
    setError("");
    try {
      await toShellPrompt();
      const found = await api.harnessResume(task.id, harness.key, info.cwd);
      const command = resumeCommand(harness.key, found?.sessionId, found?.source, harness.key === "emiliano" ? localModel : undefined);
      if (!command) return;
      if (found?.sessionId) await api.harnessStart(task.id, harness.key, info.cwd, found.sessionId);
      setResumeNote(found?.sessionId
        ? found.source === "unused"
          ? `${harness.label} conversation ${found.sessionId.slice(0, 8)}… was opened but never used, so there is nothing to resume: starting it fresh under the same id`
          : `${harness.label} conversation ${found.sessionId.slice(0, 8)}… (${found.source === "guess" ? "best match: the one that mentions this ticket most" : "this ticket's own"})`
        : `No ${harness.label} conversation on record for this ticket: continuing the folder's most recent one`);
      await api.terminalWrite(task.id, launchKeystrokes(command));
    } catch (e: any) { setError(String(e?.message || e)); }
  };
  const launch = async (command: string) => {
    setError("");
    try {
      await toShellPrompt();
      await api.terminalWrite(task.id, launchKeystrokes(command));
    } catch (e: any) { setError(String(e?.message || e)); }
  };
  const stop = async () => { await api.terminalClose(task.id).catch(() => false); };
  const restart = async () => {
    await api.terminalClose(task.id).catch(() => false);
    // Give the old shell a moment to exit so open() starts a new one instead of reattaching.
    setTimeout(() => setGeneration(g => g + 1), 300);
  };

  return (
    <div className={`terminal-panel ${expanded ? "expanded" : ""} ${standalone ? "standalone" : ""} ${folded ? "folded" : ""}`}>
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
        <select value={harnessKey} onChange={e => { harnessPicked.current = true; setHarnessKey(e.target.value); }} title="Harness used by Start, Resume and Send">
          {HARNESS_LAUNCHERS.map(h => <option key={h.key} value={h.key}>{h.label}</option>)}
        </select>
        {harnessKey === "emiliano" && (
          <select
            value={localModel}
            onChange={e => setLocalModel(e.target.value)}
            title="Local Ollama model managed by Emiliano"
            style={{ maxWidth: 165 }}
          >
            {localModels.length === 0 && !localModel && <option value="">Emiliano default model</option>}
            {localModel && !localModels.includes(localModel) && <option value={localModel}>{localModel}</option>}
            {localModels.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
        )}
        <button className="ghost" disabled={!ready} onClick={startHarness} title={`Start a new ${harness.label} session with no message (Jefecito records it so Resume can reopen it)`}>Start</button>
        {resume && (
          <span className="resume-group">
            <button className="ghost" disabled={!ready} onClick={resumeHarness} title={`Reopen this ticket's own ${harness.label} conversation (by its id when recorded or found; otherwise the folder's most recent). History is kept on disk, so a Jefecito restart does not lose it.`}>⟲ Resume</button>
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
            <span className="handoff-group" title="When a harness is stuck (for example at its usage limit): save its conversation and load a message that hands the ticket to the harness chosen above">
              <span className="muted">Hand off from</span>
              <select value={handoffFromKey || harnessKey} onChange={e => setHandoffFromKey(e.target.value)}>
                {HARNESS_LAUNCHERS.map(h => <option key={h.key} value={h.key}>{h.label}</option>)}
              </select>
              <button className="ghost" disabled={!info} onClick={loadHandoff}>Load</button>
            </span>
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
      {status === "exited" && (
        <div className="terminal-toolbar terminal-stopped">
          <span className="muted">Terminal stopped. Restart it from the bar above.</span>
          <button className="ghost" onClick={() => setShowStoppedOutput(v => !v)} aria-expanded={showStoppedOutput}>
            {showStoppedOutput ? "Hide output" : "Show last output"}
          </button>
        </div>
      )}
      {resumeNote && <div className="terminal-note muted">{resumeNote}</div>}
      {error && <div className="terminal-error">{error}</div>}
      <div className="terminal-host" ref={host} />
      <div className="muted terminal-hint">Runs in this ticket's repo with <span className="mono">JEFECITO_TASK_ID={task.id}</span>. Leaving the tab keeps it running.</div>
    </div>
  );
}
