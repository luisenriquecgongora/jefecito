//! Screenshots attached to a ticket, shown in its Screens tab: "before" and
//! "after" shots of a UX change, or any other picture.
//!
//! Rows live in the `task_screens` table; the images are files under
//! `attachments/<task id>/` beside the database, so the DB stays small. Only
//! PNG, JPEG, GIF and WebP are accepted, recognised by their first bytes, so a
//! path passed in through the API cannot be used to read any other file.

use std::fs;
use std::path::{Path, PathBuf};

use base64::Engine;
use rusqlite::{params, OptionalExtension, Result as SqlResult, Row};
use serde::Serialize;

use crate::db::{self, log_event, now};

/// Largest image accepted, in bytes.
pub const MAX_BYTES: usize = 20 * 1024 * 1024;

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TaskScreen {
    pub id: String,
    pub task_id: String,
    /// "before", "after" or "other".
    pub kind: String,
    pub caption: String,
    pub file_name: String,
    pub mime: String,
    pub bytes: i64,
    pub created_by: String,
    pub harness: String,
    pub created_at: String,
}

/// File extension and MIME type of an image, from its first bytes.
pub fn sniff_image(data: &[u8]) -> Option<(&'static str, &'static str)> {
    if data.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some(("png", "image/png"))
    } else if data.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some(("jpg", "image/jpeg"))
    } else if data.starts_with(b"GIF87a") || data.starts_with(b"GIF89a") {
        Some(("gif", "image/gif"))
    } else if data.len() >= 12 && &data[..4] == b"RIFF" && &data[8..12] == b"WEBP" {
        Some(("webp", "image/webp"))
    } else {
        None
    }
}

/// "before" / "after" / "other"; anything else counts as "after", the usual case.
pub fn normalize_kind(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "before" | "old" | "current" => "before",
        "other" | "misc" | "reference" => "other",
        _ => "after",
    }
}

fn rule_err(msg: String) -> rusqlite::Error {
    rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CONSTRAINT), Some(msg))
}

/// Folder holding a ticket's screenshot files.
pub fn task_dir(task_id: &str) -> PathBuf {
    let db = db::db_path();
    let base = db.parent().map(Path::to_path_buf).unwrap_or_else(|| PathBuf::from("."));
    // Ticket ids are PREFIX-HEX; keep only safe characters so an id can never leave the folder.
    let safe: String = task_id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
    base.join("attachments").join(safe)
}

/// Where a deleted ticket's screenshot files wait in the Trash until it is restored or purged.
pub fn trash_dir(task_id: &str) -> PathBuf {
    let dir = task_dir(task_id);
    let name = dir.file_name().map(|n| n.to_os_string()).unwrap_or_default();
    dir.parent().map(|p| p.join(".trash").join(&name)).unwrap_or_else(|| PathBuf::from(".trash").join(name))
}

fn row_to_screen(r: &Row<'_>) -> SqlResult<TaskScreen> {
    Ok(TaskScreen {
        id: r.get("id")?,
        task_id: r.get("task_id")?,
        kind: r.get("kind")?,
        caption: r.get("caption")?,
        file_name: r.get("file_name")?,
        mime: r.get("mime")?,
        bytes: r.get("bytes")?,
        created_by: r.get("created_by")?,
        harness: r.get("harness")?,
        created_at: r.get("created_at")?,
    })
}

const SELECT: &str = "SELECT id, task_id, kind, caption, file_name, mime, bytes, created_by, harness, created_at FROM task_screens";

pub fn list_screens(task_id: &str) -> SqlResult<Vec<TaskScreen>> {
    let conn = db::open()?;
    let mut stmt = conn.prepare(&format!("{SELECT} WHERE task_id=?1 ORDER BY created_at ASC, id ASC"))?;
    let rows = stmt.query_map(params![task_id], row_to_screen)?.collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

fn get_screen(id: &str) -> SqlResult<Option<TaskScreen>> {
    let conn = db::open()?;
    conn.query_row(&format!("{SELECT} WHERE id=?1"), params![id], row_to_screen).optional()
}

/// Saves an image for a ticket. None when the ticket does not exist.
pub fn add_screen(task_id: &str, data: &[u8], kind: &str, caption: &str, actor: &str, harness: &str) -> SqlResult<Option<TaskScreen>> {
    let Some(task) = db::get_task(task_id)? else { return Ok(None) };
    if data.len() > MAX_BYTES {
        return Err(rule_err(format!("image is {} MB; the limit is {} MB", data.len() / 1_048_576, MAX_BYTES / 1_048_576)));
    }
    let Some((ext, mime)) = sniff_image(data) else {
        return Err(rule_err("not an image: PNG, JPEG, GIF or WebP expected".into()));
    };
    let id = format!("SCR-{}", &uuid::Uuid::new_v4().simple().to_string()[..10].to_uppercase());
    let file_name = format!("{id}.{ext}");
    let dir = task_dir(&task.id);
    fs::create_dir_all(&dir).map_err(|e| rule_err(format!("could not create {}: {e}", dir.display())))?;
    fs::write(dir.join(&file_name), data).map_err(|e| rule_err(format!("could not save image: {e}")))?;
    let kind = normalize_kind(kind);
    let ts = now();
    let conn = db::open()?;
    conn.execute(
        "INSERT INTO task_screens (id, task_id, kind, caption, file_name, mime, bytes, created_by, harness, created_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
        params![id, task.id, kind, caption.trim(), file_name, mime, data.len() as i64, actor, harness, ts],
    )?;
    conn.execute("UPDATE tasks SET updated_at=?1 WHERE id=?2", params![ts, task.id])?;
    let note = if caption.trim().is_empty() { format!("{kind} screenshot added") } else { format!("{kind} screenshot added: {}", caption.trim()) };
    log_event(&conn, &task.id, "screen", Some(&task.status), Some(&task.status), actor, harness, &note)?;
    get_screen(&id)
}

/// Reads an image file from disk and saves it for the ticket.
pub fn add_screen_file(task_id: &str, path: &str, kind: &str, caption: &str, actor: &str, harness: &str) -> SqlResult<Option<TaskScreen>> {
    let p = Path::new(path.trim());
    let size = fs::metadata(p).map_err(|e| rule_err(format!("cannot read {}: {e}", p.display())))?.len();
    if size as usize > MAX_BYTES {
        return Err(rule_err(format!("image is {} MB; the limit is {} MB", size / 1_048_576, MAX_BYTES / 1_048_576)));
    }
    let data = fs::read(p).map_err(|e| rule_err(format!("cannot read {}: {e}", p.display())))?;
    add_screen(task_id, &data, kind, caption, actor, harness)
}

/// Saves an image sent as base64, with or without a `data:image/...;base64,` prefix.
pub fn add_screen_base64(task_id: &str, b64: &str, kind: &str, caption: &str, actor: &str, harness: &str) -> SqlResult<Option<TaskScreen>> {
    let raw = b64.split_once(";base64,").map(|(_, d)| d).unwrap_or(b64).trim();
    let data = base64::engine::general_purpose::STANDARD
        .decode(raw)
        .map_err(|e| rule_err(format!("invalid base64 image: {e}")))?;
    add_screen(task_id, &data, kind, caption, actor, harness)
}

/// The image as a `data:` URL the window can show directly.
pub fn screen_data_url(id: &str) -> SqlResult<Option<String>> {
    let Some(s) = get_screen(id)? else { return Ok(None) };
    let data = fs::read(task_dir(&s.task_id).join(&s.file_name)).map_err(|e| rule_err(format!("image file missing: {e}")))?;
    Ok(Some(format!("data:{};base64,{}", s.mime, base64::engine::general_purpose::STANDARD.encode(data))))
}

/// Largest thumbnail accepted, in bytes (they are about 10 KB; this only stops misuse).
const MAX_THUMB_BYTES: usize = 512 * 1024;
const THUMB_EXTS: &[&str] = &["webp", "jpg", "png"];

fn thumb_path(s: &TaskScreen, ext: &str) -> PathBuf {
    task_dir(&s.task_id).join(format!("{}.thumb.{ext}", s.id))
}

/// The small copy shown on board cards, as a `data:` URL; None until the window has made one.
pub fn thumb_data_url(id: &str) -> SqlResult<Option<String>> {
    let Some(s) = get_screen(id)? else { return Ok(None) };
    for ext in THUMB_EXTS {
        if let Ok(data) = fs::read(thumb_path(&s, ext)) {
            let mime = sniff_image(&data).map(|(_, m)| m).unwrap_or("image/png");
            return Ok(Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(data))));
        }
    }
    Ok(None)
}

/// Saves the small copy the window made of a screenshot (base64 or `data:` URL). False when the screenshot is gone.
pub fn save_thumb(id: &str, b64: &str) -> SqlResult<bool> {
    let Some(s) = get_screen(id)? else { return Ok(false) };
    let raw = b64.split_once(";base64,").map(|(_, d)| d).unwrap_or(b64).trim();
    let data = base64::engine::general_purpose::STANDARD.decode(raw).map_err(|e| rule_err(format!("invalid base64 image: {e}")))?;
    if data.len() > MAX_THUMB_BYTES {
        return Err(rule_err(format!("thumbnail is {} KB; the limit is {} KB", data.len() / 1024, MAX_THUMB_BYTES / 1024)));
    }
    let Some((ext, _)) = sniff_image(&data) else { return Err(rule_err("not an image: PNG, JPEG, GIF or WebP expected".into())) };
    let ext = if ext == "gif" { "png" } else { ext };
    for old in THUMB_EXTS {
        let _ = fs::remove_file(thumb_path(&s, old));
    }
    fs::write(thumb_path(&s, ext), data).map_err(|e| rule_err(format!("could not save thumbnail: {e}")))?;
    Ok(true)
}

/// Changes a screenshot's kind and caption.
pub fn update_screen(id: &str, kind: &str, caption: &str) -> SqlResult<Option<TaskScreen>> {
    let conn = db::open()?;
    conn.execute("UPDATE task_screens SET kind=?1, caption=?2 WHERE id=?3", params![normalize_kind(kind), caption.trim(), id])?;
    get_screen(id)
}

pub fn delete_screen(id: &str, actor: &str, harness: &str) -> SqlResult<bool> {
    let Some(s) = get_screen(id)? else { return Ok(false) };
    let conn = db::open()?;
    conn.execute("DELETE FROM task_screens WHERE id=?1", params![id])?;
    let _ = fs::remove_file(task_dir(&s.task_id).join(&s.file_name));
    for ext in THUMB_EXTS {
        let _ = fs::remove_file(thumb_path(&s, ext));
    }
    if let Some(task) = db::get_task(&s.task_id)? {
        log_event(&conn, &task.id, "screen", Some(&task.status), Some(&task.status), actor, harness, &format!("{} screenshot removed", s.kind))?;
    }
    Ok(true)
}

/// The harness recorded for an image added in the app, saying how it came in (shown on the shot).
/// Unknown or missing sources fall back to plain "ui", so older frontends keep working.
pub fn ui_harness(source: Option<&str>) -> &'static str {
    match source {
        Some("paste") => "ui-paste",
        Some("drop") => "ui-drop",
        Some("file") => "ui-file",
        Some("new-task") => "ui-new-task",
        _ => "ui",
    }
}

#[cfg(test)]
mod ui_harness_tests {
    use super::ui_harness;

    #[test]
    fn known_sources_are_recorded_and_others_fall_back() {
        assert_eq!(ui_harness(Some("paste")), "ui-paste");
        assert_eq!(ui_harness(Some("new-task")), "ui-new-task");
        assert_eq!(ui_harness(Some("anything")), "ui");
        assert_eq!(ui_harness(None), "ui");
    }
}
