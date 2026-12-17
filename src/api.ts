import { invoke } from "@tauri-apps/api/core";
import { BoardStats, GitCommit, PlanComment, PlanVersion, StepStatus, Task, TaskEvent, TaskPlan, TaskStep, TrashItem } from "./types";

/** How a plan save is filed: decided by how much changed, a correction (Amend N.k), or a new plan (Plan N+1). */
export type PlanSaveMode = "auto" | "amend" | "new";

export const api = {
  listTasks: (status?: string, repo?: string, q?: string, projectId?: string) => invoke<Task[]>("list_tasks", { status, repo, q, projectId }),
  getTask: (id: string) => invoke<Task | null>("get_task", { id }),
  createTask: (input: Partial<Task> & { title: string }) => invoke<Task>("create_task", { input }),
  createTasksBulk: (inputs: Array<Partial<Task> & { title: string }>) => invoke<Task[]>("create_tasks_bulk", { inputs }),
  updateTask: (id: string, patch: Partial<Task>) => invoke<Task | null>("update_task", { id, patch }),
  /** Save the manual top-to-bottom order of one board column's cards. */
  reorderTasks: (projectId: string, status: string, orderedIds: string[]) =>
    invoke<void>("reorder_tasks", { projectId, status, orderedIds }),
  addTaskNote: (id: string, note: string, append = true, actor = "user", harness = "ui") =>
    invoke<Task | null>("add_task_note", { id, note, append, actor, harness }),
  getTaskPlan: (taskId: string) => invoke<TaskPlan | null>("get_task_plan", { taskId }),
  setTaskPlan: (taskId: string, content: string, reason = "", mode: PlanSaveMode = "auto") =>
    invoke<TaskPlan | null>("set_task_plan", { taskId, content, reason, mode }),
  listPlanVersions: (taskId: string) => invoke<PlanVersion[]>("list_plan_versions", { taskId }),
  getPlanVersion: (id: number) => invoke<PlanVersion | null>("get_plan_version", { id }),
  listTaskSteps: (taskId: string) => invoke<TaskStep[]>("list_task_steps", { taskId }),
  addTaskStep: (taskId: string, title: string, stepHarness = "") => invoke<TaskStep | null>("add_task_step", { taskId, title, stepHarness }),
  updateTaskStep: (stepId: string, patch: { title?: string; status?: StepStatus; harness?: string; note?: string }) =>
    invoke<TaskStep | null>("update_task_step", { stepId, patch }),
  deleteTaskStep: (stepId: string) => invoke<boolean>("delete_task_step", { stepId }),
  reorderTaskSteps: (taskId: string, orderedIds: string[]) => invoke<TaskStep[]>("reorder_task_steps", { taskId, orderedIds }),
  listPlanComments: (taskId: string) => invoke<PlanComment[]>("list_plan_comments", { taskId }),
  addPlanComment: (taskId: string, quote: string, prefix: string, suffix: string, section: string, body: string) =>
    invoke<PlanComment | null>("add_plan_comment", { taskId, quote, prefix, suffix, section, body }),
  setPlanCommentStatus: (commentId: string, status: "open" | "resolved") =>
    invoke<PlanComment | null>("set_plan_comment_status", { commentId, status }),
  resolveAllPlanComments: (taskId: string) => invoke<number>("resolve_all_plan_comments", { taskId }),
  deletePlanComment: (commentId: string) => invoke<boolean>("delete_plan_comment", { commentId }),
  openExternalUrl: (url: string) => invoke<void>("open_external_url", { url }),
  deleteTask: (id: string) => invoke<boolean>("delete_task", { id }),
  /** Tickets deleted on a board (or every board), newest first. Deleting moves a ticket here. */
  listTrash: (projectId: string | null) => invoke<TrashItem[]>("list_trash", { projectId }),
  /** Puts a deleted ticket back with its steps, plan, screens and history. */
  restoreFromTrash: (id: string) => invoke<Task | null>("restore_from_trash", { id }),
  /** Deletes for good: one ticket (id) or the whole Trash of a board (projectId, null = all). */
  purgeTrash: (id: string | null, projectId: string | null) => invoke<number>("purge_trash", { id, projectId }),
  /** Send finished tickets to Archive (true) or restore them to the board (false). Nothing is deleted. */
  setTasksArchived: (ids: string[], archived: boolean) => invoke<number>("set_tasks_archived", { ids, archived }),
  /** Each ticket's pull request and CI state (cached two minutes per board by the backend). */
  ticketPrs: (projectId: string, force = false) =>
    invoke<{ byTask: Record<string, import("./cardSignals").PullRequest>; warnings: string[] }>("ticket_prs", { projectId, force }),
  /** The board's newest events made by agents, the CLI or the API, newest first. */
  boardActivity: (projectId: string, limit = 100) => invoke<import("./cardSignals").ActivityItem[]>("board_activity", { projectId, limit }),
  /** Keeps one ticket and folds the others into it (they go to the cancelled column). */
  mergeTasks: (keepId: string, ids: string[]) =>
    invoke<{ kept: Task; merged: string[]; movedScreens: number; movedChildren: number; skippedChildren: string[] } | null>("merge_tasks", { keepId, ids }),
  claimTask: (id: string, actor?: string, harness?: string, sessionId?: string, leaseMinutes?: number) =>
    invoke<Task | null>("claim_task", { id, actor, harness, sessionId, leaseMinutes }),
  nextTask: (repo?: string, projectId?: string, epic?: string) => invoke<Task | null>("next_task", { repo, projectId, epic }),
  setTaskParent: (id: string, parentId: string | null) => invoke<Task | null>("set_task_parent", { id, parentId }),
  listChildren: (parentId: string) => invoke<Task[]>("list_children", { parentId }),
  stats: (projectId?: string) => invoke<BoardStats>("board_stats", { projectId }),
  events: (taskId: string) => invoke<TaskEvent[]>("list_events", { taskId }),
  dbInfo: () => invoke<string>("db_info"),
  listProjects: () => invoke<import("./types").Project[]>("list_projects"),
  createProject: (input: { name: string; description?: string; paths?: string[]; ticketPrefix?: string }) => invoke<import("./types").Project>("create_project", { input }),
  openProject: (id: string) => invoke<import("./types").Project | null>("open_project", { id }),
  renameProject: (id: string, name: string) => invoke<import("./types").Project | null>("rename_project", { id, name }),
  setProjectPrefix: (id: string, prefix: string) => invoke<import("./types").Project | null>("set_project_prefix", { id, prefix }),
  setProjectWorkflowPolicy: (id: string, workflowPolicy: string, workflowMode: string, devBranch: string, protectedBranches: string) =>
    invoke<import("./types").Project | null>("set_project_workflow_policy", { id, workflowPolicy, workflowMode, devBranch, protectedBranches }),
  exportProjectWorkflowMd: (id: string) => invoke<string>("export_project_workflow_md", { id }),
  requestTaskApproval: (taskId: string, gateKey: string, targetBranch: string, summary: string, actor?: string, harness?: string) =>
    invoke<import("./types").TaskApproval | null>("request_task_approval", { taskId, gateKey, targetBranch, summary, actor, harness }),
  listTaskApprovals: (taskId?: string, projectId?: string, status?: string) =>
    invoke<import("./types").TaskApproval[]>("list_task_approvals", { taskId, projectId, status }),
  decideTaskApproval: (approvalId: string, decision: "approved" | "rejected", note?: string, actor?: string) =>
    invoke<import("./types").TaskApproval | null>("decide_task_approval", { approvalId, decision, note, actor }),
  addProjectPath: (projectId: string, path: string) => invoke<import("./types").Project | null>("add_project_path", { projectId, path }),
  removeProjectPath: (projectId: string, path: string) => invoke<import("./types").Project | null>("remove_project_path", { projectId, path }),
  setPrimaryProjectPath: (projectId: string, path: string) => invoke<import("./types").Project | null>("set_primary_project_path", { projectId, path }),
  updateProjectPath: (projectId: string, oldPath: string, newPath: string) => invoke<import("./types").Project | null>("update_project_path", { projectId, oldPath, newPath }),
  getActiveProject: () => invoke<string | null>("get_active_project"),
  setActiveProject: (id: string) => invoke<string | null>("set_active_project", { id }),
  reorderProjects: (projectIds: string[]) => invoke<import("./types").Project[]>("reorder_projects", { projectIds }),
  setProjectStatuses: (projectId: string, statuses: import("./types").ProjectStatus[]) => invoke<import("./types").Project | null>("set_project_statuses", { projectId, statuses }),
  migrateProjectStatuses: (projectId: string, statuses: import("./types").ProjectStatus[], migrations: Record<string, string>) =>
    invoke<import("./types").Project | null>("migrate_project_statuses", { projectId, statuses, migrations }),
  gitHistory: (taskId: string) => invoke<GitCommit[]>("git_history", { taskId }),
  projectRepos: (projectId: string) => invoke<import("./types").ProjectRepos>("project_repos", { projectId }),
  projectMatrix: (projectId: string) => invoke<import("./types").PromotionMatrix>("project_matrix", { projectId }),
  repoBranches: (projectId: string, repo?: string) => invoke<import("./types").RepoBranches>("repo_branches", { projectId, repo }),
  projectGraph: (projectId: string, repo?: string, limit?: number, allBranches?: boolean) =>
    invoke<import("./types").RepoGraph>("project_graph", { projectId, repo, limit, allBranches }),
  syncDeployments: (projectId: string) => invoke<import("./types").DeploySyncReport>("sync_deployments", { projectId }),
  markDeployed: (projectId: string, repo: string, environment: string, rev: string, note?: string) =>
    invoke<import("./types").Deployment>("mark_deployed", { projectId, repo, environment, rev, note }),
  ticketTrace: (taskId: string) => invoke<import("./types").TicketTrace>("ticket_trace", { taskId }),
  logFromUi: (level: string, message: string, context?: string) => invoke<void>("log_from_ui", { level, message, context }),
  openLogsFolder: () => invoke<void>("open_logs_folder"),
  terminalOpen: (taskId: string, cols: number, rows: number) => invoke<import("./types").TerminalSnapshot>("terminal_open", { taskId, cols, rows }),
  terminalWrite: (taskId: string, data: string) => invoke<void>("terminal_write", { taskId, data }),
  terminalResize: (taskId: string, cols: number, rows: number) => invoke<void>("terminal_resize", { taskId, cols, rows }),
  terminalClose: (taskId: string) => invoke<boolean>("terminal_close", { taskId }),
  terminalList: () => invoke<string[]>("terminal_list"),
  dataStamp: () => invoke<string>("data_stamp"),
  terminalTails: (lines: number) => invoke<Record<string, import("./terminalState").TerminalTail>>("terminal_tails", { lines }),
  listLocalModels: () => invoke<string[]>("list_local_models"),
  listEmilianoModels: () => invoke<Array<{ name: string; size: string; source: string }>>("list_emiliano_models"),
  pullLocalModel: (model: string) => invoke<string>("pull_local_model", { model }),
  explainSelection: (selection: string, context: string, taskTitle: string, model?: string) =>
    invoke<{ explanation: string; model: string; provider: string }>("explain_selection", { selection, context, taskTitle, model }),
  /** Police station outside the office: open Dependabot / secret-scanning alerts per repo (null = off or unreadable). */
  securityAlerts: (projectId: string, force = false) =>
    invoke<{ repos: { repo: string; dependabot: number | null; secrets: number | null }[]; warnings: string[] }>("security_alerts", { projectId, force }),
  /** University outside the office: the agent skills this board's agents can use. */
  projectSkills: (projectId: string) => invoke<{ name: string; description: string; source: string }[]>("project_skills", { projectId }),
  /** Server room in the office basement: API, terminal daemon, database, Trash and Underground counts. */
  systemHealth: () => invoke<import("./basement").SystemHealth>("system_health"),
  /** Send a board to the Underground (true) or bring it back up (false). */
  /** Research room: the curiosity switch, its topics and daily budget (only from the app, never over HTTP). */
  setProjectCuriosity: (id: string, enabled: boolean, topics: string, budget: number) =>
    invoke<import("./types").Project | null>("set_project_curiosity", { id, enabled, topics, budget }),
  curiosityToday: (projectId: string) => invoke<import("./outside").CuriosityToday | null>("curiosity_today", { projectId }),
  /** The hidden ticket behind a board column's terminal (created the first time). */
  listPeriods: () => invoke<import("./types").PlanPeriod[]>("list_periods"),
  createPeriod: (input: import("./types").PeriodInput) => invoke<import("./types").PlanPeriod>("create_period", { input }),
  updatePeriod: (id: string, input: import("./types").PeriodInput) => invoke<import("./types").PlanPeriod | null>("update_period", { id, input }),
  deletePeriod: (id: string) => invoke<boolean>("delete_period", { id }),
  setPeriodLink: (periodId: string, kind: "goal" | "task", itemId: string, on: boolean) =>
    invoke<import("./types").PlanPeriod | null>("set_period_link", { periodId, kind, itemId, on }),
  columnTicket: (projectId: string, statusKey: string) => invoke<import("./types").Task>("column_ticket", { projectId, statusKey }),
  listColumnTerminals: (projectId: string) => invoke<{ statusKey: string; taskId: string }[]>("list_column_terminals", { projectId }),
  /** A person accepts an agent's research proposal: it becomes an ordinary task. */
  acceptProposal: (id: string) => invoke<import("./types").Task | null>("accept_proposal", { id }),
  setProjectHidden: (id: string, hidden: boolean) => invoke<import("./types").Project | null>("set_project_hidden", { id, hidden }),
  setProjectBoard: (id: string, preset: string, disabledFeatures: string[]) => invoke<import("./types").Project | null>("set_project_board", { id, preset, disabledFeatures }),
  setProjectTerminalPreview: (id: string, lines: number) => invoke<import("./types").Project | null>("set_project_terminal_preview", { id, lines }),
  openTerminalWindow: (taskId: string, title: string) => invoke<void>("open_terminal_window", { taskId, title }),
  writeTicketPrompt: (taskId: string, content: string) => invoke<string>("write_ticket_prompt", { taskId, content }),
  harnessStart: (taskId: string, harness: string, cwd: string, sessionId?: string) =>
    invoke<import("./terminalState").HarnessSession>("harness_start", { taskId, harness, cwd, sessionId: sessionId || null }),
  harnessResume: (taskId: string, harness: string, cwd: string) =>
    invoke<import("./terminalState").HarnessSession | null>("harness_resume", { taskId, harness, cwd }),
  restoreCandidates: (hours: number) =>
    invoke<{ ready: boolean; running: string[]; ended: import("./terminalState").HarnessSession[] }>("restore_candidates", { hours }),
  harnessHandoff: (taskId: string, harness: string, cwd: string) =>
    invoke<{ path: string; harness: string; sessionId: string; turns: number; notes: number }>("harness_handoff", { taskId, harness, cwd }),
  aiUsage: (hours?: number) => invoke<import("./aiUsage").SessionUsage[]>("ai_usage", { hours }),
  harnessSessions: (taskId: string) => invoke<import("./terminalState").HarnessSession[]>("harness_sessions", { taskId }),
  listTaskScreens: (taskId: string) => invoke<import("./types").TaskScreen[]>("list_task_screens", { taskId }),
  /** `source` says how the image came in (paste, drop, file, new-task); it is shown on the shot. */
  addTaskScreenFile: (taskId: string, path: string, kind: string, caption = "", source?: string) =>
    invoke<import("./types").TaskScreen | null>("add_task_screen_file", { taskId, path, kind, caption, source }),
  addTaskScreenData: (taskId: string, data: string, kind: string, caption = "", source?: string) =>
    invoke<import("./types").TaskScreen | null>("add_task_screen_data", { taskId, data, kind, caption, source }),
  readTaskScreen: (id: string) => invoke<string | null>("read_task_screen", { id }),
  /** The small copy shown on cards; null until one was saved. */
  readTaskScreenThumb: (id: string) => invoke<string | null>("read_task_screen_thumb", { id }),
  saveTaskScreenThumb: (id: string, data: string) => invoke<boolean>("save_task_screen_thumb", { id, data }),
  readTaskBoard: (taskId: string) => invoke<string | null>("read_task_board", { taskId }),
  saveTaskBoard: (taskId: string, data: string) => invoke<number>("save_task_board", { taskId, data }),
  updateTaskScreen: (id: string, kind: string, caption: string) => invoke<import("./types").TaskScreen | null>("update_task_screen", { id, kind, caption }),
  deleteTaskScreen: (id: string) => invoke<boolean>("delete_task_screen", { id }),
  getPriorityBoard: () => invoke<import("./types").PriorityBoardData>("get_priority_board"),
  addPriorityGoal: (title: string, color?: string) => invoke<import("./types").PriorityGoal>("add_priority_goal", { title, color: color || null }),
  deletePriorityGoal: (id: string) => invoke<boolean>("delete_priority_goal", { id }),
  addPriorityItem: (opts: { kind?: string; taskId?: string | null; title?: string; note?: string; goalId?: string | null; toTop?: boolean }) =>
    invoke<import("./types").PriorityItem>("add_priority_item", {
      kind: opts.kind || (opts.taskId ? "ticket" : "freeform"),
      taskId: opts.taskId || null,
      title: opts.title || "",
      note: opts.note || null,
      goalId: opts.goalId || null,
      toTop: Boolean(opts.toTop),
    }),
  updatePriorityItem: (id: string, patch: { title?: string; note?: string; goalId?: string | null; completed?: boolean }) =>
    invoke<import("./types").PriorityItem | null>("update_priority_item", {
      id,
      title: patch.title !== undefined ? patch.title : null,
      note: patch.note !== undefined ? patch.note : null,
      goalId: patch.goalId === undefined ? null : (patch.goalId ?? ""),
      completed: patch.completed !== undefined ? patch.completed : null,
    }),
  reorderPriorityItems: (ids: string[]) => invoke<import("./types").PriorityItem[]>("reorder_priority_items", { ids }),
  deletePriorityItem: (id: string) => invoke<boolean>("delete_priority_item", { id }),
  clearCompletedPriorityItems: () => invoke<number>("clear_completed_priority_items"),
};
