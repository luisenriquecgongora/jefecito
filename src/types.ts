export type Priority = "P0" | "P1" | "P2" | "P3";

export interface ProjectStatus {
  key: string;
  label: string;
  color: string;
  position: number;
  isDone: boolean;
  isCancelled: boolean;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  lastOpenedAt?: string | null;
  primaryPath: string;
  paths: string[];
  statuses: ProjectStatus[];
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

export interface BoardStats {
  total: number;
  byStatus: Record<string, number>;
}

export const PRIORITIES: Priority[] = ["P0","P1","P2","P3"];
