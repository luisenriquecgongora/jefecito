#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod api;
mod db;
mod logger;
mod deploy;
mod terminal;
mod ptyd;
mod sessions;
mod transcripts;
mod usage;
mod screens;
mod boards;
mod prs;
mod workspace;
mod health;
mod security;
mod skills;

use db::{BoardStats, GateCheckResult, PlanComment, Project, ProjectInput, StepPatch, Task, TaskApproval, TaskEvent, TaskInput, TaskPatch, TaskPlan, TaskStep};
use serde::Serialize;
use tauri::{Emitter, Manager, menu::{MenuBuilder, SubmenuBuilder}};

#[derive(Serialize)]
struct ApiError { message: String }
impl From<rusqlite::Error> for ApiError {
    fn from(e: rusqlite::Error) -> Self { ApiError { message: e.to_string() } }
}
impl From<String> for ApiError {
    fn from(message: String) -> Self { ApiError { message } }
}

async fn run_blocking<T, F>(f: F) -> Result<T, ApiError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, ApiError> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| ApiError { message: e.to_string() })?
}

#[tauri::command]
async fn list_tasks(status: Option<String>, repo: Option<String>, q: Option<String>, project_id: Option<String>) -> Result<Vec<Task>, ApiError> {
    run_blocking(move || db::list_tasks(status, repo, q, project_id).map_err(Into::into)).await
}

#[tauri::command]
async fn get_task(id: String) -> Result<Option<Task>, ApiError> {
    run_blocking(move || db::get_task(&id).map_err(Into::into)).await
}

#[tauri::command]
async fn create_task(input: TaskInput) -> Result<Task, ApiError> {
    run_blocking(move || db::create_task(input, "user", "ui").map_err(Into::into)).await
}

#[tauri::command]
async fn create_tasks_bulk(inputs: Vec<TaskInput>) -> Result<Vec<Task>, ApiError> {
    run_blocking(move || db::create_tasks_bulk(inputs, "user", "ui").map_err(Into::into)).await
}

#[tauri::command]
async fn update_task(id: String, patch: TaskPatch) -> Result<Option<Task>, ApiError> {
    run_blocking(move || db::update_task(&id, patch, "user", "ui").map_err(Into::into)).await
}

#[tauri::command]
async fn reorder_tasks(project_id: String, status: String, ordered_ids: Vec<String>) -> Result<(), ApiError> {
    run_blocking(move || db::reorder_tasks(&project_id, &status, &ordered_ids).map_err(Into::into)).await
}

#[tauri::command]
async fn get_task_plan(task_id: String) -> Result<Option<TaskPlan>, ApiError> {
    run_blocking(move || db::get_task_plan(&task_id).map_err(Into::into)).await
}

#[tauri::command]
async fn set_task_plan(task_id: String, content: String, reason: Option<String>, mode: Option<String>) -> Result<Option<TaskPlan>, ApiError> {
    run_blocking(move || {
        let mode = db::PlanSaveMode::parse(mode.as_deref().unwrap_or(""))?;
        db::set_task_plan_with(&task_id, &content, "user", "ui", reason.as_deref().unwrap_or(""), mode).map_err(Into::into)
    }).await
}

#[tauri::command]
async fn list_plan_versions(task_id: String) -> Result<Vec<db::PlanVersion>, ApiError> {
    run_blocking(move || db::list_plan_versions(&task_id).map_err(Into::into)).await
}

#[tauri::command]
async fn get_plan_version(id: i64) -> Result<Option<db::PlanVersion>, ApiError> {
    run_blocking(move || db::get_plan_version(id).map_err(Into::into)).await
}

#[tauri::command]
async fn list_task_steps(task_id: String) -> Result<Vec<TaskStep>, ApiError> {
    run_blocking(move || db::list_task_steps(&task_id).map_err(Into::into)).await
}

#[tauri::command]
async fn add_task_step(task_id: String, title: String, step_harness: Option<String>) -> Result<Option<TaskStep>, ApiError> {
    run_blocking(move || db::add_task_step(&task_id, &title, step_harness.as_deref().unwrap_or(""), "user", "ui").map_err(Into::into)).await
}

#[tauri::command]
async fn update_task_step(step_id: String, patch: StepPatch) -> Result<Option<TaskStep>, ApiError> {
    run_blocking(move || db::update_task_step(&step_id, patch, "user", "ui").map_err(Into::into)).await
}

#[tauri::command]
async fn delete_task_step(step_id: String) -> Result<bool, ApiError> {
    run_blocking(move || db::delete_task_step(&step_id).map_err(Into::into)).await
}

#[tauri::command]
async fn reorder_task_steps(task_id: String, ordered_ids: Vec<String>) -> Result<Vec<TaskStep>, ApiError> {
    run_blocking(move || db::reorder_task_steps(&task_id, &ordered_ids).map_err(Into::into)).await
}

#[tauri::command]
async fn list_plan_comments(task_id: String) -> Result<Vec<PlanComment>, ApiError> {
    run_blocking(move || db::list_plan_comments(&task_id).map_err(Into::into)).await
}

#[tauri::command]
async fn add_plan_comment(
    task_id: String,
    quote: String,
    prefix: String,
    suffix: String,
    section: String,
    body: String,
) -> Result<Option<PlanComment>, ApiError> {
    run_blocking(move || db::add_plan_comment(&task_id, &quote, &prefix, &suffix, &section, &body, "user", "ui").map_err(Into::into)).await
}

#[tauri::command]
async fn set_plan_comment_status(comment_id: String, status: String) -> Result<Option<PlanComment>, ApiError> {
    run_blocking(move || db::set_plan_comment_status(&comment_id, &status, "user", "ui").map_err(Into::into)).await
}

#[tauri::command]
async fn resolve_all_plan_comments(task_id: String) -> Result<usize, ApiError> {
    run_blocking(move || db::resolve_all_plan_comments(&task_id, "user", "ui").map_err(Into::into)).await
}

#[tauri::command]
async fn delete_plan_comment(comment_id: String) -> Result<bool, ApiError> {
    run_blocking(move || db::delete_plan_comment(&comment_id).map_err(Into::into)).await
}

/// Open a web link from a rendered plan in the system browser. Only http(s) URLs are accepted.
#[tauri::command]
fn open_external_url(url: String) -> Result<(), ApiError> {
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://")) || url.chars().any(|c| c.is_whitespace() || c == '"') {
        return Err(ApiError { message: "only http(s) links can be opened".into() });
    }
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("explorer").arg(&url).spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg(&url).spawn();
    }
    #[cfg(target_os = "linux")]
    {
        let _ = std::process::Command::new("xdg-open").arg(&url).spawn();
    }
    Ok(())
}

#[tauri::command]
async fn add_task_note(id: String, note: String, append: Option<bool>, actor: Option<String>, harness: Option<String>) -> Result<Option<Task>, ApiError> {
    run_blocking(move || {
        db::add_task_note(
            &id,
            &note,
            append.unwrap_or(true),
            &actor.unwrap_or_else(|| "user".into()),
            &harness.unwrap_or_else(|| "ui".into()),
        ).map_err(Into::into)
    }).await
}

#[tauri::command]
async fn set_tasks_archived(ids: Vec<String>, archived: bool) -> Result<usize, ApiError> {
    run_blocking(move || db::set_tasks_archived(&ids, archived, "user", "ui").map_err(Into::into)).await
}

#[tauri::command]
async fn delete_task(id: String) -> Result<bool, ApiError> {
    run_blocking(move || db::delete_task(&id).map_err(Into::into)).await
}

#[tauri::command]
async fn list_trash(project_id: Option<String>) -> Result<Vec<db::TrashItem>, ApiError> {
    run_blocking(move || db::list_trash(project_id).map_err(Into::into)).await
}

#[tauri::command]
async fn restore_from_trash(id: String) -> Result<Option<db::Task>, ApiError> {
    run_blocking(move || db::restore_from_trash(&id, "user", "ui").map_err(Into::into)).await
}

#[tauri::command]
async fn purge_trash(id: Option<String>, project_id: Option<String>) -> Result<usize, ApiError> {
    run_blocking(move || db::purge_trash(id.as_deref(), project_id).map_err(Into::into)).await
}

#[tauri::command]
async fn claim_task(id: String, actor: Option<String>, harness: Option<String>, session_id: Option<String>, lease_minutes: Option<i64>) -> Result<Option<Task>, ApiError> {
    run_blocking(move || {
        db::claim_task(
            &id,
            &actor.unwrap_or_else(|| "user".into()),
            &harness.unwrap_or_else(|| "ui".into()),
            &session_id.unwrap_or_else(|| "".into()),
            lease_minutes.unwrap_or(60),
        ).map_err(Into::into)
    }).await
}

#[tauri::command]
async fn next_task(repo: Option<String>, project_id: Option<String>, epic: Option<String>) -> Result<Option<Task>, ApiError> {
    run_blocking(move || db::next_task(repo, project_id, epic).map_err(Into::into)).await
}

#[tauri::command]
async fn board_stats(project_id: Option<String>) -> Result<BoardStats, ApiError> {
    run_blocking(move || db::stats(project_id).map_err(Into::into)).await
}

#[tauri::command]
async fn list_events(task_id: String) -> Result<Vec<TaskEvent>, ApiError> {
    run_blocking(move || db::list_events(&task_id).map_err(Into::into)).await
}

#[tauri::command]
async fn project_repos(project_id: String) -> Result<workspace::ProjectRepos, ApiError> {
    run_blocking(move || workspace::project_repos(&project_id).map_err(Into::into)).await
}
#[tauri::command]
async fn ticket_trace(task_id: String) -> Result<workspace::TicketTrace, ApiError> {
    run_blocking(move || workspace::ticket_trace(&task_id).map_err(Into::into)).await
}
#[tauri::command]
async fn set_task_parent(id: String, parent_id: Option<String>) -> Result<Option<Task>, ApiError> {
    run_blocking(move || db::set_task_parent(&id, parent_id, "user", "ui").map_err(Into::into)).await
}
#[tauri::command]
async fn list_children(parent_id: String) -> Result<Vec<Task>, ApiError> {
    run_blocking(move || db::list_children(&parent_id).map_err(Into::into)).await
}
#[tauri::command]
async fn repo_branches(project_id: String, repo: Option<String>) -> Result<workspace::RepoBranches, ApiError> {
    run_blocking(move || workspace::repo_branches(&project_id, repo).map_err(Into::into)).await
}

#[tauri::command]
async fn project_graph(project_id: String, repo: Option<String>, limit: Option<usize>, all_branches: Option<bool>) -> Result<workspace::RepoGraph, ApiError> {
    run_blocking(move || workspace::project_graph(&project_id, repo, limit, all_branches.unwrap_or(false)).map_err(Into::into)).await
}
#[tauri::command]
async fn sync_deployments(project_id: String) -> Result<deploy::SyncReport, ApiError> {
    run_blocking(move || deploy::sync_github(&project_id).map_err(Into::into)).await
}
#[tauri::command]
async fn mark_deployed(project_id: String, repo: String, environment: String, rev: String, note: Option<String>) -> Result<db::Deployment, ApiError> {
    run_blocking(move || deploy::mark_deployed(&project_id, &repo, &environment, &rev, "manual", "user", &note.unwrap_or_default()).map_err(Into::into)).await
}
#[tauri::command]
async fn list_deployments(project_id: String, repo: Option<String>, environment: Option<String>, limit: Option<usize>) -> Result<Vec<db::Deployment>, ApiError> {
    run_blocking(move || db::list_deployments(&project_id, repo, environment, limit.unwrap_or(100)).map_err(Into::into)).await
}
#[tauri::command]
async fn project_matrix(project_id: String) -> Result<workspace::PromotionMatrix, ApiError> {
    run_blocking(move || workspace::project_matrix(&project_id).map_err(Into::into)).await
}
#[tauri::command]
async fn git_history(task_id: String) -> Result<Vec<db::GitCommit>, ApiError> {
    run_blocking(move || db::git_history(&task_id).map_err(Into::into)).await
}

#[tauri::command]
fn db_info() -> Result<String, ApiError> {
    Ok(db::db_path().to_string_lossy().to_string())
}

#[tauri::command]
async fn list_projects() -> Result<Vec<Project>, ApiError> {
    run_blocking(|| db::list_projects().map_err(Into::into)).await
}
#[tauri::command]
async fn create_project(input: ProjectInput) -> Result<Project, ApiError> {
    run_blocking(move || db::create_project(input).map_err(Into::into)).await
}
#[tauri::command]
async fn open_project(id: String) -> Result<Option<Project>, ApiError> {
    run_blocking(move || db::open_project(&id).map_err(Into::into)).await
}
#[tauri::command]
async fn rename_project(id: String, name: String) -> Result<Option<Project>, ApiError> {
    run_blocking(move || db::rename_project(&id, &name).map_err(Into::into)).await
}
#[tauri::command]
async fn set_project_prefix(id: String, prefix: String) -> Result<Option<Project>, ApiError> {
    run_blocking(move || db::set_project_prefix(&id, &prefix).map_err(Into::into)).await
}
#[tauri::command]
async fn set_project_workflow_policy(
    id: String,
    workflow_policy: String,
    workflow_mode: String,
    dev_branch: String,
    protected_branches: String,
) -> Result<Option<Project>, ApiError> {
    run_blocking(move || db::set_project_workflow_policy(&id, &workflow_policy, &workflow_mode, &dev_branch, &protected_branches).map_err(Into::into)).await
}
#[tauri::command]
async fn export_project_workflow_md(id: String) -> Result<String, ApiError> {
    run_blocking(move || db::export_project_workflow_md(&id).map_err(Into::into)).await
}
#[tauri::command]
async fn request_task_approval(
    task_id: String,
    gate_key: String,
    target_branch: String,
    summary: String,
    actor: Option<String>,
    harness: Option<String>,
) -> Result<Option<TaskApproval>, ApiError> {
    run_blocking(move || {
        db::request_task_approval(
            &task_id,
            &gate_key,
            &target_branch,
            &summary,
            &actor.unwrap_or_else(|| "user".into()),
            &harness.unwrap_or_else(|| "ui".into()),
        ).map_err(Into::into)
    }).await
}
#[tauri::command]
async fn list_task_approvals(task_id: Option<String>, project_id: Option<String>, status: Option<String>) -> Result<Vec<TaskApproval>, ApiError> {
    run_blocking(move || db::list_task_approvals(task_id, project_id, status).map_err(Into::into)).await
}
#[tauri::command]
async fn decide_task_approval(approval_id: String, decision: String, note: Option<String>, actor: Option<String>) -> Result<Option<TaskApproval>, ApiError> {
    run_blocking(move || {
        db::decide_task_approval(
            &approval_id,
            &decision,
            &note.unwrap_or_default(),
            &actor.unwrap_or_else(|| "user".into()),
        ).map_err(Into::into)
    }).await
}
#[tauri::command]
async fn check_gate(project_id: Option<String>, task_id: Option<String>, target_branch: String) -> Result<GateCheckResult, ApiError> {
    run_blocking(move || db::check_gate(project_id, task_id, &target_branch).map_err(Into::into)).await
}
#[tauri::command]
async fn set_project_statuses(project_id: String, statuses: Vec<db::ProjectStatus>) -> Result<Option<Project>, ApiError> {
    run_blocking(move || db::set_project_statuses(&project_id, statuses).map_err(Into::into)).await
}
#[tauri::command]
async fn migrate_project_statuses(
    project_id: String,
    statuses: Vec<db::ProjectStatus>,
    migrations: std::collections::HashMap<String, String>,
) -> Result<Option<Project>, ApiError> {
    run_blocking(move || db::set_project_statuses_with_migration(&project_id, statuses, migrations, "user", "ui").map_err(Into::into)).await
}
#[tauri::command]
async fn add_project_path(project_id: String, path: String) -> Result<Option<Project>, ApiError> {
    run_blocking(move || db::add_project_path(&project_id, &path).map_err(Into::into)).await
}
#[tauri::command]
async fn remove_project_path(project_id: String, path: String) -> Result<Option<Project>, ApiError> {
    run_blocking(move || db::remove_project_path(&project_id, &path).map_err(Into::into)).await
}
#[tauri::command]
async fn set_primary_project_path(project_id: String, path: String) -> Result<Option<Project>, ApiError> {
    run_blocking(move || db::set_primary_project_path(&project_id, &path).map_err(Into::into)).await
}
#[tauri::command]
async fn update_project_path(project_id: String, old_path: String, new_path: String) -> Result<Option<Project>, ApiError> {
    run_blocking(move || db::update_project_path(&project_id, &old_path, &new_path).map_err(Into::into)).await
}
#[tauri::command]
async fn get_active_project() -> Result<Option<String>, ApiError> {
    run_blocking(|| db::get_active_project_id().map_err(Into::into)).await
}
#[tauri::command]
async fn set_active_project(id: String) -> Result<Option<String>, ApiError> {
    run_blocking(move || db::set_active_project(&id).map_err(Into::into)).await
}
#[tauri::command]
async fn reorder_projects(project_ids: Vec<String>) -> Result<Vec<Project>, ApiError> {
    run_blocking(move || db::reorder_projects(&project_ids).map_err(Into::into)).await
}

#[tauri::command]
fn log_from_ui(level: String, message: String, context: Option<String>) {
    let ctx = context.map(|c| format!(" ({c})")).unwrap_or_default();
    logger::log(&level.to_uppercase(), "ui", &format!("{message}{ctx}"));
}

#[tauri::command]
fn open_logs_folder() -> Result<(), ApiError> {
    let path = logger::log_path();
    let folder = path.parent().unwrap_or(&path);
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("explorer").arg(folder).spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg(folder).spawn();
    }
    #[cfg(target_os = "linux")]
    {
        let _ = std::process::Command::new("xdg-open").arg(folder).spawn();
    }
    Ok(())
}

#[tauri::command]
async fn terminal_open(task_id: String, cols: u16, rows: u16) -> Result<terminal::Snapshot, ApiError> {
    run_blocking(move || {
        let task = db::get_task(&task_id)?.ok_or_else(|| ApiError { message: format!("task {task_id} not found") })?;
        let project_paths = db::list_projects()?
            .into_iter()
            .find(|p| p.id == task.project_id)
            .map(|p| std::iter::once(p.primary_path).chain(p.paths).collect::<Vec<_>>())
            .unwrap_or_default();
        let cwd = terminal::resolve_cwd(&task.repo_path, &project_paths, dirs::home_dir());
        let env = terminal::ticket_env(&task.id, &task.project_id, &task.branch, &cwd.to_string_lossy());
        terminal::open(&task.id, cwd, env, cols, rows).map_err(Into::into)
    }).await
}

#[tauri::command]
async fn terminal_write(task_id: String, data: String) -> Result<(), ApiError> {
    run_blocking(move || terminal::write(&task_id, &data).map_err(Into::into)).await
}

#[tauri::command]
async fn terminal_resize(task_id: String, cols: u16, rows: u16) -> Result<(), ApiError> {
    run_blocking(move || terminal::resize(&task_id, cols, rows).map_err(Into::into)).await
}

#[tauri::command]
async fn terminal_close(task_id: String) -> Result<bool, ApiError> {
    run_blocking(move || terminal::close(&task_id).map_err(Into::into)).await
}

/// Shows a ticket's terminal in its own window (focusing it if already open). The window loads
/// the same app; its label tells the page which ticket to attach to.
#[tauri::command]
async fn open_terminal_window(app: tauri::AppHandle, task_id: String, title: String) -> Result<(), ApiError> {
    let label = terminal::window_label(&task_id);
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    tauri::WebviewWindowBuilder::new(&app, &label, tauri::WebviewUrl::App("index.html".into()))
        .title(title)
        .inner_size(980.0, 640.0)
        .min_inner_size(520.0, 320.0)
        .disable_drag_drop_handler()
        .build()
        .map_err(|e| ApiError { message: e.to_string() })?;
    Ok(())
}

/// Writes a ticket's launch prompt to a file and returns its path (for "Start with ticket prompt").
#[tauri::command]
fn write_ticket_prompt(task_id: String, content: String) -> Result<String, ApiError> {
    terminal::write_prompt(&task_id, &content).map(|p| p.to_string_lossy().to_string()).map_err(Into::into)
}

/// Last `lines` readable lines and the state (working/waiting/plan/idle) of every running terminal.
#[tauri::command]
fn terminal_tails(lines: usize) -> std::collections::HashMap<String, terminal::TerminalTail> {
    terminal::tails(lines.min(db::MAX_TERMINAL_PREVIEW_LINES as usize))
}

#[tauri::command]
async fn list_local_models() -> Vec<String> {
    run_blocking(|| Ok::<Vec<String>, ApiError>(terminal::list_local_models())).await.unwrap_or_default()
}

#[tauri::command]
async fn list_emiliano_models() -> Vec<terminal::LocalModelInfo> {
    run_blocking(|| Ok::<Vec<terminal::LocalModelInfo>, ApiError>(terminal::list_emiliano_models())).await.unwrap_or_default()
}

#[tauri::command]
async fn pull_local_model(model: String) -> Result<String, ApiError> {
    run_blocking(move || terminal::pull_local_model(&model).map_err(ApiError::from)).await
}

#[tauri::command]
async fn explain_selection(selection: String, context: String, task_title: String, model: Option<String>) -> Result<terminal::ExplainResult, ApiError> {
    run_blocking(move || terminal::explain_selection(&selection, &context, &task_title, model.as_deref()).map_err(ApiError::from)).await
}

/// Switches board features off/on and records the preset the board was set up from.
#[tauri::command]
async fn list_periods() -> Result<Vec<db::PlanPeriod>, ApiError> {
    run_blocking(|| db::list_periods().map_err(Into::into)).await
}

#[tauri::command]
async fn create_period(input: db::PeriodInput) -> Result<db::PlanPeriod, ApiError> {
    run_blocking(move || db::create_period(&input).map_err(|e| ApiError { message: e })).await
}

#[tauri::command]
async fn update_period(id: String, input: db::PeriodInput) -> Result<Option<db::PlanPeriod>, ApiError> {
    run_blocking(move || db::update_period(&id, &input).map_err(|e| ApiError { message: e })).await
}

#[tauri::command]
async fn delete_period(id: String) -> Result<bool, ApiError> {
    run_blocking(move || db::delete_period(&id).map_err(Into::into)).await
}

#[tauri::command]
async fn set_period_link(period_id: String, kind: String, item_id: String, on: bool) -> Result<Option<db::PlanPeriod>, ApiError> {
    run_blocking(move || db::set_period_link(&period_id, &kind, &item_id, on).map_err(|e| ApiError { message: e })).await
}

#[tauri::command]
async fn column_ticket(project_id: String, status_key: String) -> Result<Task, ApiError> {
    run_blocking(move || db::column_ticket(&project_id, &status_key, "user").map_err(|e| ApiError { message: e })).await
}

#[tauri::command]
async fn list_column_terminals(project_id: String) -> Result<Vec<db::ColumnTerminal>, ApiError> {
    run_blocking(move || db::list_column_terminals(&project_id).map_err(Into::into)).await
}

#[tauri::command]
async fn set_project_curiosity(id: String, enabled: bool, topics: String, budget: i64) -> Result<Option<Project>, ApiError> {
    run_blocking(move || db::set_project_curiosity(&id, enabled, &topics, budget).map_err(Into::into)).await
}

#[tauri::command]
async fn curiosity_today(project_id: String) -> Result<Option<db::CuriosityToday>, ApiError> {
    run_blocking(move || db::curiosity_today(&project_id).map_err(Into::into)).await
}

#[tauri::command]
async fn accept_proposal(id: String) -> Result<Option<Task>, ApiError> {
    run_blocking(move || db::accept_proposal(&id, "user").map_err(Into::into)).await
}

#[tauri::command]
async fn set_project_hidden(id: String, hidden: bool) -> Result<Option<Project>, ApiError> {
    run_blocking(move || db::set_project_hidden(&id, hidden).map_err(Into::into)).await
}

#[tauri::command]
async fn set_project_board(id: String, preset: String, disabled_features: Vec<String>) -> Result<Option<Project>, ApiError> {
    run_blocking(move || db::set_project_board(&id, &preset, &disabled_features).map_err(Into::into)).await
}

#[tauri::command]
async fn set_project_terminal_preview(id: String, lines: i64) -> Result<Option<Project>, ApiError> {
    run_blocking(move || db::set_project_terminal_preview(&id, lines).map_err(Into::into)).await
}

/// Records a harness start for a ticket; for Claude returns the session id to pass as --session-id.
#[tauri::command]
async fn harness_start(task_id: String, harness: String, cwd: String, session_id: Option<String>) -> Result<sessions::HarnessSession, ApiError> {
    run_blocking(move || sessions::record_start(&task_id, &harness, &cwd, session_id).map_err(Into::into)).await
}

/// The conversation to resume for a ticket and harness (recorded, found after the start, or a guess).
#[tauri::command]
async fn harness_resume(task_id: String, harness: String, cwd: String) -> Result<Option<sessions::HarnessSession>, ApiError> {
    run_blocking(move || sessions::resolve(&task_id, &harness, &cwd).map_err(Into::into)).await
}

/// Saves the ticket's latest conversation with a harness as a hand-off file for another harness.
#[tauri::command]
async fn harness_handoff(task_id: String, harness: String, cwd: String) -> Result<transcripts::Handoff, ApiError> {
    run_blocking(move || transcripts::handoff(&task_id, &harness, &cwd).map_err(Into::into)).await
}

/// Context and usage-limit numbers of each ticket's latest agent conversation (AI usage panel).
#[tauri::command]
async fn ai_usage(hours: Option<i64>) -> Result<Vec<usage::SessionUsage>, ApiError> {
    run_blocking(move || usage::recent_usage(hours.unwrap_or(24).clamp(1, 24 * 14)).map_err(Into::into)).await
}

#[tauri::command]
async fn harness_sessions(task_id: String) -> Result<Vec<sessions::HarnessSession>, ApiError> {
    run_blocking(move || sessions::list(&task_id).map_err(Into::into)).await
}

/// Fingerprint of the board's data; the UI reloads when it changes (see db::data_stamp).
/// Police station outside the office: open Dependabot and secret-scanning alerts per repo (cached 10 min).
#[tauri::command]
async fn security_alerts(project_id: String, force: Option<bool>) -> Result<security::SecurityReport, ApiError> {
    run_blocking(move || security::security_alerts(&project_id, force.unwrap_or(false)).map_err(Into::into)).await
}

/// University outside the office: the agent skills a board can use, one classroom each.
#[tauri::command]
async fn project_skills(project_id: String) -> Result<Vec<skills::Skill>, ApiError> {
    run_blocking(move || skills::project_skills(&project_id).map_err(Into::into)).await
}

/// Server room in the office basement: API, terminal daemon and database health, plus Trash and Underground counts.
#[tauri::command]
async fn system_health() -> Result<health::SystemHealth, ApiError> {
    run_blocking(|| Ok(health::check())).await
}

#[tauri::command]
async fn data_stamp() -> Result<String, ApiError> {
    run_blocking(|| db::data_stamp().map_err(Into::into)).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RestoreCandidates {
    /// False until Jefecito has checked the terminal daemon; ask again shortly.
    ready: bool,
    /// Tickets whose shells kept running while Jefecito was closed.
    running: Vec<String>,
    /// Recent harness conversations of tickets with no running shell.
    ended: Vec<sessions::HarnessSession>,
}

/// What the startup dialog offers: shells that outlived the last Jefecito, and recent
/// conversations whose shell is gone (for example after a computer restart).
#[tauri::command]
async fn restore_candidates(hours: i64) -> Result<RestoreCandidates, ApiError> {
    run_blocking(move || {
        let Some(running) = terminal::running_at_startup() else {
            return Ok(RestoreCandidates { ready: false, running: vec![], ended: vec![] });
        };
        let live = terminal::running();
        let stores = sessions::Stores::from_home();
        let ended = sessions::recent(hours.clamp(1, 24 * 14))?
            .into_iter()
            .filter(|s| !live.contains(&s.task_id))
            .map(|mut s| {
                if let Some(st) = &stores {
                    let cwd = s.cwd.clone();
                    sessions::recover_unused(st, &mut s, &cwd);
                }
                s
            })
            .collect();
        Ok(RestoreCandidates { ready: true, running, ended })
    })
    .await
}

#[tauri::command]
fn terminal_list() -> Vec<String> {
    terminal::running()
}

#[tauri::command]
async fn list_task_screens(task_id: String) -> Result<Vec<screens::TaskScreen>, ApiError> {
    run_blocking(move || screens::list_screens(&task_id).map_err(Into::into)).await
}

#[tauri::command]
async fn add_task_screen_file(task_id: String, path: String, kind: String, caption: String, source: Option<String>) -> Result<Option<screens::TaskScreen>, ApiError> {
    let harness = screens::ui_harness(source.as_deref());
    run_blocking(move || screens::add_screen_file(&task_id, &path, &kind, &caption, "user", harness).map_err(Into::into)).await
}

#[tauri::command]
async fn add_task_screen_data(task_id: String, data: String, kind: String, caption: String, source: Option<String>) -> Result<Option<screens::TaskScreen>, ApiError> {
    let harness = screens::ui_harness(source.as_deref());
    run_blocking(move || screens::add_screen_base64(&task_id, &data, &kind, &caption, "user", harness).map_err(Into::into)).await
}

#[tauri::command]
async fn read_task_screen(id: String) -> Result<Option<String>, ApiError> {
    run_blocking(move || screens::screen_data_url(&id).map_err(Into::into)).await
}

#[tauri::command]
async fn read_task_screen_thumb(id: String) -> Result<Option<String>, ApiError> {
    run_blocking(move || screens::thumb_data_url(&id).map_err(Into::into)).await
}

#[tauri::command]
async fn save_task_screen_thumb(id: String, data: String) -> Result<bool, ApiError> {
    run_blocking(move || screens::save_thumb(&id, &data).map_err(Into::into)).await
}

#[tauri::command]
async fn read_task_board(task_id: String) -> Result<Option<String>, ApiError> {
    run_blocking(move || boards::read_board(&task_id).map_err(Into::into)).await
}

#[tauri::command]
async fn save_task_board(task_id: String, data: String) -> Result<usize, ApiError> {
    run_blocking(move || boards::save_board(&task_id, &data).map_err(Into::into)).await
}

#[tauri::command]
async fn ticket_prs(project_id: String, force: Option<bool>) -> Result<prs::TicketPrs, ApiError> {
    run_blocking(move || prs::ticket_prs(&project_id, force.unwrap_or(false)).map_err(Into::into)).await
}

#[tauri::command]
async fn board_activity(project_id: String, limit: Option<i64>) -> Result<Vec<db::ActivityItem>, ApiError> {
    run_blocking(move || db::board_activity(&project_id, limit.unwrap_or(100)).map_err(Into::into)).await
}

#[tauri::command]
async fn merge_tasks(keep_id: String, ids: Vec<String>) -> Result<Option<db::MergeResult>, ApiError> {
    run_blocking(move || db::merge_tasks(&keep_id, &ids, "user", "ui").map_err(Into::into)).await
}

#[tauri::command]
async fn update_task_screen(id: String, kind: String, caption: String) -> Result<Option<screens::TaskScreen>, ApiError> {
    run_blocking(move || screens::update_screen(&id, &kind, &caption).map_err(Into::into)).await
}

#[tauri::command]
async fn get_priority_board() -> Result<db::PriorityBoardData, ApiError> {
    run_blocking(|| db::get_priority_board().map_err(Into::into)).await
}

#[tauri::command]
async fn add_priority_goal(title: String, color: Option<String>) -> Result<db::PriorityGoal, ApiError> {
    run_blocking(move || db::add_priority_goal(&title, color.as_deref()).map_err(Into::into)).await
}

#[tauri::command]
async fn delete_priority_goal(id: String) -> Result<bool, ApiError> {
    run_blocking(move || db::delete_priority_goal(&id).map_err(Into::into)).await
}

#[tauri::command]
async fn add_priority_item(
    kind: Option<String>,
    task_id: Option<String>,
    title: Option<String>,
    note: Option<String>,
    goal_id: Option<String>,
    to_top: Option<bool>,
) -> Result<db::PriorityItem, ApiError> {
    run_blocking(move || {
        db::add_priority_item(
            kind.as_deref().unwrap_or("freeform"),
            task_id.as_deref(),
            title.as_deref().unwrap_or(""),
            note.as_deref(),
            goal_id.as_deref(),
            to_top.unwrap_or(false),
        )
        .map_err(Into::into)
    })
    .await
}

#[tauri::command]
async fn update_priority_item(
    id: String,
    title: Option<String>,
    note: Option<String>,
    goal_id: Option<String>,
    completed: Option<bool>,
) -> Result<Option<db::PriorityItem>, ApiError> {
    run_blocking(move || {
        db::update_priority_item(&id, title.as_deref(), note.as_deref(), goal_id.as_deref(), completed).map_err(Into::into)
    })
    .await
}

#[tauri::command]
async fn reorder_priority_items(ids: Vec<String>) -> Result<Vec<db::PriorityItem>, ApiError> {
    run_blocking(move || db::reorder_priority_items(&ids).map_err(Into::into)).await
}

#[tauri::command]
async fn delete_priority_item(id: String) -> Result<bool, ApiError> {
    run_blocking(move || db::delete_priority_item(&id).map_err(Into::into)).await
}

#[tauri::command]
async fn clear_completed_priority_items() -> Result<usize, ApiError> {
    run_blocking(|| db::clear_completed_priority_items().map_err(Into::into)).await
}

#[tauri::command]
async fn delete_task_screen(id: String) -> Result<bool, ApiError> {
    run_blocking(move || screens::delete_screen(&id, "user", "ui").map_err(Into::into)).await
}

fn main() {
    if std::env::args().any(|a| a == ptyd::FLAG) {
        ptyd::run();
    }
    logger::init();
    logger::info("lifecycle", "Initializing Tauri application...");

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            logger::info("lifecycle", "Second instance launch detected; focusing primary window");
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            logger::info("lifecycle", "Tauri setup hook started, launching API server...");
            api::start_server();
            terminal::start(app.handle().clone());
            let file = SubmenuBuilder::new(app, "File")
                .text("new_project", "New Project...")
                .text("open_project_dialog", "Open/Switch Project...")
                .text("rename_project", "Rename Project...")
                .text("project_paths", "Project Paths / Location...")
                .separator()
                .text("open_logs", "Open Logs Folder...")
                .separator()
                .text("reload", "Reload")
                .separator()
                .quit()
                .build()?;
            let view = SubmenuBuilder::new(app, "View")
                .text("view_inbox", "Inbox")
                .text("view_now", "Now")
                .text("view_epics", "Epics")
                .text("view_board", "Tasks (Board)")
                .text("view_list", "Tasks (List)")
                .text("view_graph", "Delivery (Graph)")
                .separator()
                .text("view_archive", "Archive")
                .build()?;
            let task = SubmenuBuilder::new(app, "Task")
                .text("new_task", "New Task")
                .text("claim_next", "Claim Next Task")
                .build()?;
            let menu = MenuBuilder::new(app).items(&[&file, &view, &task]).build()?;
            app.set_menu(menu)?;
            app.on_menu_event(move |app_handle, event| {
                let id = event.id().0.as_str();
                if id == "open_logs" {
                    let _ = open_logs_folder();
                } else {
                    let _ = app_handle.emit("menu-action", id);
                }
            });
            logger::info("lifecycle", "Tauri window setup complete");
            Ok(())
        })
        .on_window_event(|window, event| {
            logger::info("window", &format!("Window {:?} event: {:?}", window.label(), event));
        })
        .invoke_handler(tauri::generate_handler![
            list_tasks,
            get_task,
            create_task,
            create_tasks_bulk,
            update_task,
            reorder_tasks,
            add_task_note,
            get_task_plan,
            set_task_plan,
            list_plan_versions,
            get_plan_version,
            list_task_steps,
            add_task_step,
            update_task_step,
            delete_task_step,
            reorder_task_steps,
            list_plan_comments,
            add_plan_comment,
            set_plan_comment_status,
            resolve_all_plan_comments,
            delete_plan_comment,
            get_priority_board,
            add_priority_goal,
            delete_priority_goal,
            add_priority_item,
            update_priority_item,
            reorder_priority_items,
            delete_priority_item,
            clear_completed_priority_items,
            open_external_url,
            delete_task,
            list_trash,
            restore_from_trash,
            purge_trash,
            set_tasks_archived,
            claim_task,
            next_task,
            board_stats,
            list_events,
            git_history,
            project_repos,
            ticket_trace,
            project_matrix,
            sync_deployments,
            mark_deployed,
            list_deployments,
            project_graph,
            repo_branches,
            set_task_parent,
            list_children,
            db_info,
            list_projects,
            create_project,
            open_project,
            rename_project,
            set_project_prefix,
            set_project_workflow_policy,
            export_project_workflow_md,
            request_task_approval,
            list_task_approvals,
            decide_task_approval,
            check_gate,
            set_project_statuses,
            migrate_project_statuses,
            add_project_path,
            remove_project_path,
            set_primary_project_path,
            update_project_path,
            get_active_project,
            set_active_project,
            reorder_projects,
            log_from_ui,
            open_logs_folder,
            terminal_open,
            terminal_write,
            terminal_resize,
            terminal_close,
            terminal_list,
            restore_candidates,
            open_terminal_window,
            write_ticket_prompt,
            terminal_tails,
            list_local_models,
            list_emiliano_models,
            pull_local_model,
            explain_selection,
            data_stamp,
            harness_start,
            harness_resume,
            harness_sessions,
            ai_usage,
            harness_handoff,
            set_project_terminal_preview,
            set_project_board,
            set_project_hidden,
            set_project_curiosity,
            column_ticket,
            list_periods,
            create_period,
            update_period,
            delete_period,
            set_period_link,
            list_column_terminals,
            curiosity_today,
            accept_proposal,
            system_health,
            security_alerts,
            project_skills,
            list_task_screens,
            add_task_screen_file,
            add_task_screen_data,
            read_task_screen,
            read_task_screen_thumb,
            merge_tasks,
            ticket_prs,
            board_activity,
            save_task_screen_thumb,
            read_task_board,
            save_task_board,
            update_task_screen,
            delete_task_screen
        ])
        .build(tauri::generate_context!())
        .expect("error while building Jefecito app")
        .run(|_app_handle, event| {
            match event {
                tauri::RunEvent::ExitRequested { code, .. } => {
                    logger::info("lifecycle", &format!("RunEvent::ExitRequested (code: {code:?})"));
                }
                tauri::RunEvent::Exit => {
                    // Shells live in the terminal daemon and keep running for the next start.
                    logger::info("lifecycle", "RunEvent::Exit - application shutting down");
                }
                tauri::RunEvent::Ready => {
                    logger::info("lifecycle", "RunEvent::Ready - main event loop running");
                }
                _ => {}
            }
        });

    logger::info("lifecycle", "Tauri main event loop finished");
}
