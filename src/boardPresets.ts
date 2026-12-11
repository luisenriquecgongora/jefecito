import type { DetailTab, ProjectStatus } from "./types";

/** Features a board can switch off, so simple boards show only what they use. */
export const BOARD_FEATURES = [
  { key: "epics", label: "Epics", hint: "Epics view, epic swimlanes and parent/child tickets" },
  { key: "plan", label: "Plans", hint: "Plan tab on tickets" },
  { key: "git", label: "Git & delivery", hint: "Git tab, Delivery view, and repo/branch on cards" },
  { key: "terminal", label: "Terminal & agents", hint: "Terminal tab, live agent status and output on cards" },
  { key: "screens", label: "Screenshots", hint: "Screens tab with before/after shots" },
  { key: "board", label: "Drawing board", hint: "Board tab: a free canvas per ticket for sketches, notes and images" },
  { key: "gates", label: "Approval gates", hint: "Gate button and confirm-before-merge checkpoints" },
] as const;

export type BoardFeature = (typeof BOARD_FEATURES)[number]["key"];

export function featureEnabled(project: { disabledFeatures?: string[] } | null | undefined, key: BoardFeature): boolean {
  return !(project?.disabledFeatures || []).includes(key);
}

/** Ticket tabs to show on a board: Details and Updates always, the rest when their feature is on. */
export function visibleDetailTabs(project: { disabledFeatures?: string[] } | null | undefined): DetailTab[] {
  const on = (k: BoardFeature) => featureEnabled(project, k);
  const tabs: DetailTab[] = ["details"];
  if (on("plan")) tabs.push("plan");
  tabs.push("updates");
  if (on("git")) tabs.push("git");
  if (on("terminal")) tabs.push("terminal");
  if (on("screens")) tabs.push("screens");
  if (on("board")) tabs.push("board");
  return tabs;
}

const col = (key: string, label: string, color: string, description: string, extra: Partial<ProjectStatus> = {}): Omit<ProjectStatus, "position"> => ({
  key, label, color, description, isDone: false, isCancelled: false, wipLimit: 0, ...extra,
});

export interface BoardPreset {
  key: string;
  label: string;
  forWhat: string;
  columns: ProjectStatus[];
  /** Key of a workflow preset in App's WORKFLOW_PRESETS, or null for no agent workflow rules. */
  workflow: string | null;
  disabledFeatures: BoardFeature[];
  terminalPreviewLines: number;
}

const withPositions = (cols: Omit<ProjectStatus, "position">[]): ProjectStatus[] => cols.map((c, i) => ({ ...c, position: i }));

/**
 * Starting points, modelled on how other trackers split "full" and "simple" setups (Jira's
 * company- vs team-managed templates, Linear's state categories, Trello/Todoist's three lists).
 * Applying one copies it onto the board; later edits do not change other boards.
 */
export const BOARD_PRESETS: BoardPreset[] = [
  {
    key: "ecosystem",
    label: "Ecosystem",
    forWhat: "Multi-repo products with coding agents: every feature, gates before production",
    columns: withPositions([
      col("backlog", "Backlog", "#9AA3AD", "Untriaged work."),
      col("ready", "To Do", "#2F5DA9", "Ready to be picked up."),
      col("in_progress", "In Progress", "#C2410C", "Actively being worked on.", { wipLimit: 3 }),
      col("blocked", "Blocked", "#B42318", "Blocked; needs unblock."),
      col("review", "Review", "#805AD5", "Waiting for review/verification."),
      col("done", "Done", "#2F7A4F", "Completed.", { isDone: true }),
      col("cancelled", "Cancelled", "#8B949E", "Won't do.", { isCancelled: true }),
    ]),
    workflow: "auto_dev_confirm_prod",
    disabledFeatures: [],
    terminalPreviewLines: 3,
  },
  {
    key: "solo",
    label: "Solo product",
    forWhat: "One repo, one person plus agents: light workflow, gate production only",
    columns: withPositions([
      col("backlog", "Backlog", "#9AA3AD", "Ideas and untriaged work."),
      col("in_progress", "Doing", "#C2410C", "Actively being worked on.", { wipLimit: 2 }),
      col("review", "Review", "#805AD5", "Check before calling it done."),
      col("done", "Done", "#2F7A4F", "Completed.", { isDone: true }),
      col("cancelled", "Dropped", "#8B949E", "Won't do.", { isCancelled: true }),
    ]),
    workflow: "fast_prototype",
    disabledFeatures: ["epics", "plan"],
    terminalPreviewLines: 2,
  },
  {
    key: "studies",
    label: "Studies",
    forWhat: "A degree or course: modules as epics, readings, assignments and coding projects",
    columns: withPositions([
      col("backlog", "To study", "#9AA3AD", "Readings, lectures, topics and ideas not scheduled yet."),
      col("ready", "This week", "#2F5DA9", "Planned for this week."),
      col("in_progress", "Working on", "#C2410C", "Studying, writing or coding right now.", { wipLimit: 3 }),
      col("review", "Revise", "#805AD5", "Re-read, proofread, test or check against the brief and marking criteria."),
      col("submitted", "Submitted", "#B7791F", "Handed in; waiting for feedback or marks."),
      col("done", "Done", "#2F7A4F", "Finished, with feedback noted.", { isDone: true }),
      col("cancelled", "Dropped", "#8B949E", "Not doing it.", { isCancelled: true }),
    ]),
    workflow: null,
    disabledFeatures: ["gates"],
    terminalPreviewLines: 2,
  },
  {
    key: "content",
    label: "Content calendar",
    forWhat: "Posts, articles and videos: ideas to published, campaigns as epics, no repos or gates",
    columns: withPositions([
      col("backlog", "Ideas", "#9AA3AD", "Topics and hooks not planned yet."),
      col("in_progress", "Drafting", "#C2410C", "Being written, recorded or designed.", { wipLimit: 3 }),
      col("review", "Review", "#805AD5", "Proofread, check facts, links and visuals."),
      col("scheduled", "Scheduled", "#2F5DA9", "Ready, with a date and channel set."),
      col("done", "Published", "#2F7A4F", "Live; link noted on the ticket.", { isDone: true }),
      col("cancelled", "Dropped", "#8B949E", "Not publishing it.", { isCancelled: true }),
    ]),
    workflow: null,
    disabledFeatures: ["plan", "git", "gates"],
    terminalPreviewLines: 2,
  },
  {
    key: "todos",
    label: "Personal todos",
    forWhat: "A simple to-do list: no repos, agents, branches or gates",
    columns: withPositions([
      col("backlog", "Inbox", "#9AA3AD", "Everything new lands here."),
      col("today", "Today", "#C2410C", "What to do today."),
      col("later", "Later", "#2F5DA9", "Not today."),
      col("done", "Done", "#2F7A4F", "Done.", { isDone: true }),
      col("cancelled", "Dropped", "#8B949E", "Not doing it.", { isCancelled: true }),
    ]),
    workflow: null,
    disabledFeatures: ["epics", "plan", "git", "terminal", "screens", "board", "gates"],
    terminalPreviewLines: 0,
  },
];

export function findPreset(key: string | null | undefined): BoardPreset | undefined {
  return BOARD_PRESETS.find(p => p.key === key);
}

/** One line for the board settings bar: the board's preset and how many features are on. */
export function presetSummary(project: { boardPreset?: string; disabledFeatures?: string[] } | null | undefined): string {
  const label = findPreset(project?.boardPreset)?.label || "None";
  const on = BOARD_FEATURES.filter(f => featureEnabled(project, f.key)).length;
  return `${label} · ${on} of ${BOARD_FEATURES.length} features on`;
}
