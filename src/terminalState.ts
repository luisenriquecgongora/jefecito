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

/** Continue a ticket that has been started or has notes; otherwise start fresh. */
export function defaultPromptMode(t: { startedAt?: string | null; notes?: string }): PromptMode {
  return t.startedAt || (t.notes || "").trim() ? "continuation" : "prompt";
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
const WITH_PROMPT: Record<string, (arg: string) => string> = {
  claude: arg => `claude ${arg}`,
  codex: arg => `codex ${arg}`,
  agy: arg => `agy --mode auto -i ${arg}`,
};

export function promptLaunchCommand(harnessKey: string, shell: string, path: string): string | null {
  const build = WITH_PROMPT[harnessKey];
  return build ? build(quoteForShell(promptInstruction(path), shell)) : null;
}

/** Choices for a board's "terminal preview on cards" setting. */
export const PREVIEW_LINE_CHOICES = [0, 1, 2, 3, 4, 5, 6, 8, 10, 12];

/** True when two tail snapshots show the same text, so the board need not re-render. */
export function sameTails(a: Record<string, string[]>, b: Record<string, string[]>): boolean {
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every(k => {
    const x = a[k], y = b[k];
    return !!y && x.length === y.length && x.every((line, i) => line === y[i]);
  });
}
