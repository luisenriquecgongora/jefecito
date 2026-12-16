//! Which harness conversation belongs to which ticket, so Resume reopens that exact
//! conversation instead of "the most recent one in this folder".
//!
//! - Claude: Jefecito picks the session id at start (`claude --session-id <uuid>`).
//! - Codex: the session file created in the ticket's folder after the start
//!   (`~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`, whose first line names its id and cwd).
//! - Antigravity: the conversation file created after the start that mentions the ticket
//!   (`~/.gemini/antigravity-cli/conversations/<id>.db`).
//! - No start on record (older sessions, typed by hand before tracking): the recent
//!   conversation that mentions the ticket most, reported as a guess.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

use crate::db;

/// Harness keys as the UI names them.
/// Every harness the terminal's launcher menu offers (HARNESS_LAUNCHERS in src/terminalState.ts);
/// a start for any other key is refused. The test below keeps the two lists in step.
pub const HARNESS_KEYS: &[&str] = &["claude", "codex", "agy", "opencode", "emiliano", "grok"];

/// How far back a file's time may sit before the recorded start and still count (clock skew, slow start).
const START_SLACK: Duration = Duration::from_secs(15);
/// How far back the guess for an untracked ticket looks.
const GUESS_WINDOW: Duration = Duration::from_secs(14 * 24 * 3600);
/// The most files the guess reads per harness.
const GUESS_MAX_FILES: usize = 80;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HarnessSession {
    pub task_id: String,
    pub harness: String,
    /// Empty while not yet known.
    pub session_id: String,
    pub cwd: String,
    pub started_at: String,
    pub updated_at: String,
    /// launched (id chosen by Jefecito), found (matched after a recorded start), guess, or
    /// unused (launched, but Claude never saved it: see mark_unused). `unused` is never stored.
    pub source: String,
}

fn ensure_table(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS task_harness_sessions (
            task_id TEXT NOT NULL,
            harness TEXT NOT NULL,
            session_id TEXT NOT NULL DEFAULT '',
            cwd TEXT NOT NULL DEFAULT '',
            started_at TEXT NOT NULL,
            started_epoch INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL,
            source TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (task_id, harness)
        )",
    )
}

fn epoch_now() -> i64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

fn row_to_session(r: &rusqlite::Row) -> rusqlite::Result<(HarnessSession, i64)> {
    Ok((
        HarnessSession {
            task_id: r.get("task_id")?,
            harness: r.get("harness")?,
            session_id: r.get("session_id")?,
            cwd: r.get("cwd")?,
            started_at: r.get("started_at")?,
            updated_at: r.get("updated_at")?,
            source: r.get("source")?,
        },
        r.get("started_epoch")?,
    ))
}

fn get_row(conn: &Connection, task_id: &str, harness: &str) -> rusqlite::Result<Option<(HarnessSession, i64)>> {
    conn.query_row(
        "SELECT * FROM task_harness_sessions WHERE task_id=?1 AND harness=?2",
        params![task_id, harness],
        row_to_session,
    )
    .optional()
}

fn upsert(conn: &Connection, s: &HarnessSession, started_epoch: i64) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO task_harness_sessions (task_id, harness, session_id, cwd, started_at, started_epoch, updated_at, source)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(task_id, harness) DO UPDATE SET session_id=?3, cwd=?4, started_at=?5, started_epoch=?6, updated_at=?7, source=?8",
        params![s.task_id, s.harness, s.session_id, s.cwd, s.started_at, started_epoch, s.updated_at, s.source],
    )?;
    Ok(())
}

/// Records that `harness` was started (or resumed) for a ticket. For Claude a new session id is
/// chosen here and returned, to be passed as `--session-id`. `session_id` keeps a known id (resume).
pub fn record_start(task_id: &str, harness: &str, cwd: &str, session_id: Option<String>) -> Result<HarnessSession, String> {
    record(task_id, harness, cwd, session_id, true)
}

/// Saves a start. `launched` is true when Jefecito itself starts the harness, so for Claude
/// it can choose the id; a harness only seen running keeps an empty id until `resolve` finds it.
fn record(task_id: &str, harness: &str, cwd: &str, session_id: Option<String>, launched: bool) -> Result<HarnessSession, String> {
    if !HARNESS_KEYS.contains(&harness) {
        return Err(format!("unknown harness {harness}"));
    }
    let conn = db::open().map_err(|e| e.to_string())?;
    ensure_table(&conn).map_err(|e| e.to_string())?;
    let (session_id, source) = match session_id.filter(|s| !s.trim().is_empty()) {
        Some(id) => (id, "launched"),
        None if launched && harness == "claude" => (uuid::Uuid::new_v4().to_string(), "launched"),
        None => (String::new(), ""),
    };
    let ts = db::now();
    let s = HarnessSession {
        task_id: task_id.into(),
        harness: harness.into(),
        session_id,
        cwd: cwd.into(),
        started_at: ts.clone(),
        updated_at: ts,
        source: source.into(),
    };
    upsert(&conn, &s, epoch_now()).map_err(|e| e.to_string())?;
    Ok(s)
}

/// Records a harness seen running in a ticket's terminal that Jefecito did not start
/// (typed by hand). Ignored when a start was recorded in the last minute. No Claude id is
/// invented here: Claude never received it, so `claude --resume <id>` would find nothing.
pub fn record_seen(task_id: &str, harness: &str, cwd: &str) {
    let Ok(conn) = db::open() else { return };
    if ensure_table(&conn).is_err() {
        return;
    }
    if let Ok(Some((_, started))) = get_row(&conn, task_id, harness) {
        if epoch_now() - started < 60 {
            return;
        }
    }
    let _ = record(task_id, harness, cwd, None, false);
}

/// Every harness session on record for a ticket, most recent first.
/// The latest known conversation of each ticket started in the last `hours`, newest first:
/// what a startup can offer to resume when the ticket's shell is gone.
pub fn recent(hours: i64) -> Result<Vec<HarnessSession>, String> {
    let conn = db::open().map_err(|e| e.to_string())?;
    ensure_table(&conn).map_err(|e| e.to_string())?;
    let since = epoch_now() - hours * 3600;
    let mut stmt = conn
        .prepare("SELECT * FROM task_harness_sessions WHERE session_id <> '' AND started_epoch >= ?1 ORDER BY started_epoch DESC")
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map(params![since], row_to_session).map_err(|e| e.to_string())?;
    Ok(latest_per_task(rows.filter_map(Result::ok).map(|(s, _)| s).collect()))
}

/// Keeps the first (newest) session of each ticket, in order.
pub fn latest_per_task(sessions: Vec<HarnessSession>) -> Vec<HarnessSession> {
    let mut seen = std::collections::HashSet::new();
    sessions.into_iter().filter(|s| seen.insert(s.task_id.clone())).collect()
}

pub fn list(task_id: &str) -> Result<Vec<HarnessSession>, String> {
    let conn = db::open().map_err(|e| e.to_string())?;
    ensure_table(&conn).map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare("SELECT * FROM task_harness_sessions WHERE task_id=?1 ORDER BY started_epoch DESC")
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map(params![task_id], row_to_session).map_err(|e| e.to_string())?;
    Ok(rows.filter_map(Result::ok).map(|(s, _)| s).collect())
}

/// Where each harness keeps its conversations.
pub struct Stores {
    pub claude_projects: PathBuf,
    pub codex_sessions: PathBuf,
    pub agy_conversations: PathBuf,
}

impl Stores {
    pub fn from_home() -> Option<Stores> {
        let home = dirs::home_dir()?;
        Some(Stores {
            claude_projects: home.join(".claude").join("projects"),
            codex_sessions: home.join(".codex").join("sessions"),
            agy_conversations: home.join(".gemini").join("antigravity-cli").join("conversations"),
        })
    }
}

/// The session to resume for a ticket and harness: the recorded id, else one found after the
/// recorded start (and saved), else a guess from the ticket's mentions (not saved).
pub fn resolve(task_id: &str, harness: &str, cwd: &str) -> Result<Option<HarnessSession>, String> {
    let stores = Stores::from_home().ok_or("no home folder")?;
    let conn = db::open().map_err(|e| e.to_string())?;
    ensure_table(&conn).map_err(|e| e.to_string())?;
    let row = get_row(&conn, task_id, harness).map_err(|e| e.to_string())?;
    if let Some((s, _)) = &row {
        if !s.session_id.is_empty() {
            let mut s = s.clone();
            mark_unused(&stores, &mut s, cwd);
            if s.source == "unused" {
                let since = SystemTime::UNIX_EPOCH + Duration::from_secs(row.as_ref().map_or(0, |r| r.1).max(0) as u64);
                let cwd_for_match = if s.cwd.is_empty() { cwd.to_string() } else { s.cwd.clone() };
                if let Some(id) = find_after_start(&stores, harness, task_id, &cwd_for_match, since) {
                    s.session_id = id;
                    s.source = "found".into();
                    s.updated_at = db::now();
                    upsert(&conn, &s, row.as_ref().map_or(0, |r| r.1)).map_err(|e| e.to_string())?;
                    return Ok(Some(s));
                }
                recover_unused(&stores, &mut s, cwd);
            }
            return Ok(Some(s));
        }
    }
    if let Some((mut s, started_epoch)) = row {
        let since = SystemTime::UNIX_EPOCH + Duration::from_secs(started_epoch.max(0) as u64);
        let cwd_for_match = if s.cwd.is_empty() { cwd.to_string() } else { s.cwd.clone() };
        if let Some(id) = find_after_start(&stores, harness, task_id, &cwd_for_match, since) {
            s.session_id = id;
            s.source = "found".into();
            s.updated_at = db::now();
            upsert(&conn, &s, started_epoch).map_err(|e| e.to_string())?;
            return Ok(Some(s));
        }
    }
    Ok(guess(&stores, harness, task_id, cwd).map(|id| HarnessSession {
        task_id: task_id.into(),
        harness: harness.into(),
        session_id: id,
        cwd: cwd.into(),
        started_at: String::new(),
        updated_at: String::new(),
        source: "guess".into(),
    }))
}

/// Claude Code writes a conversation file only once the first message is sent. A
/// Claude session Jefecito launched (id chosen up front) whose window was closed
/// before that has no file, and `claude --resume <id>` fails with "No conversation
/// found". Such a session is marked `unused`, so the window starts it fresh with
/// `claude --session-id <id>` instead, keeping the ticket's link to that id.
pub fn mark_unused(stores: &Stores, s: &mut HarnessSession, fallback_cwd: &str) {
    if s.harness != "claude" || s.source != "launched" || s.session_id.is_empty() {
        return;
    }
    let cwd = if s.cwd.is_empty() { fallback_cwd } else { s.cwd.as_str() };
    let saved = stores.claude_projects.join(claude_dir_name(cwd)).join(format!("{}.jsonl", s.session_id)).is_file()
        || crate::transcripts::find_claude(&stores.claude_projects, &s.session_id).is_some();
    if !saved {
        s.source = "unused".into();
    }
}

/// Marks a never-saved Claude session `unused` (see mark_unused), then swaps in the ticket's
/// real conversation when there is one: an id that has no file (for example one recorded
/// for a session typed by hand) must not hide the work done in another conversation.
pub fn recover_unused(stores: &Stores, s: &mut HarnessSession, fallback_cwd: &str) {
    mark_unused(stores, s, fallback_cwd);
    if s.source != "unused" {
        return;
    }
    let cwd = if s.cwd.is_empty() { fallback_cwd.to_string() } else { s.cwd.clone() };
    if let Some(id) = guess(stores, &s.harness, &s.task_id, &cwd) {
        s.session_id = id;
        s.source = "guess".into();
    }
}

/// Looks for the session a harness created after `since` for this ticket.
pub fn find_after_start(stores: &Stores, harness: &str, task_id: &str, cwd: &str, since: SystemTime) -> Option<String> {
    let since = since.checked_sub(START_SLACK).unwrap_or(since);
    let mut candidates: Vec<(String, PathBuf, SystemTime)> = match harness {
        "claude" => files_with_ext(&stores.claude_projects.join(claude_dir_name(cwd)), "jsonl")
            .into_iter()
            .filter_map(|p| Some((stem(&p)?, p.clone(), created(&p)?)))
            .collect(),
        "codex" => codex_files(&stores.codex_sessions)
            .into_iter()
            .filter_map(|p| {
                let (id, file_cwd) = codex_header(&p)?;
                same_dir(&file_cwd, cwd).then_some(())?;
                Some((id, p.clone(), created(&p)?))
            })
            .collect(),
        "agy" => files_with_ext(&stores.agy_conversations, "db")
            .into_iter()
            .filter_map(|p| Some((stem(&p)?, p.clone(), created(&p)?)))
            .collect(),
        _ => vec![],
    };
    candidates.retain(|(_, _, t)| *t >= since);
    // Prefer files that mention the ticket (every Jefecito prompt names it), then the earliest.
    candidates.sort_by_key(|(_, p, t)| (count_mentions(p, task_id) == 0, *t));
    if harness == "agy" {
        // Antigravity files cannot be matched by folder, so the ticket must be mentioned.
        candidates.retain(|(_, p, _)| count_mentions(p, task_id) > 0);
    }
    candidates.into_iter().next().map(|(id, _, _)| id)
}

/// The recent conversation that mentions the ticket most (at least 3 times), for tickets
/// with no recorded start.
pub fn guess(stores: &Stores, harness: &str, task_id: &str, cwd: &str) -> Option<String> {
    let cutoff = SystemTime::now().checked_sub(GUESS_WINDOW).unwrap_or(SystemTime::UNIX_EPOCH);
    let files: Vec<(String, PathBuf)> = match harness {
        "claude" => files_with_ext(&stores.claude_projects.join(claude_dir_name(cwd)), "jsonl")
            .into_iter()
            .filter_map(|p| Some((stem(&p)?, p)))
            .collect(),
        "codex" => codex_files(&stores.codex_sessions)
            .into_iter()
            .filter_map(|p| {
                let (id, file_cwd) = codex_header(&p)?;
                same_dir(&file_cwd, cwd).then_some((id, p))
            })
            .collect(),
        "agy" => files_with_ext(&stores.agy_conversations, "db").into_iter().filter_map(|p| Some((stem(&p)?, p))).collect(),
        _ => vec![],
    };
    let mut recent: Vec<(String, PathBuf, SystemTime)> =
        files.into_iter().filter_map(|(id, p)| Some((id, p.clone(), modified(&p)?))).filter(|(_, _, t)| *t >= cutoff).collect();
    recent.sort_by(|a, b| b.2.cmp(&a.2));
    recent.truncate(GUESS_MAX_FILES);
    recent
        .into_iter()
        .map(|(id, p, t)| (count_mentions(&p, task_id), t, id))
        .filter(|(n, _, _)| *n >= 3)
        .max_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)))
        .map(|(_, _, id)| id)
}

/// Claude keeps a folder per working directory, named by replacing every non-alphanumeric
/// character with '-' (C:\Users\me\repo -> C--Users-me-repo).
pub fn claude_dir_name(cwd: &str) -> String {
    cwd.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect()
}

fn same_dir(a: &str, b: &str) -> bool {
    let norm = |s: &str| s.trim_end_matches(['\\', '/']).replace('\\', "/").to_lowercase();
    norm(a) == norm(b)
}

fn stem(p: &Path) -> Option<String> {
    p.file_stem().map(|s| s.to_string_lossy().to_string())
}

fn created(p: &Path) -> Option<SystemTime> {
    let m = fs::metadata(p).ok()?;
    m.created().or_else(|_| m.modified()).ok()
}

fn modified(p: &Path) -> Option<SystemTime> {
    fs::metadata(p).ok()?.modified().ok()
}

fn files_with_ext(dir: &Path, ext: &str) -> Vec<PathBuf> {
    let Ok(rd) = fs::read_dir(dir) else { return vec![] };
    rd.filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| p.is_file() && p.extension().is_some_and(|x| x.eq_ignore_ascii_case(ext)))
        .collect()
}

/// Codex session files of the last two weeks (`YYYY/MM/DD/rollout-*.jsonl`).
fn codex_files(root: &Path) -> Vec<PathBuf> {
    let cutoff = SystemTime::now().checked_sub(GUESS_WINDOW).unwrap_or(SystemTime::UNIX_EPOCH);
    let mut out = vec![];
    let walk = |d: &Path| -> Vec<PathBuf> {
        fs::read_dir(d).map(|rd| rd.filter_map(Result::ok).map(|e| e.path()).filter(|p| p.is_dir()).collect()).unwrap_or_default()
    };
    for year in walk(root) {
        for month in walk(&year) {
            for day in walk(&month) {
                if modified(&day).is_some_and(|t| t < cutoff) {
                    continue;
                }
                out.extend(files_with_ext(&day, "jsonl").into_iter().filter(|p| {
                    p.file_name().is_some_and(|n| n.to_string_lossy().starts_with("rollout-"))
                }));
            }
        }
    }
    out
}

/// A Codex session file's id and working folder, from its first line.
pub fn codex_header(p: &Path) -> Option<(String, String)> {
    use std::io::{BufRead, BufReader};
    let mut first = String::new();
    BufReader::new(fs::File::open(p).ok()?).read_line(&mut first).ok()?;
    let v: serde_json::Value = serde_json::from_str(first.trim()).ok()?;
    let payload = v.get("payload")?;
    let id = payload.get("id").or_else(|| payload.get("session_id"))?.as_str()?.to_string();
    let cwd = payload.get("cwd")?.as_str()?.to_string();
    Some((id, cwd))
}

/// How many times the ticket id appears in a file (byte search; works on SQLite files too).
pub fn count_mentions(p: &Path, task_id: &str) -> usize {
    let Ok(bytes) = fs::read(p) else { return 0 };
    let needle = task_id.as_bytes();
    if needle.is_empty() || bytes.len() < needle.len() {
        return 0;
    }
    bytes.windows(needle.len()).filter(|w| *w == needle).count()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_launcher_in_the_terminal_menu_can_record_its_start() {
        let src = include_str!("../../src/terminalState.ts");
        let start = src.find("HARNESS_LAUNCHERS").expect("launcher list");
        let block = &src[start..src[start..].find("];").map(|e| start + e).expect("list end")];
        let keys: Vec<&str> = block.split("key: \"").skip(1).filter_map(|r| r.split('"').next()).collect();
        assert!(keys.len() >= 5, "parsed {keys:?}");
        for k in keys {
            assert!(HARNESS_KEYS.contains(&k), "launcher {k} is offered in the terminal but its start would be refused");
        }
    }

    #[test]
    fn latest_per_task_keeps_each_tickets_newest() {
        let s = |t: &str, h: &str| HarnessSession { task_id: t.into(), harness: h.into(), session_id: "x".into(), cwd: String::new(), started_at: String::new(), updated_at: String::new(), source: "launched".into() };
        let out = latest_per_task(vec![s("A", "agy"), s("B", "claude"), s("A", "claude")]);
        assert_eq!(out.iter().map(|x| (x.task_id.as_str(), x.harness.as_str())).collect::<Vec<_>>(), vec![("A", "agy"), ("B", "claude")]);
    }
    use std::thread::sleep;

    fn temp_stores(tag: &str) -> (PathBuf, Stores) {
        let root = std::env::temp_dir().join(format!("jefecito-sessions-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let s = Stores {
            claude_projects: root.join("claude"),
            codex_sessions: root.join("codex"),
            agy_conversations: root.join("agy"),
        };
        fs::create_dir_all(&s.claude_projects).unwrap();
        fs::create_dir_all(&s.codex_sessions).unwrap();
        fs::create_dir_all(&s.agy_conversations).unwrap();
        (root, s)
    }

    #[test]
    fn a_claude_session_never_used_is_marked_unused() {
        let (root, s) = temp_stores("unused");
        let cwd = r"C:\repo\app";
        let mk = |id: &str, harness: &str, source: &str| HarnessSession { task_id: "PLA-1".into(), harness: harness.into(), session_id: id.into(), cwd: cwd.into(), started_at: String::new(), updated_at: String::new(), source: source.into() };
        let cdir = s.claude_projects.join(claude_dir_name(cwd));
        fs::create_dir_all(&cdir).unwrap();
        fs::write(cdir.join("used-id.jsonl"), b"{}").unwrap();
        let other = s.claude_projects.join("C--elsewhere");
        fs::create_dir_all(&other).unwrap();
        fs::write(other.join("moved-id.jsonl"), b"{}").unwrap();

        let mut never = mk("never-id", "claude", "launched");
        mark_unused(&s, &mut never, cwd);
        assert_eq!(never.source, "unused");
        for (id, harness, source) in [("used-id", "claude", "launched"), ("moved-id", "claude", "launched"), ("never-id", "claude", "found"), ("never-id", "codex", "launched")] {
            let mut x = mk(id, harness, source);
            mark_unused(&s, &mut x, cwd);
            assert_eq!(x.source, source, "{id} {harness} {source} keeps its source");
        }
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn an_unused_claude_id_falls_back_to_the_tickets_conversation() {
        let (root, s) = temp_stores("recover");
        let cwd = r"C:\repo\app";
        let mk = |id: &str, task: &str| HarnessSession { task_id: task.into(), harness: "claude".into(), session_id: id.into(), cwd: cwd.into(), started_at: String::new(), updated_at: String::new(), source: "launched".into() };
        let cdir = s.claude_projects.join(claude_dir_name(cwd));
        fs::create_dir_all(&cdir).unwrap();
        fs::write(cdir.join("real-work.jsonl"), "PLA-1 ".repeat(5)).unwrap();

        let mut invented = mk("invented-id", "PLA-1");
        recover_unused(&s, &mut invented, cwd);
        assert_eq!((invented.session_id.as_str(), invented.source.as_str()), ("real-work", "guess"));

        let mut nothing_else = mk("invented-id", "PLA-9");
        recover_unused(&s, &mut nothing_else, cwd);
        assert_eq!((nothing_else.session_id.as_str(), nothing_else.source.as_str()), ("invented-id", "unused"), "no other conversation: start fresh under the same id");

        let mut saved = mk("real-work", "PLA-1");
        recover_unused(&s, &mut saved, cwd);
        assert_eq!(saved.source, "launched", "a saved session is kept");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn claude_folder_names_match_claude_code() {
        assert_eq!(claude_dir_name(r"C:\Users\me\OracliomNew\Oracliom"), "C--Users-me-OracliomNew-Oracliom");
        assert_eq!(claude_dir_name("/home/me/my_repo"), "-home-me-my-repo");
    }

    #[test]
    fn finds_sessions_created_after_the_start() {
        let (root, s) = temp_stores("after");
        let cwd = r"C:\repo\app";
        // An older agy conversation for the same ticket, then the start, then the new one.
        fs::write(s.agy_conversations.join("old-id.db"), b"..PLA-1..").unwrap();
        sleep(Duration::from_millis(30));
        let since = SystemTime::now() + START_SLACK; // slack cancels out: only files from here on count
        sleep(Duration::from_millis(30));
        fs::write(s.agy_conversations.join("other-ticket.db"), b"..PLA-2..").unwrap();
        fs::write(s.agy_conversations.join("new-id.db"), b"..PLA-1..PLA-1..").unwrap();
        assert_eq!(find_after_start(&s, "agy", "PLA-1", cwd, since).as_deref(), Some("new-id"));
        assert_eq!(find_after_start(&s, "agy", "PLA-9", cwd, since), None, "agy needs the ticket mentioned");

        let day = s.codex_sessions.join("2026").join("12").join("09");
        fs::create_dir_all(&day).unwrap();
        let header = |id: &str, dir: &str| format!("{{\"type\":\"session_meta\",\"payload\":{{\"id\":\"{id}\",\"cwd\":{}}}}}\n", serde_json::to_string(dir).unwrap());
        fs::write(day.join("rollout-a.jsonl"), header("codex-other-dir", r"C:\elsewhere")).unwrap();
        fs::write(day.join("rollout-b.jsonl"), header("codex-mine", r"c:\repo\app\")).unwrap();
        assert_eq!(find_after_start(&s, "codex", "PLA-1", cwd, since).as_deref(), Some("codex-mine"));
        assert_eq!(codex_header(&day.join("rollout-b.jsonl")), Some(("codex-mine".into(), r"c:\repo\app\".into())));

        let cdir = s.claude_projects.join(claude_dir_name(cwd));
        fs::create_dir_all(&cdir).unwrap();
        fs::write(cdir.join("claude-session.jsonl"), b"{}").unwrap();
        assert_eq!(find_after_start(&s, "claude", "PLA-1", cwd, since).as_deref(), Some("claude-session"));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn guesses_the_conversation_that_mentions_the_ticket_most() {
        let (root, s) = temp_stores("guess");
        fs::write(s.agy_conversations.join("overview.db"), "PLA-1 PLA-2 PLA-1 PLA-1").unwrap();
        fs::write(s.agy_conversations.join("worked-on-it.db"), "PLA-1 ".repeat(50)).unwrap();
        fs::write(s.agy_conversations.join("barely.db"), "PLA-1").unwrap();
        assert_eq!(guess(&s, "agy", "PLA-1", "").as_deref(), Some("worked-on-it"));
        assert_eq!(guess(&s, "agy", "PLA-7", ""), None, "fewer than 3 mentions is not a match");
        assert_eq!(count_mentions(&s.agy_conversations.join("overview.db"), "PLA-1"), 3);
        let _ = fs::remove_dir_all(root);
    }
}
