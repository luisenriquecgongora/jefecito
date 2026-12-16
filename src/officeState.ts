import { CHILL_ROOM_DEPTH } from "./chillRoom.ts";
import type { Project, Task } from "./types";
import type { TerminalState, TerminalTail } from "./terminalState";
import { resolveDeskPersona, type DeskPersona, type PersonaStyleMode } from "./officePersonas.ts";

export type OfficeMode = "floor" | "tower";

export interface HarnessAvatarStyle {
  key: string;
  label: string;
  shirt: string;
  accent: string;
  hair: string;
  skin: string;
  accessory: "visor" | "headphones" | "antenna" | "dual-screen" | "vest" | "cap";
}

export const HARNESS_AVATARS: Record<string, HarnessAvatarStyle> = {
  claude: { key: "claude", label: "Claude", shirt: "#D97742", accent: "#FDE68A", hair: "#3B2820", skin: "#F3C7A6", accessory: "visor" },
  codex: { key: "codex", label: "Codex", shirt: "#10B981", accent: "#A7F3D0", hair: "#1F2937", skin: "#E8B796", accessory: "headphones" },
  antigravity: { key: "antigravity", label: "Antigravity", shirt: "#6366F1", accent: "#38BDF8", hair: "#1E1B4B", skin: "#F1C4A2", accessory: "antenna" },
  opencode: { key: "opencode", label: "OpenCode", shirt: "#06B6D4", accent: "#E0F2FE", hair: "#27272A", skin: "#DFAC8A", accessory: "dual-screen" },
  emiliano: { key: "emiliano", label: "Emiliano", shirt: "#14B8A6", accent: "#99F6E4", hair: "#134E4A", skin: "#EBC0A2", accessory: "cap" },
  grok: { key: "grok", label: "Grok", shirt: "#374151", accent: "#F87171", hair: "#111827", skin: "#EDC0A0", accessory: "vest" },
  shell: { key: "shell", label: "Shell", shirt: "#78716C", accent: "#D6D3D1", hair: "#44403C", skin: "#EABFA0", accessory: "cap" },
};

export function avatarForHarness(harness: string | null | undefined): HarnessAvatarStyle {
  const k = (harness || "").trim().toLowerCase();
  if (k.includes("claude")) return HARNESS_AVATARS.claude;
  if (k.includes("codex")) return HARNESS_AVATARS.codex;
  if (k.includes("anti") || k === "agy") return HARNESS_AVATARS.antigravity;
  if (k.includes("opencode")) return HARNESS_AVATARS.opencode;
  if (k.includes("emiliano") || k.includes("ollama") || k === "local") return HARNESS_AVATARS.emiliano;
  if (k.includes("grok")) return HARNESS_AVATARS.grok;
  return HARNESS_AVATARS.shell;
}

export type ActivityKind =
  | "shell"
  | "build"
  | "test"
  | "edit"
  | "search"
  | "think"
  | "working"
  | "waiting"
  | "plan"
  | "limit"
  | "idle"
  | "empty";

export interface DeskActivity {
  kind: ActivityKind;
  /** Short action label shown above the 3D pixel worker (e.g. ">_ git push", "⚙ Building"). */
  badge: string;
  /** Clean 1-line detail snippet for hover preview. */
  detail: string;
  /** Accent color for the monitor bars and floating action pill. */
  color: string;
}

function clipText(s: string, max: number): string {
  const clean = s.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(1, max - 1))}…`;
}

function cleanActionDetail(raw: string): string {
  return raw
    .replace(/^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏◐◓◑◒●◉○◌▸▶⚡⚙•·\s]+/, "")
    .replace(/^(running|executing)\s+/i, "")
    .trim();
}

/**
 * Infers a rich, human-readable worker action from backend process/line activity and terminal tail.
 * Ensures workers running quiet shell commands (e.g. Antigravity running a build or test) look alive.
 */
export function inferDeskActivity(
  state: TerminalState | "empty",
  lines: readonly string[],
  rawActivity: string | null | undefined,
  occupied: boolean,
  quietSecs = 0,
): DeskActivity {
  if (!occupied || state === "empty") {
    return { kind: "empty", badge: "Empty desk", detail: "", color: "#475569" };
  }
  const detail = (rawActivity || "").trim();
  if (state === "limit") return { kind: "limit", badge: "! At limit", detail, color: "#EF4444" };
  if (state === "waiting") return { kind: "waiting", badge: "? Needs you", detail, color: "#F59E0B" };
  if (state === "plan") return { kind: "plan", badge: "≡ Plan ready", detail, color: "#A855F7" };

  const recentText = [detail, ...lines.slice(-6)].filter(Boolean).join("\n");
  const lower = recentText.toLowerCase();
  const hasLiveSignal = state === "working" || Boolean(detail) || (quietSecs < 45 && /running |compiling |building |testing |editing |searching |thinking|esc to cancel|ctrl\+c/.test(lower));

  if (hasLiveSignal) {
    const shortDetail = detail ? clipText(cleanActionDetail(detail), 18) : "";
    if (/(cargo test|node --test|pytest|vitest|jest|verify\.py|subtest:|running tests|\btesting\b)/.test(lower)) {
      return { kind: "test", badge: shortDetail ? `✓ ${shortDetail}` : "✓ Testing", detail, color: "#22C55E" };
    }
    if (/(compiling |vite build|tauri build|build-jefecito|\bcargo build\b|\bbuilding\b|\bbundling\b|\btsc\b|webpack)/.test(lower)) {
      return { kind: "build", badge: shortDetail ? `⚙ ${shortDetail}` : "⚙ Building", detail, color: "#F97316" };
    }
    if (/(edit_file|write_file|\bediting |\bwriting |\bupdating |\bcreating |applied \d+ edit|patch)/.test(lower)) {
      return { kind: "edit", badge: shortDetail ? `✎ ${shortDetail}` : "✎ Editing", detail, color: "#3B82F6" };
    }
    if (/(read_file|\breading |\bsearching |\bgrep\b|\binspecting |\bfind\b|\bglob\b)/.test(lower)) {
      return { kind: "search", badge: shortDetail ? `⌕ ${shortDetail}` : "⌕ Reading", detail, color: "#38BDF8" };
    }
    if (/(run_command|shell:|command:|bash\(|powershell|cmd\.exe|\bgit \b|\bnpm |\bpnpm |\byarn |\bpython |\bnode |\bdocker |\bgh |\bcurl |running )/.test(lower) || (detail && /^[a-z0-9_.-]+(\s+\S+)?$/i.test(detail))) {
      return { kind: "shell", badge: shortDetail ? `>_ ${shortDetail}` : ">_ Shell cmd", detail, color: "#06B6D4" };
    }
    if (/(thinking|reasoning|analyzing|planning|generating|esc to cancel)/.test(lower)) {
      return { kind: "think", badge: "⋯ Thinking", detail, color: "#8B5CF6" };
    }
    return { kind: "working", badge: shortDetail ? `⚡ ${shortDetail}` : "⚡ Working", detail, color: "#22C55E" };
  }

  return { kind: "idle", badge: "Idle", detail: "", color: "#64748B" };
}

export type NotificationKind = "approval" | "plan" | "screens" | "updates";

export interface DeskNotification {
  kind: NotificationKind;
  badge: string;
  detail: string;
  color: string;
  screenId?: string | null;
}

export interface TicketDeskSignals {
  pendingGate?: string | null;
  unreadPlan?: boolean;
  unreadScreens?: boolean;
  unreadUpdates?: boolean;
}

export function resolveDeskNotification(
  task: Pick<Task, "cardScreenId">,
  sig?: TicketDeskSignals,
): DeskNotification | null {
  if (!sig) return null;
  if (sig.pendingGate) {
    return { kind: "approval", badge: `⏳ Approve ${clipText(sig.pendingGate, 12)}`, detail: `Waiting on gate: ${sig.pendingGate}`, color: "#F59E0B" };
  }
  if (sig.unreadScreens) {
    return { kind: "screens", badge: "🖼 New shot", detail: "Click bubble to view screenshot", color: "#06B6D4", screenId: task.cardScreenId || null };
  }
  if (sig.unreadPlan) {
    return { kind: "plan", badge: "📋 New plan", detail: "Click bubble to review plan", color: "#A855F7" };
  }
  if (sig.unreadUpdates) {
    return { kind: "updates", badge: "💬 New update", detail: "Click bubble to read updates", color: "#3B82F6" };
  }
  return null;
}

export interface OfficeDesk {
  taskId: string;
  projectId: string;
  title: string;
  status: string;
  branch: string;
  /** True when a PTY terminal is running for this ticket; false for reserved In-Progress desks. */
  occupied: boolean;
  /** True when the ticket is closed (Done) and unarchived: worker rests at their desk with a gold star. */
  done?: boolean;
  harness: string | null;
  avatar: HarnessAvatarStyle;
  persona: DeskPersona;
  state: TerminalState | "empty";
  activity: DeskActivity;
  /** High-priority ticket notification (pending approval, new screenshot, new plan, new update). */
  notification: DeskNotification | null;
  /** Latest screenshot ID attached to this ticket (for instant picture preview on hover/click). */
  cardScreenId: string | null;
  lines: string[];
  quietSecs: number;
  /** Grid coordinates (col, row) and world (x, z) offset on this floor. */
  col: number;
  row: number;
  x: number;
  z: number;
}

export interface LoungeGuest {
  taskId: string;
  title: string;
  harness: string | null;
  persona: DeskPersona;
  spot: "coffee" | "arcade" | "chill";
}

export interface OfficeFloor {
  projectId: string;
  name: string;
  floorIndex: number; // 0 = ground floor (F1)
  floorLabel: string;
  y: number; // world Y elevation in Tower view
  width: number;
  depth: number;
  desks: OfficeDesk[];
  /** Recently archived tickets relaxing in the left-wall Kitchen / Arcade Lounge (never occupying work desks). */
  lounge: LoungeGuest[];
  counts: {
    occupied: number;
    reserved: number;
    done: number;
    working: number;
    waiting: number;
    plan: number;
    limit: number;
    idle: number;
  };
  /** Highest urgency alert on this floor for tower beacon lighting. */
  alert: "limit" | "waiting" | "plan" | "working" | "none";
}

export const FLOOR_HEIGHT = 4.6;
export const DESK_SPACING_X = 3.2;
export const DESK_SPACING_Z = 3.4;

function isDoneUnarchived(task: Task, project?: Project): boolean {
  if (task.archivedAt) return false;
  const st = project?.statuses?.find(s => s.key === task.status);
  if (st?.isDone) return true;
  return (task.status || "").toLowerCase() === "done";
}

function normStatus(s: string | undefined | null): string {
  return (s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function isTodoOrBacklog(task: Task, project?: Project): boolean {
  const st = project?.statuses?.find(s => s.key === task.status);
  const key = normStatus(task.status);
  const label = normStatus(st?.label);
  const queued = new Set(["backlog", "ready", "todo", "inbox", "later", "ideas"]);
  return queued.has(key) || queued.has(label);
}

function isActiveInMotion(task: Task, project?: Project): boolean {
  if (task.archivedAt) return false;
  const st = project?.statuses?.find(s => s.key === task.status);
  if (st?.isDone || st?.isCancelled) return false;
  if (isTodoOrBacklog(task, project)) return false;
  const key = normStatus(task.status);
  if (key === "done" || key === "cancelled" || key === "canceled") return false;
  return true;
}

/**
 * Computes deterministic, PERMANENT 3D desk positions for one board floor.
 * Sorted strictly by stable taskId so workers keep their assigned desk instead of
 * constantly shuffling seats whenever transient terminal states flicker (working <-> idle).
 */
export function buildFloor(
  project: Project,
  tasks: readonly Task[],
  tails: Record<string, TerminalTail>,
  runningIds: readonly string[],
  floorIndex: number,
  includeReserved: boolean,
  signals?: Record<string, TicketDeskSignals>,
  personaMode: PersonaStyleMode = "mixed",
): OfficeFloor {
  const runningSet = new Set([...runningIds, ...Object.keys(tails)]);
  const projectTasks = tasks.filter(t => t.projectId === project.id);
  // Keep up to the 6 most recently finished (unarchived) Done tickets resting proudly at their desks.
  const recentDoneIds = new Set(
    projectTasks
      .filter(t => isDoneUnarchived(t, project))
      .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""))
      .slice(0, 6)
      .map(t => t.id),
  );
  const items: Array<Omit<OfficeDesk, "col" | "row" | "x" | "z">> = [];

  for (const t of projectTasks) {
    // Archived tickets NEVER occupy a work desk (even if a stale terminal tail lingered).
    if (t.archivedAt) continue;
    const tail = tails[t.id];
    const hasTerminal = Boolean(tail) || runningSet.has(t.id);
    // Tickets still in To Do / Backlog stay out of the working area unless an agent is actively running on them.
    const activelyWorking = Boolean(tail && (tail.state === "working" || tail.state === "waiting" || tail.state === "plan" || tail.state === "limit"));
    if (isTodoOrBacklog(t, project) && !activelyWorking) continue;
    const occupied = hasTerminal;
    const done = !occupied && recentDoneIds.has(t.id);
    if (!occupied && !done && !(includeReserved && isActiveInMotion(t, project))) continue;
    if (done && !includeReserved) continue;
    const harness = tail?.harness || t.preferredHarness || t.sourceHarness || null;
    const rawState: TerminalState | "empty" = occupied ? (tail?.state || "idle") : "empty";
    const lines = tail?.lines || [];
    const quietSecs = tail?.quietSecs ?? 0;
    const activity = done
      ? { kind: "idle" as const, badge: "⭐ Done · Resting", detail: "Ticket closed — archive to send to lounge", color: "#EAB308" }
      : inferDeskActivity(rawState, lines, tail?.activity, occupied, quietSecs);
    const notification = resolveDeskNotification(t, signals?.[t.id]);
    const avatar = avatarForHarness(harness);
    const persona = resolveDeskPersona(t.id, t.title, t.kind, harness, avatar.shirt, avatar.accent, personaMode);
    items.push({
      taskId: t.id,
      projectId: project.id,
      title: t.title,
      status: t.status,
      branch: t.branch || "",
      occupied,
      done,
      harness,
      avatar,
      persona,
      state: rawState,
      activity,
      notification,
      cardScreenId: t.cardScreenId || null,
      lines,
      quietSecs,
    });
  }

  items.sort((a, b) => a.taskId.localeCompare(b.taskId));

  const cols = Math.max(2, Math.min(5, Math.ceil(Math.sqrt(Math.max(items.length, 4)))));
  const rows = Math.max(2, Math.ceil(Math.max(items.length, 1) / cols));
  const width = Math.max(10, cols * DESK_SPACING_X + 3.6);
  // The front strip of every floor is the chill & game room (chillRoom.ts); desks sit behind it.
  const depth = Math.max(9, rows * DESK_SPACING_Z + 3.6) + CHILL_ROOM_DEPTH;

  const desks: OfficeDesk[] = items.map((item, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = (col - (cols - 1) / 2) * DESK_SPACING_X;
    const z = (row - (rows - 1) / 2) * DESK_SPACING_Z + 0.4 - CHILL_ROOM_DEPTH / 2;
    return { ...item, col, row, x, z };
  });

  const counts = { occupied: 0, reserved: 0, done: 0, working: 0, waiting: 0, plan: 0, limit: 0, idle: 0 };
  for (const d of desks) {
    if (d.done) {
      counts.done += 1;
      continue;
    }
    if (!d.occupied) {
      counts.reserved += 1;
      continue;
    }
    counts.occupied += 1;
    const effective = d.state === "idle" && d.activity.kind !== "idle" && d.activity.kind !== "empty" ? "working" : d.state;
    if (effective !== "empty") counts[effective] += 1;
  }

  const alert: OfficeFloor["alert"] =
    counts.limit > 0 ? "limit"
      : counts.waiting > 0 ? "waiting"
        : counts.plan > 0 ? "plan"
          : counts.working > 0 ? "working"
            : "none";

  // Recently archived tickets relax in the Kitchen / Arcade Lounge (up to 3 guests so the lounge stays cozy).
  const loungeSpots: Array<LoungeGuest["spot"]> = ["coffee", "arcade", "chill"];
  const lounge: LoungeGuest[] = projectTasks
    .filter(t => Boolean(t.archivedAt))
    .sort((a, b) => (b.archivedAt || b.updatedAt || "").localeCompare(a.archivedAt || a.updatedAt || ""))
    .slice(0, 3)
    .map((t, idx) => {
      const harness = t.preferredHarness || t.sourceHarness || null;
      const avatar = avatarForHarness(harness);
      const persona = resolveDeskPersona(t.id, t.title, t.kind, harness, avatar.shirt, avatar.accent, personaMode);
      return {
        taskId: t.id,
        title: t.title,
        harness,
        persona,
        spot: loungeSpots[idx % loungeSpots.length],
      };
    });

  return {
    projectId: project.id,
    name: project.name,
    floorIndex,
    floorLabel: `F${floorIndex + 1}`,
    y: floorIndex * FLOOR_HEIGHT,
    width,
    depth,
    desks,
    lounge,
    counts,
    alert,
  };
}

/**
 * Builds the entire Jefecito HQ Tower: one cutaway floor per board, stacked vertically.
 * Floors share a consistent footprint sized to the widest floor so the building looks cohesive.
 */
export function buildOfficeTower(
  projects: readonly Project[],
  tasks: readonly Task[],
  tails: Record<string, TerminalTail>,
  runningIds: readonly string[],
  includeReserved = true,
  signals?: Record<string, TicketDeskSignals>,
  personaMode: PersonaStyleMode = "mixed",
): OfficeFloor[] {
  const raw = projects.map((p, idx) => buildFloor(p, tasks, tails, runningIds, idx, includeReserved, signals, personaMode));
  if (raw.length === 0) return [];
  const maxW = Math.max(...raw.map(f => f.width));
  const maxD = Math.max(...raw.map(f => f.depth));
  return raw.map(f => ({ ...f, width: maxW, depth: maxD }));
}

export function stateColorHex(state: TerminalState | "empty"): string {
  switch (state) {
    case "working": return "#22C55E";
    case "waiting": return "#F59E0B";
    case "plan": return "#A855F7";
    case "limit": return "#EF4444";
    case "idle": return "#64748B";
    case "empty": return "#475569";
  }
}

export function stateDisplayLabel(state: TerminalState | "empty"): string {
  switch (state) {
    case "working": return "Working";
    case "waiting": return "Needs you";
    case "plan": return "Plan ready";
    case "limit": return "Limit reached";
    case "idle": return "Idle";
    case "empty": return "Reserved desk";
  }
}
