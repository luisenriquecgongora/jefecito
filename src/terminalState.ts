/** Pure helpers for the ticket Terminal tab (kept apart from the xterm component so they can be tested). */

/** A chunk of shell output as the backend sends it: `offset` is where it starts in the stream. */
export interface TerminalChunk {
  taskId: string;
  offset: number;
  data: string;
}

/**
 * Output that arrived while the snapshot was loading, minus what the snapshot already holds.
 * The backend appends and counts each chunk under one lock, so a chunk that starts before
 * `end` is wholly inside the snapshot.
 */
export function chunksAfterSnapshot(taskId: string, end: number, pending: TerminalChunk[]): TerminalChunk[] {
  return pending.filter(c => c.taskId === taskId && c.offset >= end).sort((a, b) => a.offset - b.offset);
}

/** Harnesses offered as one-click launchers; `command` is typed into the shell. */
export interface HarnessLauncher {
  key: string;
  label: string;
  command: string;
}

export const HARNESS_LAUNCHERS: HarnessLauncher[] = [
  { key: "claude", label: "Claude", command: "claude" },
  { key: "agy", label: "Antigravity", command: "agy --mode auto" },
  { key: "codex", label: "Codex", command: "codex" },
  { key: "opencode", label: "OpenCode", command: "opencode" },
  { key: "emiliano", label: "Emiliano (Local)", command: "emiliano chat --policy local --provider ollama" },
  { key: "grok", label: "Grok", command: "grok" },
];

/** The keystrokes that run `command` in the shell (Enter is a carriage return in a terminal). */
export function launchKeystrokes(command: string): string {
  return command.trim() + "\r";
}

/** Adds or drops a ticket from the set of tickets with a running shell. */
export function withRunning(running: string[], taskId: string, alive: boolean): string[] {
  const rest = running.filter(id => id !== taskId);
  return alive ? [...rest, taskId] : rest;
}

/** The ticket a stand-alone terminal window shows, from its label `terminal-<ticket id>`; null for other windows. */
export function taskIdFromWindowLabel(label: string | null | undefined): string | null {
  const m = /^terminal-(.+)$/.exec(label || "");
  return m ? m[1] : null;
}

/** Title of a ticket's terminal window. */
export function terminalWindowTitle(taskId: string, title: string): string {
  const t = title.trim();
  return `${taskId}${t ? ` · ${t.length > 60 ? t.slice(0, 57) + "..." : t}` : ""} · Terminal`;
}

/** Which preset fills the terminal's message box: the Copy menu texts, plus a verification brief. */
export type PromptMode = "prompt" | "continuation" | "coordinator" | "verify";

export const PROMPT_MODES: { key: PromptMode; label: string; title: string }[] = [
  { key: "prompt", label: "Fresh", title: "Ticket facts plus agent instructions: for a ticket nobody has worked on yet" },
  { key: "continuation", label: "Continue", title: "Resume brief with latest updates and commits: for a ticket already in progress" },
  { key: "coordinator", label: "Coordinator", title: "Full procedure with claim/note/done commands and the event log: for long-running agents" },
  { key: "verify", label: "Verify", title: "Check the ticket's work against its acceptance criteria and report gaps, without new features" },
];

/** A brief that asks an agent to verify a ticket's work rather than build more. */
export function verificationPrompt(ticketFacts: string, taskId: string): string {
  return [
    ticketFacts.trim(),
    "",
    "## Verification task",
    `Verify the work done for ${taskId}; do not add new features.`,
    "1. Read the latest commits on the ticket branch and the diff against the base branch.",
    "2. Check every Acceptance Criteria item and say pass / fail with evidence (file:line, test, command output).",
    "3. Run the project's verification and tests; report the exact results.",
    "4. Look for regressions, missing tests, edge cases and docs that were not updated.",
    "5. Fix only small, clear defects you find; list anything larger as a gap.",
    `6. Record the outcome: jefecito note ${taskId} --append --note "verification: <pass/fail summary + evidence>"`,
    `   If it all passes: jefecito review ${taskId} --note "verified: <summary>"`,
    `   If not: jefecito block ${taskId} --note "verification gaps: <list>"`,
  ].join("\n");
}

/** The preset text for a mode, given the ticket's Copy-menu formatter. */
export function presetPrompt(mode: PromptMode, format: (m: "ref" | "prompt" | "continuation" | "coordinator") => string, taskId: string): string {
  return mode === "verify" ? verificationPrompt(format("ref"), taskId) : format(mode);
}

/** A ticket started at least this long after it was created was picked up later, not born in progress. */
const STARTED_LATER_MS = 60_000;

/**
 * "Continue" only when someone has actually worked on the ticket: an agent session ran on it,
 * a step is done, it was started some time after it was created, or a note leaves a resume point.
 * A ticket created already in progress (for example to carry over uncommitted work found elsewhere)
 * with only background notes has nothing to resume yet, so it starts fresh.
 */
export function defaultPromptMode(
  t: { startedAt?: string | null; createdAt?: string; notes?: string; stepDone?: number },
  sessionCount = 0,
): PromptMode {
  if (sessionCount > 0 || (t.stepDone ?? 0) > 0) return "continuation";
  if (/resume point/i.test(t.notes || "")) return "continuation";
  const started = t.startedAt ? Date.parse(t.startedAt) : NaN;
  const created = t.createdAt ? Date.parse(t.createdAt) : NaN;
  if (Number.isFinite(started) && (!Number.isFinite(created) || started - created >= STARTED_LATER_MS)) return "continuation";
  return "prompt";
}

/** `text` as one argument for the given shell (PowerShell, cmd or a Unix shell). */
export function quoteForShell(text: string, shell: string): string {
  const sh = shell.toLowerCase();
  if (sh.includes("powershell") || sh.includes("pwsh")) return "'" + text.replace(/'/g, "''") + "'";
  if (sh.includes("cmd")) return '"' + text.replace(/"/g, '""') + '"';
  return "'" + text.replace(/'/g, "'\\''") + "'";
}

/**
 * The short instruction a harness is started with. The prompt itself sits in a file: long,
 * multi-line text full of quotes does not survive a command line (Windows PowerShell 5.1
 * mangles embedded double quotes passed to programs), but every harness can read a file.
 */
export function promptInstruction(path: string): string {
  return `Read the Jefecito ticket brief in the file ${path} and work on that ticket, following the brief exactly.`;
}

/** How each harness starts an interactive session with a first prompt (from their --help). */
const WITH_PROMPT: Record<string, (arg: string, model?: string | null) => string> = {
  claude: arg => `claude ${arg}`,
  codex: arg => `codex ${arg}`,
  agy: arg => `agy --mode auto -i ${arg}`,
  opencode: arg => `opencode --prompt ${arg}`,
  emiliano: (arg, model) => {
    const m = safeModelName(model);
    return m ? `emiliano run ${arg} --policy local --provider ollama --model ${m}` : `emiliano run ${arg} --policy local --provider ollama`;
  },
  grok: arg => `grok ${arg}`,
};

function safeModelName(model?: string | null): string {
  const m = (model || "").trim();
  return /^[A-Za-z0-9._:/-]+$/.test(m) ? m : "";
}

export function promptLaunchCommand(harnessKey: string, shell: string, path: string, sessionId?: string, model?: string | null): string | null {
  const build = WITH_PROMPT[harnessKey];
  if (!build) return null;
  const command = build(quoteForShell(promptInstruction(path), shell), model);
  return harnessKey === "claude" && sessionId ? command.replace(/^claude /, `claude --session-id ${sessionId} `) : command;
}

/** A harness conversation Jefecito tied to a ticket (see src-tauri/src/sessions.rs). */
export interface HarnessSession {
  taskId: string;
  harness: string;
  sessionId: string;
  cwd: string;
  startedAt: string;
  updatedAt: string;
  /** launched (id chosen by Jefecito), found (matched after the start), guess, or unused (never saved by Claude). */
  source: string;
}

/** The plain start command; Claude gets the session id Jefecito chose, Emiliano (Local) gets its model flag. */
export function startCommand(harnessKey: string, sessionId?: string, model?: string | null): string | null {
  if (harnessKey === "emiliano" || harnessKey === "local") {
    const m = safeModelName(model);
    return m ? `emiliano chat --policy local --provider ollama --model ${m}` : "emiliano chat --policy local --provider ollama";
  }
  const base = HARNESS_LAUNCHERS.find(h => h.key === harnessKey)?.command;
  if (!base) return null;
  return harnessKey === "claude" && sessionId ? `claude --session-id ${sessionId}` : base;
}

/**
 * Reopens the ticket's own conversation when its id is known, else the most recent in the folder.
 * A Claude session marked `unused` (launched but never saved by Claude, see sessions.rs
 * mark_unused) cannot be resumed, so it is started fresh under the same id.
 */
export function resumeCommand(harnessKey: string, sessionId?: string | null, source?: string, model?: string | null): string | null {
  const id = (sessionId || "").trim();
  const safe = /^[A-Za-z0-9._-]+$/.test(id) ? id : "";
  switch (harnessKey) {
    case "claude": return safe ? (source === "unused" ? `claude --session-id ${safe}` : `claude --resume ${safe}`) : "claude --continue";
    case "codex": return safe ? `codex resume ${safe}` : "codex resume --last";
    case "agy": return safe ? `agy --mode auto --conversation ${safe}` : "agy --mode auto --continue";
    case "opencode": return safe ? `opencode --session ${safe}` : "opencode --continue";
    case "emiliano":
    case "local": {
      const m = safeModelName(model);
      return m ? `emiliano chat --policy local --provider ollama --model ${m}` : "emiliano chat --policy local --provider ollama";
    }
    case "grok": return safe ? `grok --resume ${safe}` : "grok --continue";
    default: return null;
  }
}

/** The harness the dropdown starts on: ticket's assigned harness, else latest recorded session, else last seen, else Claude. */
export function defaultHarnessKey(sessions: HarnessSession[], lastSeenLabel: string | null, preferredHarness?: string | null): string {
  const rawPref = (preferredHarness || "").trim().toLowerCase();
  const pref = rawPref === "local" || rawPref === "ollama" ? "emiliano" : rawPref;
  if (pref && HARNESS_LAUNCHERS.some(h => h.key === pref)) return pref;
  const recorded = sessions.find(s => HARNESS_LAUNCHERS.some(h => h.key === s.harness));
  if (recorded) return recorded.harness;
  return HARNESS_LAUNCHERS.find(h => h.label === lastSeenLabel)?.key || HARNESS_LAUNCHERS[0].key;
}

/** Choices for a board's "terminal preview on cards" setting. */
export const PREVIEW_LINE_CHOICES = [0, 1, 2, 3, 4, 5, 6, 8, 10, 12];

/** What a ticket's terminal is doing, as the backend reads it every couple of seconds. */
export type TerminalState = "working" | "waiting" | "plan" | "limit" | "idle";

export interface TerminalTail {
  lines: string[];
  state: TerminalState;
  quietSecs: number;
  /** Claude, Codex, Antigravity... when one runs under the ticket's shell. */
  harness: string | null;
  /** Active child command or live tool action (e.g. "cargo test", "Running npm build"), if any. */
  activity?: string | null;
}

/** True when two snapshots look the same on the board (quiet time alone does not re-render). */
export function sameTails(a: Record<string, TerminalTail>, b: Record<string, TerminalTail>): boolean {
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every(k => {
    const x = a[k], y = b[k];
    return !!y && x.state === y.state && x.harness === y.harness
      && (x.activity ?? null) === (y.activity ?? null)
      && x.lines.length === y.lines.length && x.lines.every((line, i) => line === y.lines[i]);
  });
}

/** Badge text, colour class and tooltip for a terminal's live status. */
export function liveStatus(t: TerminalTail): { label: string; tone: TerminalState; title: string } {
  const who = t.harness || "Shell";
  const label = {
    working: `${who} · working`,
    waiting: `${who} · needs you`,
    plan: `${who} · plan ready`,
    limit: `${who} · limit reached`,
    idle: t.harness ? `${who} · idle` : "Shell open",
  }[t.state];
  const title = {
    working: "Printing output right now",
    waiting: "Stopped on a question or confirmation: open the terminal to answer",
    plan: "Proposed a plan and is waiting for approval: open the terminal to review it",
    limit: "Stopped at a usage or rate limit: hand the ticket to another harness from the terminal's Message box",
    idle: t.harness ? "Running but quiet, with no question showing" : "Shell is open; no harness is running",
  }[t.state];
  return { label, tone: t.state, title };
}

/** Counts for the board header: how many tickets' terminals need you, have a plan, or are working. */
export function attentionSummary(tails: Record<string, TerminalTail>, taskIds: Iterable<string>): Record<TerminalState, number> {
  const out: Record<TerminalState, number> = { working: 0, waiting: 0, plan: 0, limit: 0, idle: 0 };
  for (const id of taskIds) {
    const t = tails[id];
    if (t) out[t.state] += 1;
  }
  return out;
}

/** Commands that reopen a harness's previous conversation in the ticket's folder (from each CLI's --help). */
export const RESUME_LAUNCHERS: { harness: string; last: string; pick: string }[] = [
  { harness: "Claude", last: "claude --continue", pick: "claude --resume" },
  { harness: "Codex", last: "codex resume --last", pick: "codex resume" },
  { harness: "Antigravity", last: "agy --mode auto --continue", pick: "agy --mode auto --continue" },
  // OpenCode lists its sessions inside the app (/sessions), so there is no picker to type.
  { harness: "OpenCode", last: "opencode --continue", pick: "opencode --continue" },
  { harness: "Emiliano (Local)", last: "emiliano chat --policy local --provider ollama", pick: "emiliano chat --policy local --provider ollama" },
  { harness: "Grok", last: "grok --continue", pick: "grok --continue" },
];

const LAST_HARNESS_KEY = "jefecito.lastHarness";

/** Remembers the harness each ticket last ran, so it can be resumed after Jefecito restarts. */
export function rememberHarness(store: Pick<Storage, "getItem" | "setItem">, tails: Record<string, { harness: string | null }>): void {
  let saved: Record<string, string> = {};
  try { saved = JSON.parse(store.getItem(LAST_HARNESS_KEY) || "{}") || {}; } catch { saved = {}; }
  let changed = false;
  for (const [id, t] of Object.entries(tails)) {
    if (t.harness && saved[id] !== t.harness) { saved[id] = t.harness; changed = true; }
  }
  if (changed) store.setItem(LAST_HARNESS_KEY, JSON.stringify(saved));
}

export function lastHarness(store: Pick<Storage, "getItem">, taskId: string): string | null {
  try { return (JSON.parse(store.getItem(LAST_HARNESS_KEY) || "{}") || {})[taskId] || null; } catch { return null; }
}

/**
 * Colours of VS Code's default dark terminal, so harness output (diffs, prompts, dim hints)
 * looks the same as there. xterm.js's own defaults are a different, flatter palette.
 */
export const TERMINAL_THEME = {
  background: "#1E1E1E",
  foreground: "#CCCCCC",
  cursor: "#AEAFAD",
  cursorAccent: "#1E1E1E",
  selectionBackground: "#264F78",
  black: "#000000", red: "#CD3131", green: "#0DBC79", yellow: "#E5E510",
  blue: "#2472C8", magenta: "#BC3FBC", cyan: "#11A8CD", white: "#E5E5E5",
  brightBlack: "#666666", brightRed: "#F14C4C", brightGreen: "#23D18B", brightYellow: "#F5F543",
  brightBlue: "#3B8EEA", brightMagenta: "#D670D6", brightCyan: "#29B8DB", brightWhite: "#E5E5E5",
};

/** xterm.js options matching VS Code's terminal defaults (font, spacing, contrast). */
export const TERMINAL_OPTIONS = {
  cursorBlink: true,
  fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, "JetBrains Mono", "Courier New", monospace',
  fontSize: 13,
  lineHeight: 1.2,
  scrollback: 10000,
  // VS Code lifts text that is too faint against the background up to this contrast ratio.
  minimumContrastRatio: 4.5,
  // Needed by the Unicode 11 width tables (emoji and symbols used by harness UIs).
  allowProposedApi: true,
  theme: TERMINAL_THEME,
};

export type ClipboardKey = "paste" | "copy" | null;

/**
 * Clipboard shortcuts the terminal leaves to the browser instead of sending to the shell.
 * xterm.js turns Ctrl+V into the control character ^V and blocks the browser's paste, so
 * pasted text never arrives (Claude Code reads ^V as "paste an image" and finds none).
 * Paste: Ctrl+V, Ctrl+Shift+V, Shift+Insert. Copy: Ctrl+Shift+C, or Ctrl+C while text is
 * selected (without a selection Ctrl+C still interrupts, as in VS Code).
 */
export function clipboardKey(
  e: { type: string; key: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean },
  hasSelection: boolean,
): ClipboardKey {
  if (e.type !== "keydown" || e.altKey || e.metaKey) return null;
  const k = e.key.toLowerCase();
  if (e.ctrlKey && k === "v") return "paste";
  if (!e.ctrlKey && e.shiftKey && e.key === "Insert") return "paste";
  if (e.ctrlKey && k === "c" && (e.shiftKey || hasSelection)) return "copy";
  return null;
}

/** A paste with no text (a screenshot on the clipboard) goes to the harness as ^V, which attaches the image. */
export function pasteHasText(types: readonly string[]): boolean {
  return types.includes("text/plain") || types.includes("text");
}

/** The harness a stuck ticket is handed to by default: Claude, or Codex when Claude is the one stuck. */
/**
 * Ticket IDs a message names when it never names `taskId`: a brief loaded for another ticket.
 * Empty when the message names this ticket or no ticket at all. Send refuses such a message,
 * so another ticket's brief is never saved and launched as this ticket's.
 */
export function briefForOtherTicket(text: string, taskId: string): string[] {
  const ids = new Set(text.match(/\b[A-Z][A-Z0-9]{1,9}-[0-9A-F]{8}\b/g) || []);
  if (ids.has(taskId)) return [];
  return [...ids];
}

export function handoffTarget(fromKey: string): string {
  return fromKey === "claude" ? "codex" : "claude";
}

/**
 * First message for the harness taking over: the ticket's continuation prompt plus where the
 * previous agent's conversation is saved (see transcripts.rs), read before doing anything.
 */
export function handoffPrompt(base: string, file: string, fromLabel: string): string {
  return [
    base.trim(),
    "## Hand-off",
    `The previous agent (${fromLabel}) stopped before finishing, for example at its usage limit. Its conversation and any plans it wrote are saved in this file:`,
    file,
    "Read that file first. Then check the repository and git state for what was actually done, and continue from where it stopped. Do not redo finished work.",
  ].filter(Boolean).join("\n\n");
}

/** Keys that ask a harness to exit, in order: Ctrl+C twice, then a quit command. */
export const EXIT_KEYS: { keys: string; waitMs: number }[] = [
  { keys: "\x03", waitMs: 400 },
  { keys: "\x03", waitMs: 3500 },
  { keys: "/quit\r", waitMs: 3000 },
];

/**
 * Exit sequence tuned per harness. Antigravity (`agy`) exits on Ctrl+C twice or Ctrl+D,
 * whereas typing `/quit\r` can leak into PowerShell as an unknown command if `agy` exits
 * while its helper process is still tearing down.
 */
export function exitKeysForHarness(harness: string): { keys: string; waitMs: number }[] {
  if (harness.toLowerCase().includes("antigravity")) {
    return [
      { keys: "\x03", waitMs: 500 },
      { keys: "\x03", waitMs: 4000 },
      { keys: "\x04", waitMs: 1500 },
    ];
  }
  return EXIT_KEYS;
}

/**
 * Makes sure the ticket's shell prompt, not a harness, gets the next command.
 * A harness still running would take a typed `claude ...` line as a chat message instead.
 * Returns the harness that was stopped (null if none was running). Throws if it would not exit,
 * and then nothing should be typed.
 */
export async function freeShell(
  runningHarness: () => Promise<string | null>,
  send: (keys: string) => Promise<unknown>,
  sleep: (ms: number) => Promise<unknown> = ms => new Promise(r => setTimeout(r, ms)),
): Promise<string | null> {
  const first = await runningHarness();
  if (!first) return null;
  for (const step of exitKeysForHarness(first)) {
    if (!(await runningHarness())) return first;
    await send(step.keys);
    // Poll in short slices so a quick exit does not wait the whole step.
    for (let waited = 0; waited < step.waitMs; waited += 250) {
      await sleep(250);
      if (!(await runningHarness())) return first;
    }
  }
  throw new Error(`${first} is still running in this terminal and did not exit, so nothing was sent. Stop it in the terminal (Ctrl+C or /quit), then try again.`);
}

/**
 * A stopped shell (after Stop, or when it exits) folds down to one bar, so a dead terminal
 * does not keep taking the ticket's space. The person can still unfold its last output.
 */
export function foldStoppedTerminal(status: string, showOutput: boolean): boolean {
  return status === "exited" && !showOutput;
}

/** Tickets whose terminal is in `state`; null keeps every ticket (no live filter). */
export function filterByLiveState<T extends { id: string }>(tasks: T[], tails: Record<string, TerminalTail>, state: TerminalState | null): T[] {
  if (!state) return tasks;
  return tasks.filter(t => tails[t.id]?.state === state);
}

/** Tickets with a live terminal in `state` that the board is not showing (archived, filtered or folded away). */
export function hiddenLiveIds(tails: Record<string, TerminalTail>, boardIds: Iterable<string>, shownIds: Iterable<string>, state: TerminalState): string[] {
  const shown = new Set(shownIds);
  return [...boardIds].filter(id => !shown.has(id) && tails[id]?.state === state);
}

/**
 * Tickets whose terminal should stop because a person closed or archived them in the app.
 * Only tickets with an open terminal; the CLI never does this (an agent closing its own ticket
 * from its terminal must not kill itself). The harness conversation stays on disk for Resume.
 */
export function terminalsToStop(ids: readonly string[], tails: Record<string, TerminalTail>, running: readonly string[]): string[] {
  const open = new Set([...Object.keys(tails), ...running]);
  return ids.filter(id => open.has(id));
}

export type MouseTrackingMode = "none" | "x10" | "vt200" | "drag" | "any";

const WHEEL_PX_PER_STEP = 32;
const WHEEL_MAX_STEPS = 6;

/**
 * Accumulates DOM WheelEvent deltas into discrete terminal scroll steps without xterm.js 6.0.0's
 * sub-50px 0.3x dampening cliff (which swallows trackpad and smooth-wheel scrolling in TUIs like
 * OpenCode). Resets immediately on direction reversal and caps burst steps per event.
 */
export function createWheelAccumulator(pxPerStep = WHEEL_PX_PER_STEP, maxSteps = WHEEL_MAX_STEPS) {
  let partial = 0;
  return {
    consume(deltaY: number, deltaMode: number, rows: number): number {
      if (!Number.isFinite(deltaY) || deltaY === 0) return 0;
      const raw = deltaMode === 1
        ? deltaY
        : deltaMode === 2
          ? deltaY * Math.max(1, rows)
          : deltaY / Math.max(1, pxPerStep);
      if ((partial > 0 && raw < 0) || (partial < 0 && raw > 0)) partial = 0;
      partial += raw;
      const whole = Math.trunc(partial);
      if (whole === 0) return 0;
      partial -= whole;
      if (Math.abs(whole) > maxSteps) {
        partial = 0;
        return whole > 0 ? maxSteps : -maxSteps;
      }
      return whole;
    },
    reset() { partial = 0; },
  };
}

/** 1-based terminal cell coordinates for a pointer event inside the terminal screen rect. */
export function wheelCellCoords(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
  cols: number,
  rows: number,
): { col: number; row: number } {
  const safeCols = Math.max(1, cols);
  const safeRows = Math.max(1, rows);
  const col = rect.width > 0
    ? Math.floor(((clientX - rect.left) / rect.width) * safeCols) + 1
    : 1;
  const row = rect.height > 0
    ? Math.floor(((clientY - rect.top) / rect.height) * safeRows) + 1
    : 1;
  return {
    col: Math.min(safeCols, Math.max(1, col)),
    row: Math.min(safeRows, Math.max(1, row)),
  };
}

/**
 * Encodes wheel scroll steps for TUIs in mouse-tracking or alternate-screen mode.
 * Returns null in the normal screen buffer with mouse tracking off so xterm.js scrolls
 * its own scrollback buffer locally; returns "" when still accumulating sub-step deltas.
 */
export function wheelReportSequence(opts: {
  steps: number;
  col: number;
  row: number;
  mouseMode: MouseTrackingMode;
  sgrMouse: boolean;
  altScreen: boolean;
  appCursor: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
}): string | null {
  const { steps, col, row, mouseMode, sgrMouse, altScreen, appCursor, shiftKey, altKey, ctrlKey } = opts;
  if (mouseMode === "none") {
    if (!altScreen) return null;
    if (steps === 0) return "";
    const arrow = `\x1b${appCursor ? "O" : "["}${steps < 0 ? "A" : "B"}`;
    return arrow.repeat(Math.abs(steps));
  }
  if (mouseMode === "x10" || steps === 0) return "";
  const count = Math.abs(steps);
  const button = 64 | (steps > 0 ? 1 : 0) | (shiftKey ? 4 : 0) | (altKey ? 8 : 0) | (ctrlKey ? 16 : 0);
  if (sgrMouse) {
    return `\x1b[<${button};${col};${row}M`.repeat(count);
  }
  if (button + 32 > 255 || col + 32 > 255 || row + 32 > 255) return "";
  const x11 = `\x1b[M${String.fromCharCode(button + 32, col + 32, row + 32)}`;
  return x11.repeat(count);
}

const SGR_MOUSE_MOVE_RE = /^\x1b\[<(?:35|39|43|47|51|55|59|63);\d+;\d+M$/;

/**
 * Serializes PTY writes so async IPC calls never reorder keystrokes, and collapses queued
 * all-motion hover packets (`?1003h`, used by OpenCode) to the latest pointer cell so mouse
 * movement never stalls wheel or click events behind a backlog.
 */
export function createTerminalWriter(send: (data: string) => Promise<unknown>) {
  const queue: string[] = [];
  let inFlight = false;
  let disposed = false;

  const flush = () => {
    if (inFlight || disposed || queue.length === 0) return;
    const chunk = queue.join("");
    queue.length = 0;
    inFlight = true;
    send(chunk)
      .catch(() => { /* shell gone; exit event explains */ })
      .finally(() => {
        inFlight = false;
        flush();
      });
  };

  return {
    send(data: string) {
      if (disposed || !data) return;
      if (SGR_MOUSE_MOVE_RE.test(data) && queue.length > 0 && SGR_MOUSE_MOVE_RE.test(queue[queue.length - 1])) {
        queue[queue.length - 1] = data;
      } else {
        queue.push(data);
      }
      flush();
    },
    dispose() {
      disposed = true;
      queue.length = 0;
    },
  };
}
