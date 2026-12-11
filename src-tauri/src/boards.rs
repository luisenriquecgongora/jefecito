//! A free drawing board on each ticket (the Board tab): shapes, text, arrows
//! and dropped images, drawn with Excalidraw in the UI.
//!
//! The board is one Excalidraw scene file, `attachments/<task id>/board.excalidraw`,
//! beside the ticket's screenshots. Images live inside the scene as data URLs, so
//! the file alone is the whole board: it can be copied, backed up or opened on
//! excalidraw.com. Saves are atomic (write a temp file, then rename) and keep the
//! previous version as `board.prev.excalidraw`, so a bad save never loses the board.

use std::fs;
use std::path::Path;

use crate::screens;

/// Largest board accepted, in bytes. Dropped images make a board big; 100 MB is
/// many screenshots while still stopping a runaway save from filling the disk.
pub const MAX_BYTES: usize = 100 * 1024 * 1024;

const FILE: &str = "board.excalidraw";
const PREV: &str = "board.prev.excalidraw";
const TMP: &str = "board.excalidraw.tmp";

/// Checks that `json` is an Excalidraw scene and not too big.
pub fn validate(json: &str) -> Result<(), String> {
    if json.len() > MAX_BYTES {
        return Err(format!("board is {} MB; the limit is {} MB", json.len() / (1024 * 1024), MAX_BYTES / (1024 * 1024)));
    }
    let v: serde_json::Value = serde_json::from_str(json).map_err(|e| format!("board is not valid JSON: {e}"))?;
    if v.get("type").and_then(|t| t.as_str()) != Some("excalidraw") {
        return Err("board is not an Excalidraw scene".into());
    }
    if !v.get("elements").map(|e| e.is_array()).unwrap_or(false) {
        return Err("board has no elements list".into());
    }
    Ok(())
}

/// Reads the board in `dir`, or None when the ticket has no board yet.
pub fn read_in(dir: &Path) -> Result<Option<String>, String> {
    let path = dir.join(FILE);
    match fs::read_to_string(&path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("could not read the board: {e}")),
    }
}

/// Saves the board in `dir`, keeping the previous version. Returns the bytes written.
pub fn save_in(dir: &Path, json: &str) -> Result<usize, String> {
    validate(json)?;
    fs::create_dir_all(dir).map_err(|e| format!("could not create the board folder: {e}"))?;
    let path = dir.join(FILE);
    let tmp = dir.join(TMP);
    fs::write(&tmp, json).map_err(|e| format!("could not write the board: {e}"))?;
    if path.exists() {
        // Best effort: a missing backup must not block the save itself.
        let _ = fs::copy(&path, dir.join(PREV));
    }
    fs::rename(&tmp, &path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("could not save the board: {e}")
    })?;
    Ok(json.len())
}

pub fn read_board(task_id: &str) -> Result<Option<String>, String> {
    read_in(&screens::task_dir(task_id))
}

pub fn save_board(task_id: &str, json: &str) -> Result<usize, String> {
    save_in(&screens::task_dir(task_id), json)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    const SCENE: &str = r#"{"type":"excalidraw","version":2,"elements":[],"appState":{},"files":{}}"#;

    fn temp_dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("jefecito-board-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn a_ticket_without_a_board_reads_as_none() {
        let d = temp_dir("none");
        assert_eq!(read_in(&d).unwrap(), None);
    }

    #[test]
    fn saving_twice_keeps_the_previous_version() {
        let d = temp_dir("save");
        let second = SCENE.replace("\"elements\":[]", "\"elements\":[{\"id\":\"a\"}]");
        save_in(&d, SCENE).unwrap();
        save_in(&d, &second).unwrap();
        assert_eq!(read_in(&d).unwrap().as_deref(), Some(second.as_str()));
        assert_eq!(fs::read_to_string(d.join(PREV)).unwrap(), SCENE);
        assert!(!d.join(TMP).exists());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn only_excalidraw_scenes_are_saved() {
        let d = temp_dir("bad");
        assert!(save_in(&d, "not json").is_err());
        assert!(save_in(&d, r#"{"type":"other","elements":[]}"#).is_err());
        assert!(save_in(&d, r#"{"type":"excalidraw"}"#).is_err());
        assert_eq!(read_in(&d).unwrap(), None);
    }

    #[test]
    fn the_board_file_stays_in_the_ticket_folder() {
        let p = screens::task_dir("../../evil").join(FILE);
        assert!(p.ends_with(Path::new("evil").join(FILE)));
        assert!(!p.to_string_lossy().contains(".."));
    }
}
