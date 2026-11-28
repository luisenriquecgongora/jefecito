#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod api;
mod db;

use db::{BoardStats, Project, ProjectInput, Task, TaskEvent, TaskInput, TaskPatch};
use serde::Serialize;
use tauri::{Emitter, menu::{MenuBuilder, SubmenuBuilder}};

#[derive(Serialize)]
struct ApiError { message: String }
impl From<rusqlite::Error> for ApiError {
    fn from(e: rusqlite::Error) -> Self { ApiError { message: e.to_string() } }
}

#[tauri::command]
fn list_tasks(status: Option<String>, repo: Option<String>, q: Option<String>, project_id: Option<String>) -> Result<Vec<Task>, ApiError> {
    db::list_tasks(status, repo, q, project_id).map_err(Into::into)
}

#[tauri::command]
fn get_task(id: String) -> Result<Option<Task>, ApiError> {
    db::get_task(&id).map_err(Into::into)
}

#[tauri::command]
fn create_task(input: TaskInput) -> Result<Task, ApiError> {
    db::create_task(input, "user", "ui").map_err(Into::into)
}

#[tauri::command]
fn update_task(id: String, patch: TaskPatch) -> Result<Option<Task>, ApiError> {
    db::update_task(&id, patch, "user", "ui").map_err(Into::into)
}

#[tauri::command]
fn delete_task(id: String) -> Result<bool, ApiError> {
    db::delete_task(&id).map_err(Into::into)
}

#[tauri::command]
fn claim_task(id: String, actor: Option<String>, harness: Option<String>, session_id: Option<String>, lease_minutes: Option<i64>) -> Result<Option<Task>, ApiError> {
    db::claim_task(
        &id,
        &actor.unwrap_or_else(|| "user".into()),
        &harness.unwrap_or_else(|| "ui".into()),
        &session_id.unwrap_or_else(|| "".into()),
        lease_minutes.unwrap_or(60),
    ).map_err(Into::into)
}

#[tauri::command]
fn next_task(repo: Option<String>, project_id: Option<String>) -> Result<Option<Task>, ApiError> {
    db::next_task(repo, project_id).map_err(Into::into)
}

#[tauri::command]
fn board_stats(project_id: Option<String>) -> Result<BoardStats, ApiError> {
    db::stats(project_id).map_err(Into::into)
}

#[tauri::command]
fn list_events(task_id: String) -> Result<Vec<TaskEvent>, ApiError> {
    db::list_events(&task_id).map_err(Into::into)
}
#[tauri::command]
fn git_history(task_id: String) -> Result<Vec<db::GitCommit>, ApiError> {
    db::git_history(&task_id).map_err(Into::into)
}

#[tauri::command]
fn db_info() -> Result<String, ApiError> {
    Ok(db::db_path().to_string_lossy().to_string())
}

#[tauri::command]
fn list_projects() -> Result<Vec<Project>, ApiError> { db::list_projects().map_err(Into::into) }
#[tauri::command]
fn create_project(input: ProjectInput) -> Result<Project, ApiError> { db::create_project(input).map_err(Into::into) }
#[tauri::command]
fn open_project(id: String) -> Result<Option<Project>, ApiError> { db::open_project(&id).map_err(Into::into) }
#[tauri::command]
fn rename_project(id: String, name: String) -> Result<Option<Project>, ApiError> { db::rename_project(&id, &name).map_err(Into::into) }
#[tauri::command]
fn set_project_statuses(project_id: String, statuses: Vec<db::ProjectStatus>) -> Result<Option<Project>, ApiError> { db::set_project_statuses(&project_id, statuses).map_err(Into::into) }
#[tauri::command]
fn add_project_path(project_id: String, path: String) -> Result<Option<Project>, ApiError> { db::add_project_path(&project_id, &path).map_err(Into::into) }
#[tauri::command]
fn remove_project_path(project_id: String, path: String) -> Result<Option<Project>, ApiError> { db::remove_project_path(&project_id, &path).map_err(Into::into) }
#[tauri::command]
fn set_primary_project_path(project_id: String, path: String) -> Result<Option<Project>, ApiError> { db::set_primary_project_path(&project_id, &path).map_err(Into::into) }
#[tauri::command]
fn update_project_path(project_id: String, old_path: String, new_path: String) -> Result<Option<Project>, ApiError> { db::update_project_path(&project_id, &old_path, &new_path).map_err(Into::into) }
#[tauri::command]
fn get_active_project() -> Result<Option<String>, ApiError> { db::get_active_project_id().map_err(Into::into) }
#[tauri::command]
fn set_active_project(id: String) -> Result<Option<String>, ApiError> { db::set_active_project(&id).map_err(Into::into) }

fn main() {
    api::start_server();
    tauri::Builder::default()
        .setup(|app| {
            let file = SubmenuBuilder::new(app, "File")
                .text("new_project", "New Project...")
                .text("open_project_dialog", "Open/Switch Project...")
                .text("rename_project", "Rename Project...")
                .text("project_paths", "Project Paths / Location...")
                .separator()
                .text("reload", "Reload")
                .separator()
                .quit()
                .build()?;
            let view = SubmenuBuilder::new(app, "View")
                .text("view_board", "Board")
                .text("view_list", "List")
                .text("view_now", "Now")
                .text("view_inbox", "Inbox")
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
                let _ = app_handle.emit("menu-action", id);
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_tasks,
            get_task,
            create_task,
            update_task,
            delete_task,
            claim_task,
            next_task,
            board_stats,
            list_events,
            git_history,
            db_info,
            list_projects,
            create_project,
            open_project,
            rename_project,
            set_project_statuses,
            add_project_path,
            remove_project_path,
            set_primary_project_path,
            update_project_path,
            get_active_project,
            set_active_project
        ])
        .run(tauri::generate_context!())
        .expect("error while running Jefecito");
}
