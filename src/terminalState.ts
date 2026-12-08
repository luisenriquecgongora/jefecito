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
