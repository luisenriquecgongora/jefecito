import type { TerminalState } from "./terminalState";

export type SoundMode = "off" | "subtle" | "retro";
export type SoundEvent = "finished" | "waiting" | "approval" | "plan" | "limit";

export interface SoundSettings {
  mode: SoundMode;
  /** 0.0 to 1.0 */
  volume: number;
  /** Only chime when the Jefecito window is unfocused (quiet while you're already looking at it). */
  onlyUnfocused: boolean;
  events: Record<SoundEvent, boolean>;
}

export const SOUND_SETTINGS_KEY = "jefecito.soundSettings";

export const SOUND_MODE_OPTIONS: Array<{ key: SoundMode; label: string; hint: string }> = [
  { key: "subtle", label: "Subtle", hint: "Soft warm chimes when agents finish or need you (recommended)" },
  { key: "retro", label: "Retro Pixel", hint: "Crisp 8-bit chiptune tones matching the pixel office" },
  { key: "off", label: "Off", hint: "Completely silent" },
];

export const SOUND_EVENT_META: Array<{ key: SoundEvent; label: string; hint: string }> = [
  { key: "finished", label: "Task / command finished", hint: "Chime when a working agent finishes or a ticket moves to Done" },
  { key: "waiting", label: "Agent needs you", hint: "Ping when a terminal pauses for your answer" },
  { key: "approval", label: "Approval gate waiting", hint: "Bell when an agent requests a merge/prod confirmation" },
  { key: "plan", label: "Plan ready", hint: "Soft chord when a harness proposes a plan for review" },
  { key: "limit", label: "Usage limit hit", hint: "Low alert tone when a harness hits a rate/quota limit" },
];

export const DEFAULT_SOUND_SETTINGS: SoundSettings = {
  mode: "subtle",
  volume: 0.45,
  onlyUnfocused: false,
  events: {
    finished: true,
    waiting: true,
    approval: true,
    plan: true,
    limit: true,
  },
};

export function parseSoundSettings(raw: string | null | undefined): SoundSettings {
  if (!raw) return { ...DEFAULT_SOUND_SETTINGS, events: { ...DEFAULT_SOUND_SETTINGS.events } };
  try {
    const parsed = JSON.parse(raw);
    const mode: SoundMode = parsed?.mode === "off" || parsed?.mode === "retro" || parsed?.mode === "subtle"
      ? parsed.mode
      : DEFAULT_SOUND_SETTINGS.mode;
    const vol = typeof parsed?.volume === "number" && Number.isFinite(parsed.volume)
      ? Math.max(0, Math.min(1, parsed.volume))
      : DEFAULT_SOUND_SETTINGS.volume;
    const onlyUnfocused = Boolean(parsed?.onlyUnfocused);
    const ev = parsed?.events && typeof parsed.events === "object" ? parsed.events : {};
    return {
      mode,
      volume: vol,
      onlyUnfocused,
      events: {
        finished: ev.finished !== false,
        waiting: ev.waiting !== false,
        approval: ev.approval !== false,
        plan: ev.plan !== false,
        limit: ev.limit !== false,
      },
    };
  } catch {
    return { ...DEFAULT_SOUND_SETTINGS, events: { ...DEFAULT_SOUND_SETTINGS.events } };
  }
}

export interface SoundSnapshot {
  terminalStates: Record<string, TerminalState>;
  pendingGateIds: string[];
  doneTaskIds: string[];
}

/**
 * Pure diff helper: detects newly triggered notification sound events between two app polls.
 * Avoids firing on initial load (pass `prev = null` on first poll).
 */
export function detectSoundEvents(prev: SoundSnapshot | null, next: SoundSnapshot): SoundEvent[] {
  if (!prev) return [];
  const fired = new Set<SoundEvent>();

  for (const [id, st] of Object.entries(next.terminalStates)) {
    const old = prev.terminalStates[id];
    if (old === st) continue;
    if (st === "limit") fired.add("limit");
    else if (st === "waiting") fired.add("waiting");
    else if (st === "plan") fired.add("plan");
    else if (old === "working" && st === "idle") fired.add("finished");
  }

  const prevGates = new Set(prev.pendingGateIds);
  if (next.pendingGateIds.some(id => !prevGates.has(id))) {
    fired.add("approval");
  }

  const prevDone = new Set(prev.doneTaskIds);
  if (next.doneTaskIds.some(id => !prevDone.has(id))) {
    fired.add("finished");
  }

  // Deterministic priority order (most urgent first)
  const order: SoundEvent[] = ["limit", "approval", "waiting", "plan", "finished"];
  return order.filter(e => fired.has(e));
}

interface NoteSpec {
  freq: number;
  start: number;
  dur: number;
  wave?: OscillatorType;
  gain?: number;
}

const SUBTLE_PATTERNS: Record<SoundEvent, NoteSpec[]> = {
  finished: [
    { freq: 523.25, start: 0, dur: 0.14, wave: "sine", gain: 0.8 },
    { freq: 659.25, start: 0.09, dur: 0.16, wave: "sine", gain: 0.9 },
    { freq: 783.99, start: 0.18, dur: 0.28, wave: "triangle", gain: 0.85 },
  ],
  waiting: [
    { freq: 587.33, start: 0, dur: 0.14, wave: "sine", gain: 0.85 },
    { freq: 880.0, start: 0.13, dur: 0.22, wave: "sine", gain: 0.9 },
  ],
  approval: [
    { freq: 659.25, start: 0, dur: 0.12, wave: "triangle", gain: 0.9 },
    { freq: 493.88, start: 0.11, dur: 0.12, wave: "triangle", gain: 0.8 },
    { freq: 659.25, start: 0.22, dur: 0.24, wave: "sine", gain: 0.95 },
  ],
  plan: [
    { freq: 587.33, start: 0, dur: 0.14, wave: "sine", gain: 0.75 },
    { freq: 739.99, start: 0.1, dur: 0.16, wave: "sine", gain: 0.8 },
    { freq: 880.0, start: 0.2, dur: 0.26, wave: "sine", gain: 0.85 },
  ],
  limit: [
    { freq: 349.23, start: 0, dur: 0.18, wave: "triangle", gain: 0.9 },
    { freq: 261.63, start: 0.16, dur: 0.28, wave: "triangle", gain: 0.85 },
  ],
};

const RETRO_PATTERNS: Record<SoundEvent, NoteSpec[]> = {
  finished: [
    { freq: 523.25, start: 0, dur: 0.08, wave: "square", gain: 0.45 },
    { freq: 659.25, start: 0.07, dur: 0.08, wave: "square", gain: 0.45 },
    { freq: 783.99, start: 0.14, dur: 0.08, wave: "square", gain: 0.45 },
    { freq: 1046.5, start: 0.21, dur: 0.18, wave: "square", gain: 0.5 },
  ],
  waiting: [
    { freq: 660, start: 0, dur: 0.08, wave: "square", gain: 0.45 },
    { freq: 880, start: 0.1, dur: 0.14, wave: "square", gain: 0.5 },
  ],
  approval: [
    { freq: 784, start: 0, dur: 0.07, wave: "square", gain: 0.5 },
    { freq: 659, start: 0.08, dur: 0.07, wave: "square", gain: 0.45 },
    { freq: 988, start: 0.16, dur: 0.16, wave: "square", gain: 0.55 },
  ],
  plan: [
    { freq: 587, start: 0, dur: 0.08, wave: "triangle", gain: 0.65 },
    { freq: 880, start: 0.09, dur: 0.16, wave: "triangle", gain: 0.7 },
  ],
  limit: [
    { freq: 330, start: 0, dur: 0.12, wave: "sawtooth", gain: 0.4 },
    { freq: 220, start: 0.13, dur: 0.22, wave: "sawtooth", gain: 0.4 },
  ],
};

let sharedCtx: AudioContext | null = null;
const lastPlayedMs = new Map<SoundEvent, number>();
const COOLDOWN_MS = 4000;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx) sharedCtx = new Ctor();
  if (sharedCtx && sharedCtx.state === "suspended") {
    sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

/** Plays a zero-dependency Web Audio notification sound if permitted by settings and cooldown. */
export function playSound(
  event: SoundEvent,
  settings: SoundSettings,
  opts: { force?: boolean } = {},
): boolean {
  if (settings.mode === "off" || settings.volume <= 0) return false;
  if (!opts.force && !settings.events[event]) return false;
  if (!opts.force && settings.onlyUnfocused && typeof document !== "undefined" && document.hasFocus()) {
    return false;
  }
  const now = Date.now();
  if (!opts.force && now - (lastPlayedMs.get(event) || 0) < COOLDOWN_MS) {
    return false;
  }
  const ctx = getAudioContext();
  if (!ctx) return false;

  lastPlayedMs.set(event, now);
  const pattern = settings.mode === "retro" ? RETRO_PATTERNS[event] : SUBTLE_PATTERNS[event];
  const baseVol = Math.max(0.02, Math.min(0.32, settings.volume * 0.26));
  const t0 = ctx.currentTime + 0.01;

  for (const n of pattern) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = n.wave || "sine";
    osc.frequency.setValueAtTime(n.freq, t0 + n.start);
    const peak = baseVol * (n.gain ?? 0.85);
    gain.gain.setValueAtTime(0.0001, t0 + n.start);
    gain.gain.exponentialRampToValueAtTime(peak, t0 + n.start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.start + n.dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0 + n.start);
    osc.stop(t0 + n.start + n.dur + 0.02);
  }
  return true;
}
