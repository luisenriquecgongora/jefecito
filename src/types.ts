export type Priority = "P0" | "P1" | "P2" | "P3";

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
  description: string;
  ticketPrefix: string;
  workflowPolicy: string;
  workflowMode: string;
  devBranch: string;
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
  sessionId: string;
  acceptance: string;
  notes: string;
  claimedBy: string;
  leaseExpiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
  startedAt?: string | null;
  completedAt?: string | null;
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

export interface GitCommit {
  hash: string;
  shortHash?: string;
  short_hash?: string;
  author: string;
  date: string;
  subject: string;
  refs: string;
  branch: string;
}

export type CopyMode = "ref" | "prompt" | "continuation" | "handoff" | "coordinator";

export type DetailTab = "details" | "plan" | "updates" | "git";

/** A ticket's plan or proposal: one Markdown document, shown in the Plan tab. */
export interface TaskPlan {
  taskId: string;
  content: string;
  updatedBy: string;
  updatedHarness: string;
  updatedAt: string;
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

export const PRIORITIES: Priority[] = ["P0","P1","P2","P3"];
