import { invoke } from "@tauri-apps/api/core";
import { BoardStats, Task, TaskEvent } from "./types";

export const api = {
  listTasks: (status?: string, repo?: string, q?: string, projectId?: string) => invoke<Task[]>("list_tasks", { status, repo, q, projectId }),
  getTask: (id: string) => invoke<Task | null>("get_task", { id }),
  createTask: (input: Partial<Task> & { title: string }) => invoke<Task>("create_task", { input }),
  updateTask: (id: string, patch: Partial<Task>) => invoke<Task | null>("update_task", { id, patch }),
  deleteTask: (id: string) => invoke<boolean>("delete_task", { id }),
  claimTask: (id: string, actor?: string, harness?: string, sessionId?: string, leaseMinutes?: number) =>
    invoke<Task | null>("claim_task", { id, actor, harness, sessionId, leaseMinutes }),
  nextTask: (repo?: string, projectId?: string) => invoke<Task | null>("next_task", { repo, projectId }),
  stats: (projectId?: string) => invoke<BoardStats>("board_stats", { projectId }),
  events: (taskId: string) => invoke<TaskEvent[]>("list_events", { taskId }),
  dbInfo: () => invoke<string>("db_info"),
  listProjects: () => invoke<import("./types").Project[]>("list_projects"),
  createProject: (input: { name: string; description?: string; paths?: string[] }) => invoke<import("./types").Project>("create_project", { input }),
  openProject: (id: string) => invoke<import("./types").Project | null>("open_project", { id }),
  renameProject: (id: string, name: string) => invoke<import("./types").Project | null>("rename_project", { id, name }),
  addProjectPath: (projectId: string, path: string) => invoke<import("./types").Project | null>("add_project_path", { projectId, path }),
  removeProjectPath: (projectId: string, path: string) => invoke<import("./types").Project | null>("remove_project_path", { projectId, path }),
  setPrimaryProjectPath: (projectId: string, path: string) => invoke<import("./types").Project | null>("set_primary_project_path", { projectId, path }),
  updateProjectPath: (projectId: string, oldPath: string, newPath: string) => invoke<import("./types").Project | null>("update_project_path", { projectId, oldPath, newPath }),
  getActiveProject: () => invoke<string | null>("get_active_project"),
  setActiveProject: (id: string) => invoke<string | null>("set_active_project", { id }),
  setProjectStatuses: (projectId: string, statuses: import("./types").ProjectStatus[]) => invoke<import("./types").Project | null>("set_project_statuses", { projectId, statuses }),
  gitHistory: (taskId: string) => invoke<any[]>("git_history", { taskId }),
};
