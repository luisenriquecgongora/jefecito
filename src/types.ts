import type { Priority } from "./priority";
export type { Priority };

export interface ProjectStatus {
  key: string;
  label: string;
  color: string;
  description: string;
  position: number;
  isDone: boolean;
  isCancelled: boolean;
  wipLimit: number;
}

export interface Project {
  id: string;
  name: string;
  /** Underground board: hidden from tabs, switcher and HQ tower until Underground is shown. */
  hidden?: boolean;
  /** Research room: agents may file proposals (off by default). */
  curiosityEnabled?: boolean;
  /** Topics the Research room's agents look into, one per line. */
  curiosityTopics?: string;
  /** Most proposals agents may file per day. */
  curiosityBudget?: number;
  description: string;
  ticketPrefix: string;
  workflowPolicy: string;
  workflowMode: string;
  devBranch: string;
  /** Lines of a running terminal shown on this board's cards (0 = off). */
  terminalPreviewLines: number;
  /** Board features switched off (see src/boardPresets.ts); empty = everything on. */
  disabledFeatures: string[];
  /** The preset this board was last set up from ("" = none). */
  boardPreset: string;
  protectedBranches: string;
  createdAt: string;
  updatedAt: string;
  lastOpenedAt?: string | null;
  primaryPath: string;
  paths: string[];
  statuses: ProjectStatus[];
}

export interface TaskApproval {
  id: string;
  taskId: string;
  projectId: string;
  gateKey: string;
  targetBranch: string;
  commitSha: string;
  status: "pending" | "approved" | "rejected" | string;
  summary: string;
  diffStat: string;
  requestedBy: string;
  requestedHarness: string;
  decidedBy: string;
  decisionNote: string;
  createdAt: string;
  decidedAt?: string | null;
}

/** A deleted ticket waiting in the Trash (restore or purge). */
export interface TrashItem {
  taskId: string;
  projectId: string;
  title: string;
  status: string;
  deletedAt: string;
  deletedBy: string;
}

export interface Task {
  id: string;
  projectId: string;
  title: string;
  description: string;
  status: string;
  priority: Priority;
  kind: string;
  repoPath: string;
  branch: string;
  owner: string;
  sourceHarness: string;
  preferredHarness?: string;
  preferredModel?: string;
  sessionId: string;
  acceptance: string;
  notes: string;
  claimedBy: string;
  leaseExpiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
  startedAt?: string | null;
  completedAt?: string | null;
  /** Parent ticket (epic); null for top-level tickets. */
  parentId?: string | null;
  /** Order among siblings. */
  position?: number;
  /** Manual order of the card inside its board column (0 = never reordered). */
  boardPosition?: number;
  /** Children not cancelled, and how many of them are done (calculated). */
  childCount?: number;
  childDone?: number;
  /** Steps on the ticket (skipped excluded) and how many are done (calculated). */
  stepCount?: number;
  stepDone?: number;
  /** Set when a person sent this finished ticket to Archive; null while it is on the board. */
  archivedAt?: string | null;
  /** Latest plan / screenshot / note event made outside the app (calculated; 0 = none). Drives card chips. */
  planEventId?: number;
  screenEventId?: number;
  updateEventId?: number;
  /** Screenshot shown on the card (newest after, else other, else before) and the newest before (calculated). */
  cardScreenId?: string | null;
  beforeScreenId?: string | null;
  /** When the ticket entered its column, and its latest event (calculated): column age and stuck tickets. */
  statusSince?: string | null;
  lastActivityAt?: string | null;
}

export interface TaskEvent {
  id: number;
  taskId: string;
  eventType: string;
  fromStatus?: string | null;
  toStatus?: string | null;
  actor: string;
  harness: string;
  note: string;
  createdAt: string;
}

export type StepStatus = "todo" | "doing" | "done" | "skipped";

/** One step (node) in a ticket's flow. */
export interface TaskStep {
  id: string;
  taskId: string;
  title: string;
  status: StepStatus;
  position: number;
  /** Agent meant to run this step ("" = whoever runs the ticket). */
  harness: string;
  note: string;
  createdAt: string;
  updatedAt: string;
  doneAt: string | null;
}

export interface PlanComment {
  id: string;
  taskId: string;
  quote: string;
  prefix: string;
  suffix: string;
  section: string;
  body: string;
  status: "open" | "resolved" | string;
  author: string;
  createdAt: string;
  resolvedAt?: string | null;
}

export interface GitCommit {
  hash: string;
  shortHash?: string;
  short_hash?: string;
  author: string;
  date: string;
  subject: string;
  refs: string;
  branch: string;
  /** True for the single fork/base commit anchoring where a ticket branch started. */
  isBase?: boolean;
}

export interface WorkspaceRepo {
  name: string;
  path: string;
  url: string;
  role: string;
  stages: string[];
  staleBranches: string[];
  source: "manifest" | "project-path" | string;
  present: boolean;
  worktrees: string[];
}

export interface ProjectRepos {
  projectId: string;
  manifestPath?: string | null;
  repos: WorkspaceRepo[];
  warnings: string[];
}

export interface StagePresence {
  stage: string;
  gitRef?: string | null;
  present: boolean;
  commitCount: number;
}

export interface TicketRepoTrace {
  repo: string;
  path: string;
  branches: string[];
  commits: GitCommit[];
  stages: StagePresence[];
}

export interface TicketTrace {
  taskId: string;
  manifestPath?: string | null;
  scannedRepos: number;
  repos: TicketRepoTrace[];
  warnings: string[];
}

export interface FactoryRepoMeta {
  name: string;
  path: string;
  localStages: string[];
  remoteStages: string[];
}

export interface MatrixCell {
  stage: string;
  /** Repos whose stage branch contains a commit mentioning the ticket. */
  presentIn: string[];
  /** Repos that touch the ticket and have this stage branch. */
  expectedIn: string[];
  /** Repos whose local `<stage>` branch contains the ticket. */
  localPresentIn?: string[];
  /** Repos whose remote `origin/<stage>` branch contains the ticket. */
  remotePresentIn?: string[];
}

export interface MatrixRow {
  taskId: string;
  branchIn: string[];
  cells: MatrixCell[];
  lastSeen: string;
}

export interface Deployment {
  id: string;
  projectId: string;
  repo: string;
  environment: string;
  commitSha: string;
  deployedAt: string;
  /** "github" (synced), "api" (a script) or "manual". */
  source: string;
  externalId: string;
  actor: string;
  url: string;
  note: string;
  createdAt: string;
}

export interface DeploySyncReport {
  projectId: string;
  checked: string[];
  added: number;
  matched: number;
  warnings: string[];
}

export interface PromotionMatrix {
  projectId: string;
  manifestPath?: string | null;
  prefixes: string[];
  stages: string[];
  /** Columns that come from deployments (e.g. "prod"), listed after the branch stages. */
  environments: string[];
  /** Latest deployment per repo and environment. */
  deployments: Deployment[];
  /** Per-repo local vs. remote stage metadata for 3D Factory Production Lines. */
  repos?: FactoryRepoMeta[];
  scannedRepos: number;
  rows: MatrixRow[];
  warnings: string[];
}

export interface GraphCommit {
  hash: string;
  shortHash: string;
  parents: string[];
  author: string;
  date: string;
  subject: string;
  refs: string[];
  tickets: string[];
}

/** One branch of a repo compared with its trunk (see workspace.rs branches_for_repo). */
export interface BranchInfo {
  name: string;
  gitRef: string;
  local: boolean;
  remote: boolean;
  head: string;
  subject: string;
  lastCommitAt: string;
  ahead: number;
  behind: number;
  mergedInto: string[];
  isStage: boolean;
  forkSha: string;
  forkAt: string;
  tickets: string[];
}

export interface RepoBranches {
  projectId: string;
  repo: string;
  repos: string[];
  trunk: string;
  trunkRef: string;
  trunkHead: string;
  trunkLastCommitAt: string;
  branches: BranchInfo[];
  truncated: boolean;
  warnings: string[];
}

export interface RepoGraph {
  projectId: string;
  repo: string;
  repos: string[];
  stages: { stage: string; gitRef: string }[];
  refsWalked: number;
  commits: GraphCommit[];
  truncated: boolean;
  /** Recent deployments of this repo, newest first. */
  deployments: Deployment[];
  warnings: string[];
}

export type CopyMode = "ref" | "prompt" | "continuation" | "handoff" | "coordinator";

export type DetailTab = "details" | "plan" | "updates" | "git" | "terminal" | "screens" | "board";

/** What the backend returns when the Terminal tab attaches to (or starts) a ticket's shell. */
export interface TerminalSnapshot {
  taskId: string;
  cwd: string;
  shell: string;
  data: string;
  end: number;
  started: boolean;
}

/** A screenshot attached to a ticket (Screens tab). */
export interface TaskScreen {
  id: string;
  taskId: string;
  /** "before", "after" or "other". */
  kind: string;
  caption: string;
  fileName: string;
  mime: string;
  bytes: number;
  createdBy: string;
  harness: string;
  createdAt: string;
}

/** A ticket's plan or proposal: one Markdown document, shown in the Plan tab. */
export interface TaskPlan {
  taskId: string;
  content: string;
  updatedBy: string;
  updatedHarness: string;
  updatedAt: string;
}

/** One saved version of a ticket's plan: Plan N (minor 0) or Amend N.minor. `content` only when read one by one. */
export interface PlanVersion {
  id: number;
  taskId: string;
  major: number;
  minor: number;
  reason: string;
  author: string;
  harness: string;
  createdAt: string;
  chars: number;
  content?: string;
}

export type TicketUpdateCategory = "status" | "note" | "commit" | "gate" | "claim" | "update" | "created";

export interface TicketUpdateItem {
  id: string;
  category: TicketUpdateCategory;
  title: string;
  body: string;
  actor: string;
  harness: string;
  timestamp: string;
  meta?: string;
  badge?: string;
  badgeTone?: "neutral" | "accent" | "info" | "success" | "warn" | "danger";
}

export interface BoardStats {
  total: number;
  byStatus: Record<string, number>;
}

export interface PriorityGoal {
  id: string;
  title: string;
  color: string;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface PriorityItem {
  id: string;
  kind: "freeform" | "ticket" | string;
  taskId: string | null;
  title: string;
  note: string;
  goalId: string | null;
  position: number;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A period on the program calendar (db::PlanPeriod): these goals and tickets, from start to end (inclusive). */
export interface PlanPeriod {
  id: string;
  title: string;
  startDate: string;
  endDate: string;
  color: string;
  note: string;
  goalIds: string[];
  taskIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface PeriodInput {
  title: string;
  startDate: string;
  endDate: string;
  color?: string | null;
  note?: string | null;
}

export interface PriorityBoardData {
  goals: PriorityGoal[];
  items: PriorityItem[];
}

export const PRIORITIES: Priority[] = ["urgent", "high", "normal", "low"];
