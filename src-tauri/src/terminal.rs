//! One interactive shell per ticket, running in a pseudo-terminal (PTY).
//!
//! The shell starts in the ticket's repo, with the ticket's id, project and
//! branch in its environment, so a harness started there (claude, agy, codex)
//! knows which ticket it works on. Output reaches the window as
//! `terminal-output` events; the last part is kept so a reopened tab can
//! redraw it. Only the window can start a shell: the local HTTP API cannot.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::logger;

/// How much recent output each terminal keeps for redrawing, in bytes.
const SCROLLBACK_LIMIT: usize = 512 * 1024;

/// Recent output plus the count of every byte sent since the shell started.
/// `total` lets the window drop events it already has from a snapshot.
#[derive(Default)]
pub struct Scrollback {
    data: String,
    total: u64,
}

impl Scrollback {
    /// Appends a chunk and returns the stream offset where it starts.
    pub fn push(&mut self, chunk: &str, limit: usize) -> u64 {
        let offset = self.total;
        self.total += chunk.len() as u64;
        self.data.push_str(chunk);
        if self.data.len() > limit {
            let mut cut = self.data.len() - limit;
            while !self.data.is_char_boundary(cut) {
                cut += 1;
            }
            self.data.drain(..cut);
        }
        offset
    }
}

/// Turns PTY bytes into text, holding back a character split across reads.
#[derive(Default)]
pub struct Utf8Carry {
    pending: Vec<u8>,
}

impl Utf8Carry {
    pub fn push(&mut self, bytes: &[u8]) -> String {
        self.pending.extend_from_slice(bytes);
        let mut out = String::new();
        let mut rest: &[u8] = &self.pending;
        loop {
            match std::str::from_utf8(rest) {
                Ok(s) => {
                    out.push_str(s);
                    rest = &[];
                    break;
                }
                Err(e) => {
                    let good = e.valid_up_to();
                    out.push_str(std::str::from_utf8(&rest[..good]).unwrap_or_default());
                    match e.error_len() {
                        Some(bad) => {
                            out.push('\u{FFFD}');
                            rest = &rest[good + bad..];
                        }
                        None => {
                            rest = &rest[good..];
                            break;
                        }
                    }
                }
            }
        }
        self.pending = rest.to_vec();
        out
    }
}

/// Where a ticket's shell starts: its repo, else the first project folder that
/// exists, else the home folder.
pub fn resolve_cwd(repo_path: &str, project_paths: &[String], home: Option<PathBuf>) -> PathBuf {
    let candidates = std::iter::once(repo_path.to_string()).chain(project_paths.iter().cloned());
    for c in candidates {
        let c = c.trim();
        if !c.is_empty() && Path::new(c).is_dir() {
            return PathBuf::from(c);
        }
    }
    home.unwrap_or_else(|| PathBuf::from("."))
}

/// The shell to run: JEFECITO_SHELL when set, else PowerShell 7 or Windows
/// PowerShell on Windows, else $SHELL or bash.
pub fn pick_shell(override_shell: Option<String>, windows: bool, has_pwsh: bool, unix_shell: Option<String>) -> Vec<String> {
    if let Some(s) = override_shell.filter(|s| !s.trim().is_empty()) {
        return vec![s];
    }
    if windows {
        let exe = if has_pwsh { "pwsh.exe" } else { "powershell.exe" };
        return vec![exe.into(), "-NoLogo".into()];
    }
    vec![unix_shell.filter(|s| !s.trim().is_empty()).unwrap_or_else(|| "/bin/bash".into())]
}

/// Environment that tells a harness which ticket this terminal belongs to.
pub fn ticket_env(task_id: &str, project_id: &str, branch: &str, repo: &str) -> Vec<(String, String)> {
    vec![
        ("TERM".into(), "xterm-256color".into()),
        ("COLORTERM".into(), "truecolor".into()),
        ("JEFECITO_TASK_ID".into(), task_id.into()),
        ("JEFECITO_PROJECT_ID".into(), project_id.into()),
        ("JEFECITO_BRANCH".into(), branch.into()),
        ("JEFECITO_REPO".into(), repo.into()),
    ]
}

fn on_path(exe: &str) -> bool {
    std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).any(|d| d.join(exe).is_file()))
        .unwrap_or(false)
}

fn default_shell() -> Vec<String> {
    pick_shell(
        std::env::var("JEFECITO_SHELL").ok(),
        cfg!(windows),
        cfg!(windows) && on_path("pwsh.exe"),
        std::env::var("SHELL").ok(),
    )
}

struct Session {
    generation: u64,
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    scrollback: Arc<Mutex<Scrollback>>,
    cwd: String,
    shell: String,
}

fn sessions() -> &'static Mutex<HashMap<String, Session>> {
    static SESSIONS: OnceLock<Mutex<HashMap<String, Session>>> = OnceLock::new();
    SESSIONS.get_or_init(|| Mutex::new(HashMap::new()))
}

static GENERATION: AtomicU64 = AtomicU64::new(1);

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub task_id: String,
    pub cwd: String,
    pub shell: String,
    /// Recent output to draw before live events.
    pub data: String,
    /// Stream offset just past `data`; events starting before it are already in `data`.
    pub end: u64,
    /// False when this attached to a shell that was already running.
    pub started: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct OutputEvent {
    task_id: String,
    offset: u64,
    data: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ExitEvent {
    task_id: String,
    code: Option<u32>,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { rows: rows.max(2), cols: cols.max(10), pixel_width: 0, pixel_height: 0 }
}

/// Attaches to the ticket's running shell, or starts one in `cwd`.
pub fn open(app: AppHandle, task_id: &str, cwd: PathBuf, env: Vec<(String, String)>, cols: u16, rows: u16) -> Result<Snapshot, String> {
    let mut map = sessions().lock().map_err(|e| e.to_string())?;
    if let Some(s) = map.get(task_id) {
        let _ = s.master.resize(size(cols, rows));
        let sb = s.scrollback.lock().map_err(|e| e.to_string())?;
        return Ok(Snapshot { task_id: task_id.into(), cwd: s.cwd.clone(), shell: s.shell.clone(), data: sb.data.clone(), end: sb.total, started: false });
    }

    let pair = native_pty_system().openpty(size(cols, rows)).map_err(|e| e.to_string())?;
    let argv = default_shell();
    let mut cmd = CommandBuilder::new(&argv[0]);
    cmd.args(&argv[1..]);
    cmd.cwd(&cwd);
    for (k, v) in env {
        cmd.env(k, v);
    }
    let mut child = pair.slave.spawn_command(cmd).map_err(|e| format!("could not start {}: {e}", argv[0]))?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let killer = child.clone_killer();
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst);
    let scrollback = Arc::new(Mutex::new(Scrollback::default()));
    let cwd_s = cwd.to_string_lossy().to_string();
    logger::info("terminal", &format!("started {} for {task_id} in {cwd_s}", argv[0]));

    {
        let app = app.clone();
        let id = task_id.to_string();
        let sb = scrollback.clone();
        std::thread::spawn(move || {
            let mut utf8 = Utf8Carry::default();
            let mut buf = [0u8; 8192];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        let text = utf8.push(&buf[..n]);
                        if text.is_empty() {
                            continue;
                        }
                        let offset = match sb.lock() {
                            Ok(mut s) => s.push(&text, SCROLLBACK_LIMIT),
                            Err(_) => break,
                        };
                        let _ = app.emit("terminal-output", OutputEvent { task_id: id.clone(), offset, data: text });
                    }
                }
            }
        });
    }
    {
        let id = task_id.to_string();
        std::thread::spawn(move || {
            let code = child.wait().ok().map(|s| s.exit_code());
            logger::info("terminal", &format!("shell for {id} exited ({code:?})"));
            // Dropping the session closes the PTY, which ends the reader thread.
            if let Ok(mut map) = sessions().lock() {
                if map.get(&id).map(|s| s.generation) == Some(generation) {
                    map.remove(&id);
                }
            }
            let _ = app.emit("terminal-exit", ExitEvent { task_id: id, code });
        });
    }

    map.insert(
        task_id.to_string(),
        Session { generation, master: pair.master, writer, killer, scrollback, cwd: cwd_s.clone(), shell: argv[0].clone() },
    );
    Ok(Snapshot { task_id: task_id.into(), cwd: cwd_s, shell: argv[0].clone(), data: String::new(), end: 0, started: true })
}

pub fn write(task_id: &str, data: &str) -> Result<(), String> {
    let mut map = sessions().lock().map_err(|e| e.to_string())?;
    let s = map.get_mut(task_id).ok_or("terminal is not running")?;
    s.writer.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
    s.writer.flush().map_err(|e| e.to_string())
}

pub fn resize(task_id: &str, cols: u16, rows: u16) -> Result<(), String> {
    let map = sessions().lock().map_err(|e| e.to_string())?;
    if let Some(s) = map.get(task_id) {
        s.master.resize(size(cols, rows)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Stops the ticket's shell; the exit event follows when it is gone.
pub fn close(task_id: &str) -> Result<bool, String> {
    let mut map = sessions().lock().map_err(|e| e.to_string())?;
    match map.get_mut(task_id) {
        Some(s) => {
            let _ = s.killer.kill();
            Ok(true)
        }
        None => Ok(false),
    }
}

/// Ids of tickets that have a running shell.
pub fn running() -> Vec<String> {
    sessions().lock().map(|m| m.keys().cloned().collect()).unwrap_or_default()
}

/// Stops every shell, so none outlives the app.
pub fn close_all() {
    if let Ok(mut map) = sessions().lock() {
        for s in map.values_mut() {
            let _ = s.killer.kill();
        }
        map.clear();
    }
}

