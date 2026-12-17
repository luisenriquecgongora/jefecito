//! One interactive shell per ticket, running in a pseudo-terminal (PTY).
//!
//! The shell starts in the ticket's repo, with the ticket's id, project and
//! branch in its environment, so a harness started there (claude, agy, codex)
//! knows which ticket it works on. Shells run in the terminal daemon
//! (`ptyd`), a separate process, so they keep running while Jefecito restarts;
//! this module asks it to start, write to, resize and stop them, and mirrors
//! their output, which reaches the window as `terminal-output` events. The
//! last part is kept so a reopened tab can redraw it. Only the window can
//! start a shell: the local HTTP API cannot.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

use crate::{logger, ptyd};

/// Active DEC private modes seen in a shell's output stream (alt screen, mouse reporting,
/// bracketed paste, application cursor keys). Kept apart from the 512 KB byte ring so a
/// reattached terminal still knows how to route mouse wheel and paste events after heavy TUI output.
#[derive(Default, Debug, Clone, PartialEq, Eq)]
pub struct TerminalModes {
    pub alt_screen: bool,
    pub app_cursor: bool,
    pub mouse_protocol: Option<u16>,
    pub mouse_encoding: Option<u16>,
    pub send_focus: bool,
    pub bracketed_paste: bool,
    carry: String,
}

impl TerminalModes {
    pub fn feed(&mut self, chunk: &str) {
        let owned;
        let bytes = if self.carry.is_empty() {
            chunk.as_bytes()
        } else {
            owned = format!("{}{}", self.carry, chunk);
            self.carry.clear();
            owned.as_bytes()
        };
        let mut i = 0;
        while i < bytes.len() {
            if bytes[i] != 0x1b {
                i += 1;
                continue;
            }
            if i + 1 == bytes.len() {
                self.carry.push('\x1b');
                break;
            }
            if bytes[i + 1] == b'c' {
                // RIS (full terminal reset) clears every private mode.
                *self = TerminalModes::default();
                i += 2;
                continue;
            }
            if bytes[i + 1] != b'[' {
                i += 1;
                continue;
            }
            if i + 2 == bytes.len() {
                self.carry.push_str("\x1b[");
                break;
            }
            if bytes[i + 2] != b'?' {
                i += 2;
                continue;
            }
            let mut j = i + 3;
            while j < bytes.len() && (bytes[j].is_ascii_digit() || bytes[j] == b';') {
                j += 1;
            }
            if j == bytes.len() {
                if j - i <= 64 {
                    if let Ok(s) = std::str::from_utf8(&bytes[i..j]) {
                        self.carry.push_str(s);
                    }
                }
                break;
            }
            if bytes[j] == b'h' || bytes[j] == b'l' {
                let enable = bytes[j] == b'h';
                if let Ok(params) = std::str::from_utf8(&bytes[i + 3..j]) {
                    for part in params.split(';') {
                        if let Ok(code) = part.parse::<u16>() {
                            self.apply_dec_private(code, enable);
                        }
                    }
                }
                i = j + 1;
            } else {
                i = j;
            }
        }
    }

    fn apply_dec_private(&mut self, code: u16, enable: bool) {
        match code {
            1 => self.app_cursor = enable,
            47 | 1047 | 1049 => self.alt_screen = enable,
            9 | 1000 | 1002 | 1003 => self.mouse_protocol = if enable { Some(code) } else { None },
            1004 => self.send_focus = enable,
            1006 | 1016 => self.mouse_encoding = if enable { Some(code) } else { None },
            2004 => self.bracketed_paste = enable,
            _ => {}
        }
    }

    /// VT prefix that puts a fresh xterm.js instance back into the active modes.
    pub fn restore_sequence(&self) -> String {
        let mut out = String::new();
        if self.alt_screen {
            out.push_str("\x1b[?1049h");
        }
        if self.app_cursor {
            out.push_str("\x1b[?1h");
        }
        if let Some(m) = self.mouse_protocol {
            out.push_str(&format!("\x1b[?{m}h"));
        }
        if let Some(e) = self.mouse_encoding {
            out.push_str(&format!("\x1b[?{e}h"));
        }
        if self.send_focus {
            out.push_str("\x1b[?1004h");
        }
        if self.bracketed_paste {
            out.push_str("\x1b[?2004h");
        }
        out
    }
}

/// Recent output plus the count of every byte sent since the shell started.
/// `total` lets the window drop events it already has from a snapshot.
#[derive(Default)]
pub struct Scrollback {
    pub(crate) data: String,
    pub(crate) total: u64,
    /// When output last arrived; a quiet terminal may be waiting for the user.
    pub(crate) last_output: Option<std::time::Instant>,
    /// Active DEC private modes, preserved even after the front of `data` is trimmed.
    pub(crate) modes: TerminalModes,
}

impl Scrollback {
    /// Recent output received from elsewhere, ending at stream offset `total`, last added `quiet` ago.
    pub fn restored(data: String, total: u64, quiet: Option<std::time::Duration>) -> Self {
        let last_output = quiet.and_then(|q| std::time::Instant::now().checked_sub(q));
        let mut modes = TerminalModes::default();
        modes.feed(&data);
        Scrollback { data, total, last_output, modes }
    }

    /// Appends a chunk and returns the stream offset where it starts.
    pub fn push(&mut self, chunk: &str, limit: usize) -> u64 {
        let offset = self.total;
        self.total += chunk.len() as u64;
        self.last_output = Some(std::time::Instant::now());
        self.modes.feed(chunk);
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

    /// Output to replay into a newly attached terminal window: when the ring has trimmed older
    /// startup bytes, prepends the active DEC private modes (alt screen, mouse capture, paste)
    /// so TUIs like OpenCode keep receiving mouse wheel events after tab switches or Own window.
    pub fn snapshot_data(&self) -> String {
        if self.total <= self.data.len() as u64 {
            return self.data.clone();
        }
        let prefix = self.modes.restore_sequence();
        if prefix.is_empty() {
            self.data.clone()
        } else {
            format!("{prefix}{}", self.data)
        }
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

const CLI_PY: &str = include_str!("../../cli/jefecito.py");

/// Writes the bundled `jefecito` Python CLI and platform shim into `dir` if missing or outdated.
pub fn ensure_cli_bin_in(dir: &Path) -> std::io::Result<PathBuf> {
    std::fs::create_dir_all(dir)?;
    let py = dir.join("jefecito.py");
    if std::fs::read_to_string(&py).ok().as_deref() != Some(CLI_PY) {
        std::fs::write(&py, CLI_PY)?;
    }
    #[cfg(windows)]
    {
        let shim = dir.join("jefecito.cmd");
        let body = "@echo off\r\npython \"%~dp0jefecito.py\" %*\r\n";
        if std::fs::read_to_string(&shim).ok().as_deref() != Some(body) {
            std::fs::write(&shim, body)?;
        }
    }
    #[cfg(not(windows))]
    {
        use std::os::unix::fs::PermissionsExt;
        let shim = dir.join("jefecito");
        let body = "#!/usr/bin/env sh\nexec python3 \"$(dirname \"$0\")/jefecito.py\" \"$@\"\n";
        if std::fs::read_to_string(&shim).ok().as_deref() != Some(body) {
            std::fs::write(&shim, body)?;
        }
        let _ = std::fs::set_permissions(&shim, std::fs::Permissions::from_mode(0o755));
    }
    Ok(dir.to_path_buf())
}

/// Ensures the `jefecito` CLI shim exists in `<db_dir>/bin` so every ticket terminal can invoke `jefecito`.
pub fn ensure_cli_bin() -> Option<PathBuf> {
    let db = crate::db::db_path();
    let dir = db.parent().map(Path::to_path_buf).unwrap_or_else(|| PathBuf::from(".")).join("bin");
    ensure_cli_bin_in(&dir).ok()
}

/// Prepends `dir` to a PATH value unless it is already present.
pub fn prepend_path(dir: &Path, existing: Option<&std::ffi::OsStr>) -> String {
    let existing_paths: Vec<PathBuf> = existing.map(std::env::split_paths).map(|it| it.collect()).unwrap_or_default();
    let already = existing_paths.iter().any(|p| {
        if cfg!(windows) {
            p.to_string_lossy().eq_ignore_ascii_case(&dir.to_string_lossy())
        } else {
            p == dir
        }
    });
    if already {
        return existing.map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    }
    let mut merged = Vec::with_capacity(existing_paths.len() + 1);
    merged.push(dir.to_path_buf());
    merged.extend(existing_paths);
    std::env::join_paths(&merged)
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|_| {
            let sep = if cfg!(windows) { ";" } else { ":" };
            match existing.filter(|s| !s.is_empty()) {
                Some(prev) => format!("{}{sep}{}", dir.display(), prev.to_string_lossy()),
                None => dir.display().to_string(),
            }
        })
}

/// Environment that tells a harness which ticket this terminal belongs to, and puts `jefecito` on PATH.
pub fn ticket_env(task_id: &str, project_id: &str, branch: &str, repo: &str) -> Vec<(String, String)> {
    let mut env = vec![
        ("TERM".into(), "xterm-256color".into()),
        ("COLORTERM".into(), "truecolor".into()),
        ("JEFECITO_TASK_ID".into(), task_id.into()),
        ("JEFECITO_PROJECT_ID".into(), project_id.into()),
        ("JEFECITO_BRANCH".into(), branch.into()),
        ("JEFECITO_REPO".into(), repo.into()),
    ];
    if let Some(bin_dir) = ensure_cli_bin() {
        let (path_key, existing) = std::env::vars_os()
            .find(|(k, _)| k.eq_ignore_ascii_case("PATH"))
            .map(|(k, v)| (k.to_string_lossy().into_owned(), Some(v)))
            .unwrap_or_else(|| ("PATH".into(), None));
        env.push((path_key, prepend_path(&bin_dir, existing.as_deref())));
    }
    env
}

/// Label of the window that shows a ticket's terminal on its own: `terminal-<ticket id>`.
/// Labels allow letters, digits, `-` and `_`; anything else in the id is dropped.
pub fn window_label(task_id: &str) -> String {
    let safe: String = task_id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
    format!("terminal-{safe}")
}

/// Where a ticket's launch prompt is written: `prompts/<ticket id>.md` beside the database.
pub fn prompt_path(task_id: &str) -> PathBuf {
    let db = crate::db::db_path();
    let base = db.parent().map(Path::to_path_buf).unwrap_or_else(|| PathBuf::from("."));
    let safe: String = task_id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
    base.join("prompts").join(format!("{safe}.md"))
}

/// Saves the prompt a harness is started with, so the command line only has to carry its path.
pub fn write_prompt(task_id: &str, content: &str) -> Result<PathBuf, String> {
    let path = prompt_path(task_id);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("could not create {}: {e}", dir.display()))?;
    }
    std::fs::write(&path, content).map_err(|e| format!("could not write {}: {e}", path.display()))?;
    Ok(path)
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

/// What this process knows about a shell the terminal daemon runs: its recent
/// output (kept current by the daemon's event stream) and where it runs.
struct Mirror {
    scrollback: Scrollback,
    cwd: String,
    /// The shell's process id: harnesses are found among its descendants.
    pid: Option<u32>,
    /// The harness last seen running, to record a new one once.
    seen: Option<&'static str>,
    /// True while the terminal shows a usage limit, so the limit is recorded once.
    limited: bool,
}

impl Mirror {
    fn new(cwd: String, pid: Option<u32>) -> Self {
        Mirror { scrollback: Scrollback::default(), cwd, pid, seen: None, limited: false }
    }
}

fn mirrors() -> &'static Mutex<HashMap<String, Mirror>> {
    static MIRRORS: OnceLock<Mutex<HashMap<String, Mirror>>> = OnceLock::new();
    MIRRORS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// The connection requests go over; reopened (and the daemon restarted) when it breaks.
fn requests() -> &'static Mutex<Option<ptyd::Conn>> {
    static CONN: OnceLock<Mutex<Option<ptyd::Conn>>> = OnceLock::new();
    CONN.get_or_init(|| Mutex::new(None))
}

fn call(req: Value) -> Result<Value, String> {
    let mut guard = requests().lock().map_err(|e| e.to_string())?;
    for attempt in 0..2 {
        if guard.is_none() {
            *guard = Some(ptyd::connect_or_spawn()?);
        }
        let conn = guard.as_mut().ok_or("no terminal daemon")?;
        match conn.call(req.clone()) {
            Ok(v) => return Ok(v),
            Err(ptyd::CallError::Remote(e)) => return Err(e),
            Err(ptyd::CallError::Io(e)) => {
                *guard = None;
                if attempt == 1 {
                    return Err(e);
                }
            }
        }
    }
    Err("terminal daemon unreachable".into())
}

#[derive(Serialize, Deserialize, Clone)]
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

/// Ticket ids whose shells were already running when this launch first looked for the
/// daemon (empty when there was none). Unset until that first look is done.
fn at_startup() -> &'static OnceLock<Vec<String>> {
    static AT_STARTUP: OnceLock<Vec<String>> = OnceLock::new();
    &AT_STARTUP
}

/// Shells that outlived the previous Jefecito, or None while still finding out.
pub fn running_at_startup() -> Option<Vec<String>> {
    at_startup().get().cloned()
}

/// Follows the terminal daemon's events for as long as the app runs: keeps the
/// mirrors current and forwards output and exits to the windows.
pub fn start(app: AppHandle) {
    std::thread::spawn(move || {
        let mut logged_wait = false;
        loop {
            let Some(conn) = ptyd::connect_existing() else {
                let _ = at_startup().set(vec![]);
                // No daemon yet: the first terminal opened starts one.
                if !logged_wait {
                    logger::info("terminal", "no terminal daemon running yet");
                    logged_wait = true;
                }
                std::thread::sleep(std::time::Duration::from_millis(400));
                continue;
            };
            logged_wait = false;
            let Ok(mut events) = conn.subscribe() else { continue };
            logger::info("terminal", "following the terminal daemon");
            loop {
                match events.next() {
                    Ok(ev) => apply_event(&app, &ev),
                    Err(e) => {
                        logger::warn("terminal", &format!("lost the terminal daemon: {e}"));
                        break;
                    }
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(400));
        }
    });
}

fn as_pid(v: &Value) -> Option<u32> {
    v.as_u64().map(|p| p as u32)
}

fn apply_event(app: &AppHandle, ev: &Value) {
    let id = ev["taskId"].as_str().unwrap_or("").to_string();
    match ev["ev"].as_str().unwrap_or("") {
        "sync" => {
            let empty = vec![];
            let list = ev["sessions"].as_array().unwrap_or(&empty);
            let mut outputs = vec![];
            let mut gone = vec![];
            if let Ok(mut map) = mirrors().lock() {
                let mut next = HashMap::new();
                for s in list {
                    let sid = s["taskId"].as_str().unwrap_or("").to_string();
                    let data = s["data"].as_str().unwrap_or("").to_string();
                    let end = s["end"].as_u64().unwrap_or(0);
                    let known = map.get(&sid).map(|m| m.scrollback.total).unwrap_or(0);
                    if let Some((offset, missed)) = catch_up(&data, end, known) {
                        outputs.push(OutputEvent { task_id: sid.clone(), offset, data: missed });
                    }
                    let seen = map.get(&sid).and_then(|m| m.seen);
                    let quiet = s["quietMs"].as_u64().map(std::time::Duration::from_millis);
                    let mut m = Mirror::new(s["cwd"].as_str().unwrap_or("").into(), as_pid(&s["pid"]));
                    m.seen = seen;
                    m.scrollback = Scrollback::restored(data, end, quiet);
                    next.insert(sid, m);
                }
                gone = map.keys().filter(|k| !next.contains_key(*k)).cloned().collect();
                let mut ids: Vec<String> = next.keys().cloned().collect();
                ids.sort();
                let _ = at_startup().set(ids);
                *map = next;
            }
            for o in outputs {
                let _ = app.emit("terminal-output", o);
            }
            for task_id in gone {
                let _ = app.emit("terminal-exit", ExitEvent { task_id, code: None });
            }
        }
        "started" => {
            if let Ok(mut map) = mirrors().lock() {
                map.insert(id, Mirror::new(ev["cwd"].as_str().unwrap_or("").into(), as_pid(&ev["pid"])));
            }
        }
        "output" => {
            let offset = ev["offset"].as_u64().unwrap_or(0);
            let data = ev["data"].as_str().unwrap_or("").to_string();
            let fresh = match mirrors().lock() {
                Ok(mut map) => {
                    let m = map.entry(id.clone()).or_insert_with(|| Mirror::new(String::new(), None));
                    // A chunk the sync already carried arrives again: skip it.
                    if offset < m.scrollback.total {
                        false
                    } else {
                        m.scrollback.push(&data, ptyd::SCROLLBACK_LIMIT);
                        true
                    }
                }
                Err(_) => false,
            };
            if fresh {
                let _ = app.emit("terminal-output", OutputEvent { task_id: id, offset, data });
            }
        }
        "exit" => {
            if let Ok(mut map) = mirrors().lock() {
                map.remove(&id);
            }
            let code = ev["code"].as_u64().map(|c| c as u32);
            let _ = app.emit("terminal-exit", ExitEvent { task_id: id, code });
        }
        _ => {}
    }
}

/// Output a window missed while this process was not following the daemon: what
/// `data` (the daemon's last bytes, ending at stream offset `end`) holds past `known`.
pub fn catch_up(data: &str, end: u64, known: u64) -> Option<(u64, String)> {
    if end <= known || data.is_empty() {
        return None;
    }
    let start = end.saturating_sub(data.len() as u64);
    if known <= start {
        return Some((start, data.to_string()));
    }
    let skip = (known - start) as usize;
    data.get(skip..).filter(|s| !s.is_empty()).map(|s| (known, s.to_string()))
}

/// Attaches to the ticket's running shell, or has the terminal daemon start one in `cwd`.
pub fn open(task_id: &str, cwd: PathBuf, env: Vec<(String, String)>, cols: u16, rows: u16) -> Result<Snapshot, String> {
    let argv = default_shell();
    let reply = call(json!({"op": "open", "taskId": task_id, "cwd": cwd.to_string_lossy(), "argv": argv, "env": env, "cols": cols, "rows": rows}))?;
    let snap: Snapshot = serde_json::from_value(reply).map_err(|e| format!("bad reply from the terminal daemon: {e}"))?;
    if let Ok(mut map) = mirrors().lock() {
        map.entry(task_id.to_string()).or_insert_with(|| Mirror::new(snap.cwd.clone(), None));
    }
    Ok(snap)
}

pub fn write(task_id: &str, data: &str) -> Result<(), String> {
    call(json!({"op": "write", "taskId": task_id, "data": data})).map(|_| ())
}

pub fn resize(task_id: &str, cols: u16, rows: u16) -> Result<(), String> {
    call(json!({"op": "resize", "taskId": task_id, "cols": cols, "rows": rows})).map(|_| ())
}

/// Stops the ticket's shell; the exit event follows when it is gone.
pub fn close(task_id: &str) -> Result<bool, String> {
    call(json!({"op": "close", "taskId": task_id})).map(|v| v["closed"].as_bool().unwrap_or(false))
}

/// Readable last lines of terminal output for a small preview: colour and cursor codes
/// removed, carriage-return redraws (progress bars, spinners) collapsed to their final text,
/// trailing blank lines dropped.
pub fn tail_lines(raw: &str, n: usize) -> Vec<String> {
    if n == 0 {
        return vec![];
    }
    // Only the end matters; 32 KB holds far more than a dozen lines.
    let mut start = raw.len().saturating_sub(32 * 1024);
    while !raw.is_char_boundary(start) {
        start += 1;
    }
    let mut clean = String::with_capacity(raw.len() - start);
    let mut chars = raw[start..].chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            match chars.peek() {
                // CSI: ESC [ params, then a final byte in @..~
                Some('[') => {
                    chars.next();
                    while let Some(&d) = chars.peek() {
                        chars.next();
                        if ('@'..='~').contains(&d) { break; }
                    }
                }
                // OSC (e.g. window title): ESC ] ... ended by BEL or ESC \\
                Some(']') => {
                    chars.next();
                    while let Some(d) = chars.next() {
                        if d == '\u{7}' { break; }
                        if d == '\u{1b}' { chars.next(); break; }
                    }
                }
                _ => { chars.next(); }
            }
        } else if c == '\r' || c == '\n' || c == '\t' || !c.is_control() {
            clean.push(c);
        }
    }
    let mut lines: Vec<String> = clean
        .split('\n')
        .map(|line| {
            // A carriage return redraws the line: keep what was written last.
            let line = line.trim_end_matches('\r');
            line.rsplit('\r').next().unwrap_or("").trim_end().to_string()
        })
        .collect();
    while lines.last().is_some_and(|l| l.is_empty()) {
        lines.pop();
    }
    let skip = lines.len().saturating_sub(n);
    lines.split_off(skip)
}

/// Seconds of silence before a terminal counts as no longer working.
const QUIET_SECS: u64 = 3;

/// Phrases harnesses show when they stop for the user's answer (lower case).
/// Static TUI footer hints like "esc to cancel" are intentionally omitted because
/// Antigravity CLI and Claude display them while thinking, which would false-trigger `waiting`.
const WAITING_HINTS: &[&str] = &[
    "do you want to", "would you like", "(y/n)", "[y/n]", "y/n?", "(yes/no)", "allow ", "approve",
    "permission", "press enter", "proceed?", "continue?", "confirm", "1. yes",
    "waiting for your", "select an option", "choose an option",
];

/// Phrases harnesses show when they stop at a usage or rate limit (lower case).
const LIMIT_HINTS: &[&str] = &[
    "usage limit", "rate limit", "limit reached", "reached your limit", "hit your limit", "reached the limit",
    "quota exceeded", "exceeded your current quota", "resource_exhausted", "resource exhausted",
    "out of credits", "limit resets", "resets at", "try again in", "too many requests",
    // Antigravity: "Individual quota reached. Please upgrade your subscription to increase your limits."
    "quota reached", "increase your limits",
];

/// Phrases that mean a plan was proposed and awaits approval (lower case).
const PLAN_HINTS: &[&str] = &[
    "plan mode", "ready to code", "here is the plan", "here's the plan", "proposed plan",
    "implementation plan", "## plan", "exit plan",
];

/// What a terminal is doing, from how long it has been quiet and its last lines:
/// `working` (output in the last few seconds), `limit` (stopped at a usage or rate limit:
/// hand the ticket to another harness), `plan` (a plan awaits approval), `waiting`
/// (a question or confirmation is showing) or `idle`.
pub fn attention(lines: &[String], quiet_secs: u64) -> &'static str {
    if quiet_secs < QUIET_SECS {
        return "working";
    }
    let text = lines.join("\n").to_lowercase();
    let has = |hints: &[&str]| hints.iter().any(|h| text.contains(h));
    if has(LIMIT_HINTS) {
        "limit"
    } else if has(PLAN_HINTS) {
        "plan"
    } else if has(WAITING_HINTS) {
        "waiting"
    } else {
        "idle"
    }
}

/// Lines examined to decide a terminal's state (more than a card shows).
const ATTENTION_LINES: usize = 15;

/// A process as seen when looking for harnesses: id, parent, executable name, command line.
pub struct ProcInfo {
    pub pid: u32,
    pub parent: Option<u32>,
    pub name: String,
    pub cmd: String,
}

/// Coding harnesses recognised by executable name, or by package path when they run under node.
const HARNESSES: &[(&str, &[&str], &[&str])] = &[
    ("Claude", &["claude"], &["claude-code"]),
    ("Codex", &["codex"], &["@openai/codex", "openai-codex"]),
    ("Antigravity", &["agy", "antigravity"], &["antigravity"]),
    ("Gemini", &["gemini"], &["gemini-cli"]),
    ("OpenCode", &["opencode"], &["opencode-ai"]),
    ("Emiliano", &["emiliano", "ollama"], &["emiliano"]),
    ("Aider", &["aider"], &[]),
    ("Grok", &["grok"], &[]),
];

fn harness_of(p: &ProcInfo) -> Option<&'static str> {
    let stem = p.name.to_lowercase();
    let stem = stem.strip_suffix(".exe").unwrap_or(&stem);
    let cmd = p.cmd.to_lowercase().replace('\\', "/");
    HARNESSES.iter().find_map(|(label, exes, packages)| {
        let by_name = exes.contains(&stem);
        let by_package = !packages.is_empty() && packages.iter().any(|pkg| cmd.contains(pkg));
        (by_name || by_package).then_some(*label)
    })
}

/// The harness running under the shell `root`: the shallowest recognised descendant.
pub fn detect_harness(procs: &[ProcInfo], root: u32) -> Option<&'static str> {
    let mut frontier = vec![root];
    for _depth in 0..8 {
        let children: Vec<&ProcInfo> = procs.iter().filter(|p| p.parent.is_some_and(|pp| frontier.contains(&pp)) && p.pid != root).collect();
        if children.is_empty() {
            return None;
        }
        if let Some(h) = children.iter().find_map(|p| harness_of(p)) {
            return Some(h);
        }
        frontier = children.iter().map(|p| p.pid).collect();
    }
    None
}

/// Non-command plumbing processes skipped when reporting what command is running.
const SHELL_PLUMBING: &[&str] = &[
    "conhost", "openconsole", "cmd", "powershell", "pwsh", "bash", "sh", "zsh", "fish",
    "wsl", "wslhost", "svchost", "csrss", "dllhost", "ssh-agent",
];

fn short_command_label(p: &ProcInfo) -> Option<String> {
    let stem = p.name.to_lowercase();
    let stem = stem.strip_suffix(".exe").unwrap_or(&stem);
    if SHELL_PLUMBING.contains(&stem) || harness_of(p).is_some() {
        return None;
    }
    let cmd_lower = p.cmd.to_lowercase().replace('\\', "/");
    if stem.contains("language_server") || cmd_lower.contains("language_server") || cmd_lower.contains("mcp-server") {
        return None;
    }
    let tokens: Vec<&str> = p.cmd.split_whitespace().collect();
    if tokens.is_empty() {
        return Some(stem.to_string());
    }
    // Extract executable basename + first meaningful non-flag subcommand/script (e.g. "cargo test", "git push", "python verify.py")
    let exe_tok = tokens[0].trim_matches('"').replace('\\', "/");
    let exe = exe_tok.rsplit('/').next().unwrap_or(stem);
    let exe = exe.strip_suffix(".exe").or_else(|| exe.strip_suffix(".cmd")).unwrap_or(exe);
    let arg = tokens.iter().skip(1).find(|t| {
        let clean = t.trim_matches('"');
        !clean.is_empty() && !clean.starts_with('-')
    }).map(|t| {
        let clean = t.trim_matches('"').replace('\\', "/");
        clean.rsplit('/').next().unwrap_or(&clean).to_string()
    });
    let label = match arg {
        Some(a) if !a.is_empty() && a.to_lowercase() != exe.to_lowercase() => format!("{exe} {a}"),
        _ => exe.to_string(),
    };
    let clipped: String = label.chars().take(32).collect();
    Some(clipped)
}

/// The active foreground child command running under the ticket shell/harness, if any.
pub fn detect_child_command(procs: &[ProcInfo], root: u32) -> Option<String> {
    let mut frontier = vec![root];
    let mut deepest: Option<String> = None;
    for _depth in 0..8 {
        let children: Vec<&ProcInfo> = procs
            .iter()
            .filter(|p| p.parent.is_some_and(|pp| frontier.contains(&pp)) && p.pid != root)
            .collect();
        if children.is_empty() {
            break;
        }
        for child in &children {
            if let Some(label) = short_command_label(child) {
                deepest = Some(label);
            }
        }
        frontier = children.iter().map(|p| p.pid).collect();
    }
    deepest
}

fn is_shell_prompt_line(line: &str) -> bool {
    let t = line.trim();
    if t.is_empty() {
        return false;
    }
    (t.starts_with("PS ") && t.ends_with('>'))
        || t == ">"
        || t == "$"
        || t == "❯"
        || t.ends_with("$ ")
        || (t.contains(":\\") && t.ends_with('>'))
}

fn strip_spinner_prefix(s: &str) -> &str {
    s.trim_start_matches(|c: char| {
        matches!(
            c,
            '⠋' | '⠙' | '⠹' | '⠸' | '⠼' | '⠴' | '⠦' | '⠧' | '⠇' | '⠏'
                | '◐' | '◓' | '◑' | '◒' | '●' | '◉' | '○' | '◌' | '▸' | '▶' | '⚡' | '⚙' | '•' | '·'
        ) || c.is_whitespace()
    })
}

/// Extracts a concise live action line from recent TUI/terminal output (e.g. when Antigravity
/// runs a shell command or tool inside its sandbox/sidecar rather than as a direct PTY child).
pub fn detect_line_activity(lines: &[String]) -> Option<String> {
    let non_empty: Vec<&str> = lines.iter().map(|l| l.trim()).filter(|l| !l.is_empty()).collect();
    if non_empty.is_empty() {
        return None;
    }
    let last = *non_empty.last().unwrap();
    if is_shell_prompt_line(last) {
        return None;
    }
    const ACTION_PREFIXES: &[&str] = &[
        "running ", "executing ", "shell:", "command:", "bash(", "run_command",
        "compiling ", "building ", "bundling ", "testing ", "editing ", "writing ",
        "reading ", "searching ", "inspecting ", "installing ", "fetching ", "cloning ",
        "thinking", "analyzing", "planning", "generating", "applying ", "creating ",
        "updating ", "checking ", "verifying ", "waiting for ",
    ];
    for &raw in non_empty.iter().rev().take(12) {
        let lower = raw.to_lowercase();
        if lower.contains("? for shortcuts") || lower.contains("esc to cancel") || raw.chars().all(|c| "─━═-─|+ ".contains(c)) {
            continue;
        }
        let cleaned = strip_spinner_prefix(raw).trim();
        if cleaned.is_empty() {
            continue;
        }
        let has_spinner = cleaned.len() < raw.len();
        let cl = cleaned.to_lowercase();
        let matches_action = ACTION_PREFIXES.iter().any(|p| cl.starts_with(p) || cl.contains(p));
        if has_spinner || matches_action {
            let clipped: String = cleaned.chars().take(42).collect();
            return Some(clipped);
        }
    }
    None
}

/// Every process on the machine, read with only what harness detection needs.
fn process_table() -> Vec<ProcInfo> {
    use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
    let Ok(mut sys) = System::new() else { return vec![] };
    sys.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing().with_cmd(UpdateKind::Always));
    sys.processes()
        .iter()
        .map(|(pid, p)| ProcInfo {
            pid: pid.as_u32(),
            parent: p.parent().map(|x| x.as_u32()),
            name: p.name().to_string_lossy().to_string(),
            cmd: p.cmd().iter().map(|a| a.to_string_lossy()).collect::<Vec<_>>().join(" "),
        })
        .collect()
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TerminalTail {
    /// The last readable lines for the card preview (may be empty).
    pub lines: Vec<String>,
    /// working / waiting / plan / idle (see `attention`).
    pub state: &'static str,
    /// Seconds since the terminal last printed anything.
    pub quiet_secs: u64,
    /// The coding harness running in this terminal (Claude, Codex, ...), if any.
    pub harness: Option<&'static str>,
    /// Active foreground command or live tool action (e.g. "cargo build", "Running npm test"), if any.
    pub activity: Option<String>,
}

/// Preview lines and state of every running terminal, by ticket id.
pub fn tails(n: usize) -> HashMap<String, TerminalTail> {
    let mut newly_seen: Vec<(String, &'static str, String)> = vec![];
    let mut newly_limited: Vec<(String, &'static str)> = vec![];
    let out = tails_locked(n, &mut newly_seen, &mut newly_limited);
    // Outside the lock too: the ticket's history shows where it got stuck (see db::record_limit).
    for (task_id, harness) in newly_limited {
        if let Err(e) = crate::db::record_limit(&task_id, harness) {
            logger::warn("terminal", &format!("could not record the usage limit of {task_id}: {e}"));
        }
    }
    // Outside the sessions lock: remember harnesses typed by hand, so Resume can find their conversation.
    for (task_id, key, cwd) in newly_seen {
        crate::sessions::record_seen(&task_id, key, &cwd);
    }
    out
}

/// UI harness key for a detected harness label (only the ones that can be resumed).
pub fn harness_key(label: &str) -> Option<&'static str> {
    match label {
        "Claude" => Some("claude"),
        "Codex" => Some("codex"),
        "Antigravity" => Some("agy"),
        "OpenCode" => Some("opencode"),
        "Emiliano" => Some("emiliano"),
        "Grok" => Some("grok"),
        _ => None,
    }
}

fn tails_locked(n: usize, newly_seen: &mut Vec<(String, &'static str, String)>, newly_limited: &mut Vec<(String, &'static str)>) -> HashMap<String, TerminalTail> {
    let Ok(mut map) = mirrors().lock() else { return HashMap::new() };
    let procs = if map.is_empty() { vec![] } else { process_table() };
    map.iter_mut()
        .map(|(id, s)| {
            let sb = &s.scrollback;
            let quiet_secs = sb.last_output.map(|t| t.elapsed().as_secs()).unwrap_or(u64::MAX / 2);
            let recent = tail_lines(&sb.data, ATTENTION_LINES.max(n));
            let state = attention(&recent, quiet_secs);
            let skip = recent.len().saturating_sub(n);
            let harness = s.pid.and_then(|pid| detect_harness(&procs, pid));
            let child_cmd = s.pid.and_then(|pid| detect_child_command(&procs, pid));
            let last_harness = harness.or(s.seen);
            if s.seen != harness {
                if let Some(key) = harness.and_then(harness_key) {
                    newly_seen.push((id.clone(), key, s.cwd.clone()));
                }
                s.seen = harness;
            }
            // No harness and quiet: the user is at the shell prompt, not being asked anything.
            // A limit message stays meaningful after the harness exits: the ticket is still stuck.
            let state = if child_cmd.is_some() && state == "idle" {
                "working"
            } else if harness.is_none() && state != "working" && state != "limit" {
                "idle"
            } else {
                state
            };
            let activity = child_cmd.or_else(|| {
                if state != "idle" || quiet_secs < 45 {
                    detect_line_activity(&recent)
                } else {
                    None
                }
            });
            if state == "limit" && !s.limited {
                newly_limited.push((id.clone(), last_harness.unwrap_or("")));
            }
            if state != "working" {
                s.limited = state == "limit";
            }
            (id.clone(), TerminalTail { lines: recent[skip..].to_vec(), state, quiet_secs, harness, activity })
        })
        .collect()
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelInfo {
    pub name: String,
    pub size: String,
    pub source: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExplainResult {
    pub explanation: String,
    pub model: String,
    pub provider: String,
}

/// Lists installed local Ollama models (e.g. `qwen2.5-coder:3b`, `llama3.2:3b`).
/// Returns an empty list if Ollama is not installed or not responding.
pub fn list_local_models() -> Vec<String> {
    list_emiliano_models().into_iter().map(|m| m.name).collect()
}

/// Lists installed local models with size metadata for the Emiliano Model Hub.
pub fn list_emiliano_models() -> Vec<LocalModelInfo> {
    let mut cmd = std::process::Command::new("ollama");
    cmd.arg("list");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let Ok(out) = cmd.output() else { return vec![] };
    if !out.status.success() {
        return vec![];
    }
    parse_ollama_list_info(&String::from_utf8_lossy(&out.stdout))
}

pub fn parse_ollama_list(stdout: &str) -> Vec<String> {
    parse_ollama_list_info(stdout).into_iter().map(|m| m.name).collect()
}

pub fn parse_ollama_list_info(stdout: &str) -> Vec<LocalModelInfo> {
    stdout
        .lines()
        .skip(1)
        .filter_map(|line| {
            let parts: Vec<&str> = line.split_whitespace().collect();
            let name = parts.first()?.trim();
            if name.is_empty() || name.eq_ignore_ascii_case("name") {
                return None;
            }
            let size = if parts.len() >= 4 {
                format!("{} {}", parts[2], parts[3])
            } else {
                String::new()
            };
            Some(LocalModelInfo {
                name: name.to_string(),
                size,
                source: "emiliano/ollama".to_string(),
            })
        })
        .collect()
}

fn is_safe_model_name(model: &str) -> bool {
    let m = model.trim();
    !m.is_empty()
        && m.len() <= 80
        && m.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '/' | '-'))
}

/// Downloads a local Ollama model for Emiliano (e.g. `qwen2.5-coder:3b`, `llama3.2:3b`).
pub fn pull_local_model(model: &str) -> Result<String, String> {
    let clean = model.trim();
    if !is_safe_model_name(clean) {
        return Err("Invalid model name (use letters, digits, ., _, :, /, -)".to_string());
    }
    let mut cmd = std::process::Command::new("ollama");
    cmd.args(["pull", clean]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let out = cmd.output().map_err(|e| format!("Could not run ollama pull: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if stderr.is_empty() { format!("ollama pull {clean} failed") } else { stderr });
    }
    Ok(clean.to_string())
}

fn pick_fast_explain_model(preferred: Option<&str>, installed: &[String]) -> String {
    if let Some(m) = preferred.map(str::trim).filter(|m| is_safe_model_name(m)) {
        return m.to_string();
    }
    for prefix in ["qwen2.5-coder", "qwen3", "qwen2.5", "llama3.2", "llama3"] {
        if let Some(found) = installed.iter().find(|m| m.to_lowercase().starts_with(prefix)) {
            return found.clone();
        }
    }
    installed.first().cloned().unwrap_or_else(|| "qwen2.5-coder:3b".to_string())
}

fn ollama_http_generate(model: &str, prompt: &str) -> Result<String, String> {
    use std::io::{Read, Write};
    use std::net::{SocketAddr, TcpStream};
    let addr: SocketAddr = "127.0.0.1:11434".parse().map_err(|e| format!("{e}"))?;
    let mut stream = TcpStream::connect_timeout(&addr, std::time::Duration::from_secs(3))
        .map_err(|e| format!("Local Ollama runtime is not reachable on 127.0.0.1:11434 ({e})"))?;
    let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(45)));
    let _ = stream.set_write_timeout(Some(std::time::Duration::from_secs(5)));
    let body = serde_json::json!({
        "model": model,
        "prompt": prompt,
        "stream": false,
        "options": { "num_predict": 220, "temperature": 0.2 }
    })
    .to_string();
    let req = format!(
        "POST /api/generate HTTP/1.1\r\nHost: 127.0.0.1:11434\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    );
    stream.write_all(req.as_bytes()).map_err(|e| format!("Ollama write error: {e}"))?;
    let mut raw = String::new();
    stream.read_to_string(&mut raw).map_err(|e| format!("Ollama read error: {e}"))?;
    let (_, resp_body) = raw.split_once("\r\n\r\n").ok_or("Invalid HTTP response from Ollama")?;
    let start = resp_body.find('{').ok_or("Missing JSON body from Ollama")?;
    let end = resp_body.rfind('}').ok_or("Incomplete JSON body from Ollama")?;
    let val: serde_json::Value = serde_json::from_str(&resp_body[start..=end])
        .map_err(|e| format!("Could not parse Ollama response: {e}"))?;
    if let Some(err) = val.get("error").and_then(|v| v.as_str()) {
        return Err(err.to_string());
    }
    val.get("response")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Empty explanation returned from local model".to_string())
}

/// Fast local "What is this?" explainer powered by Emiliano / Ollama (1-2s, $0 cloud quota).
pub fn explain_selection(
    selection: &str,
    context: &str,
    task_title: &str,
    preferred_model: Option<&str>,
) -> Result<ExplainResult, String> {
    let sel: String = selection.trim().chars().take(1000).collect();
    if sel.is_empty() {
        return Err("Highlight some text first to explain it.".to_string());
    }
    let ctx: String = context.trim().chars().take(1200).collect();
    let title: String = task_title.trim().chars().take(160).collect();
    let installed = list_local_models();
    let model = pick_fast_explain_model(preferred_model, &installed);
    let prompt = format!(
        "You are Emiliano, a concise local engineering assistant inside Jefecito.\n\
         Explain what the highlighted excerpt means in 2 to 4 clear, practical sentences.\n\
         Avoid filler or preamble; get straight to the explanation.\n\n\
         Ticket: {title}\n\
         Surrounding context: {ctx}\n\n\
         Highlighted excerpt:\n\"\"\"\n{sel}\n\"\"\"\n\n\
         Explanation:"
    );

    if let Ok(answer) = ollama_http_generate(&model, &prompt) {
        return Ok(ExplainResult {
            explanation: answer,
            model,
            provider: "Emiliano (Local)".to_string(),
        });
    }

    // Fallback to Emiliano CLI if Ollama HTTP wasn't directly reachable
    let mut cmd = std::process::Command::new("emiliano");
    cmd.args(["run", &prompt, "--policy", "local", "--provider", "ollama", "--model", &model]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let out = cmd.output().map_err(|_| {
        "Could not reach Emiliano or local Ollama (127.0.0.1:11434). Start Ollama or Emiliano and try again.".to_string()
    })?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if stderr.is_empty() { "Emiliano could not generate an explanation.".to_string() } else { stderr });
    }
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if text.is_empty() {
        return Err("Emiliano returned an empty explanation.".to_string());
    }
    Ok(ExplainResult {
        explanation: text,
        model,
        provider: "Emiliano CLI".to_string(),
    })
}

/// Ids of tickets that have a running shell.
pub fn running() -> Vec<String> {
    mirrors().lock().map(|m| m.keys().cloned().collect()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ptyd::size;
    use portable_pty::{native_pty_system, CommandBuilder};
    use std::io::{Read, Write};

    #[test]
    fn scrollback_counts_every_byte_and_keeps_the_tail() {
        let mut sb = Scrollback::default();
        assert_eq!(sb.push("hello", 8), 0);
        assert_eq!(sb.push(" world", 8), 5);
        assert_eq!(sb.total, 11);
        assert_eq!(sb.data, "lo world");
    }

    #[test]
    fn catch_up_returns_only_what_was_missed() {
        // The daemon holds "cdef" ending at offset 6, so it covers offsets 2..6.
        assert_eq!(catch_up("cdef", 6, 6), None, "nothing new");
        assert_eq!(catch_up("cdef", 6, 4), Some((4, "ef".into())));
        assert_eq!(catch_up("cdef", 6, 0), Some((2, "cdef".into())), "older than the window: send all of it");
        assert_eq!(catch_up("", 6, 0), None);
        assert_eq!(catch_up("añ", 3, 1), Some((1, "ñ".into())));
        assert_eq!(catch_up("añ", 3, 2), None, "never split a character");
    }

    #[test]
    fn restored_scrollback_keeps_offsets_and_quiet_time() {
        let sb = Scrollback::restored("abc".into(), 10, Some(std::time::Duration::from_secs(5)));
        assert_eq!(sb.total, 10);
        assert!(sb.last_output.unwrap().elapsed().as_secs() >= 5);
        assert!(Scrollback::restored(String::new(), 0, None).last_output.is_none());
    }

    #[test]
    fn scrollback_trims_on_a_char_boundary() {
        let mut sb = Scrollback::default();
        sb.push("aé", 2); // 'é' is two bytes: cutting one byte would split it
        assert_eq!(sb.data, "é");
    }

    #[test]
    fn scrollback_preserves_tui_modes_after_ring_trim() {
        let mut sb = Scrollback::default();
        // Startup sequences emitted once by OpenCode (alt screen + ANY/SGR mouse + bracketed paste).
        sb.push("\x1b[?1049h\x1b[?2004h\x1b[?1000h\x1b[?1002h\x1b[?1003h\x1b[?1006h", 64);
        assert_eq!(sb.snapshot_data(), sb.data, "untrimmed snapshot already contains startup modes");

        // Push enough redraw output to evict every startup byte from the ring.
        sb.push(&"X".repeat(120), 64);
        assert!(!sb.data.contains("?1006h"), "raw ring evicted startup sequences");
        let snap = sb.snapshot_data();
        assert!(snap.starts_with("\x1b[?1049h\x1b[?1003h\x1b[?1006h\x1b[?2004h"), "snap was {snap:?}");
        assert!(snap.ends_with(&"X".repeat(64)));

        // Sequences split across chunks and combined params (e.g. ?1000;1006l) clear the modes cleanly.
        sb.push("\x1b[?100", 64);
        sb.push("3;1006;1049;2004l", 64);
        assert_eq!(sb.modes.restore_sequence(), "");
        assert_eq!(sb.snapshot_data(), sb.data, "no stale mode prefix after the TUI exits");
    }

    #[test]
    fn terminal_modes_handle_split_chunks_and_full_reset() {
        let mut m = TerminalModes::default();
        m.feed("\x1b");
        m.feed("[?1;1049;1000");
        m.feed(";1006h");
        assert!(m.alt_screen && m.app_cursor);
        assert_eq!(m.mouse_protocol, Some(1000));
        assert_eq!(m.mouse_encoding, Some(1006));
        assert_eq!(m.restore_sequence(), "\x1b[?1049h\x1b[?1h\x1b[?1000h\x1b[?1006h");
        m.feed("noise\x1bc"); // RIS full reset
        assert_eq!(m.restore_sequence(), "");
    }

    #[test]
    fn utf8_carry_joins_a_character_split_across_reads() {
        let mut c = Utf8Carry::default();
        let bytes = "ñ!".as_bytes();
        assert_eq!(c.push(&bytes[..1]), "");
        assert_eq!(c.push(&bytes[1..]), "ñ!");
        assert_eq!(c.push(&[0xFF, b'a']), "\u{FFFD}a");
    }

    #[test]
    fn cwd_prefers_repo_then_project_then_home() {
        let dir = std::env::temp_dir();
        let d = dir.to_string_lossy().to_string();
        let home = Some(PathBuf::from("HOME"));
        assert_eq!(resolve_cwd(&d, &[], home.clone()), dir);
        assert_eq!(resolve_cwd("/no/such/dir", &["".into(), d.clone()], home.clone()), dir);
        assert_eq!(resolve_cwd("", &["/no/such/dir".into()], home), PathBuf::from("HOME"));
    }

    #[test]
    fn shell_choice() {
        assert_eq!(pick_shell(Some("nu".into()), true, true, None), vec!["nu"]);
        assert_eq!(pick_shell(None, true, true, None)[0], "pwsh.exe");
        assert_eq!(pick_shell(None, true, false, None)[0], "powershell.exe");
        assert_eq!(pick_shell(Some(" ".into()), false, false, Some("/bin/zsh".into())), vec!["/bin/zsh"]);
        assert_eq!(pick_shell(None, false, false, None), vec!["/bin/bash"]);
    }

    #[test]
    fn prompt_files_are_named_after_the_ticket_only() {
        assert_eq!(prompt_path("JEF-1A2B").file_name().unwrap(), "JEF-1A2B.md");
        let tricky = prompt_path("../../evil");
        assert_eq!(tricky.file_name().unwrap(), "evil.md");
        assert_eq!(tricky.parent().unwrap().file_name().unwrap(), "prompts");
    }

    #[test]
    fn tail_lines_cleans_codes_redraws_and_blank_ends() {
        assert_eq!(tail_lines("a\nb\nc\n", 2), vec!["b", "c"]);
        assert_eq!(tail_lines("\u{1b}[1;31mred\u{1b}[0m text\n", 3), vec!["red text"]);
        assert_eq!(tail_lines("\u{1b}]0;window title\u{7}prompt> ", 3), vec!["prompt>"]);
        assert_eq!(tail_lines("10%\r50%\r100%\ndone\n\n\n", 5), vec!["100%", "done"]);
        assert_eq!(tail_lines("line\r\n", 1), vec!["line"], "CRLF endings");
        assert!(tail_lines("anything", 0).is_empty());
        assert!(tail_lines("", 3).is_empty());
    }

    #[test]
    fn attention_reads_quiet_terminals() {
        let l = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert_eq!(attention(&l(&["Do you want to proceed?"]), 0), "working", "still printing");
        assert_eq!(attention(&l(&["Edit src/a.ts?", "❯ 1. Yes", "  2. No, esc to cancel"]), 10), "waiting");
        assert_eq!(attention(&l(&["Overwrite file? [y/N]"]), 5), "waiting");
        assert_eq!(attention(&l(&["Here is the plan:", "1. add x", "Would you like to proceed?"]), 5), "plan");
        assert_eq!(attention(&l(&["PS C:\\repo>"]), 60), "idle");
        assert_eq!(attention(&l(&["You've hit your usage limit. Your limit resets at 5pm."]), 30), "limit");
        assert_eq!(attention(&l(&["Error: RESOURCE_EXHAUSTED (429)", "Do you want to retry?"]), 30), "limit", "a limit wins over a question");
        assert_eq!(attention(&l(&["rate limit reached"]), 0), "working", "still printing");
        assert_eq!(
            attention(&l(&["⚠ Individual quota reached. Please upgrade", "your subscription to increase your limits.", "Resets in 114h16m46s.", ">", "? for shortcuts    auto · Gemini 4 Neon · high"]), 30),
            "limit",
            "Antigravity's own wording"
        );
        assert_eq!(attention(&[], 60), "idle");
        assert_eq!(
            attention(&l(&["Thinking...", "esc to cancel · auto · Gemini 4 Neon"]), 10),
            "idle",
            "static TUI footer esc-to-cancel does not false-trigger waiting"
        );
    }

    #[test]
    fn cli_bin_and_prepend_path_expose_jefecito() {
        let dir = std::env::temp_dir().join(format!("jefecito-clishim-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let out = ensure_cli_bin_in(&dir).unwrap();
        assert_eq!(out, dir);
        assert!(dir.join("jefecito.py").is_file());
        if cfg!(windows) {
            assert!(dir.join("jefecito.cmd").is_file());
        } else {
            assert!(dir.join("jefecito").is_file());
        }
        let first = prepend_path(&dir, Some(std::ffi::OsStr::new("C:\\Windows\\System32")));
        assert!(first.starts_with(&dir.to_string_lossy().into_owned()));
        let second = prepend_path(&dir, Some(std::ffi::OsStr::new(&first)));
        assert_eq!(second, first, "prepend_path is idempotent");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn process_table_sees_this_test_process() {
        let me = std::process::id();
        let procs = process_table();
        assert!(procs.iter().any(|p| p.pid == me && !p.name.is_empty()), "own pid {me} missing from {} processes", procs.len());
    }

    #[test]
    fn detects_the_harness_under_the_shell() {
        let p = |pid, parent, name: &str, cmd: &str| ProcInfo { pid, parent: Some(parent), name: name.into(), cmd: cmd.into() };
        let procs = vec![
            p(10, 1, "powershell.exe", "powershell"),
            p(11, 10, "node.exe", "node C:/npm/node_modules/@anthropic-ai/claude-code/cli.js"),
            p(12, 11, "git.exe", "git status"),
            p(20, 1, "powershell.exe", "powershell"),
            p(21, 20, "codex.exe", "codex"),
            p(30, 1, "powershell.exe", "powershell"),
            p(31, 30, "cmd.exe", "cmd /c agy.cmd"),
            p(32, 31, "agy.exe", "agy --mode auto"),
            p(40, 1, "powershell.exe", "powershell"),
            p(41, 40, "node.exe", "node server.js"),
            p(50, 1, "powershell.exe", "powershell"),
            p(51, 50, "node.exe", "node C:/nodejs/node_modules/opencode-ai/bin/opencode"),
            p(60, 1, "powershell.exe", "powershell"),
            p(61, 60, "grok.exe", "grok"),
            p(62, 61, "agent.exe", "agent"),
        ];
        assert_eq!(detect_harness(&procs, 10), Some("Claude"));
        assert_eq!(detect_harness(&procs, 20), Some("Codex"));
        assert_eq!(detect_harness(&procs, 30), Some("Antigravity"));
        assert_eq!(detect_harness(&procs, 40), None, "plain node is not a harness");
        assert_eq!(detect_harness(&procs, 50), Some("OpenCode"));
        assert_eq!(detect_harness(&procs, 60), Some("Grok"));
        assert_eq!(harness_key("OpenCode"), Some("opencode"));
        assert_eq!(harness_key("Grok"), Some("grok"));
        assert_eq!(detect_harness(&procs, 99), None);
        assert_eq!(detect_child_command(&procs, 10), Some("git status".into()));
        assert_eq!(detect_child_command(&procs, 40), Some("node server.js".into()));
        assert_eq!(detect_child_command(&procs, 20), None, "codex alone has no child command");
    }

    #[test]
    fn detects_line_activity_for_quiet_shell_and_agent_tools() {
        let l = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert_eq!(
            detect_line_activity(&l(&["Running Build-Jefecito.cmd", "esc to cancel · auto · Gemini"])),
            Some("Running Build-Jefecito.cmd".into())
        );
        assert_eq!(
            detect_line_activity(&l(&["⠋ Compiling jefecito v0.15.2", "? for shortcuts"])),
            Some("Compiling jefecito v0.15.2".into())
        );
        assert_eq!(detect_line_activity(&l(&["done", "PS C:\\repo>"])), None);
    }

    #[test]
    fn parses_ollama_list_output() {
        let sample = "NAME                ID              SIZE      MODIFIED\nllama3.2:3b         a80c4f17acd5    2.0 GB    11 days ago\nqwen2.5-coder:3b    f72c60cabf62    1.9 GB    3 weeks ago\n";
        assert_eq!(parse_ollama_list(sample), vec!["llama3.2:3b", "qwen2.5-coder:3b"]);
        let info = parse_ollama_list_info(sample);
        assert_eq!(info[1].size, "1.9 GB");
        assert_eq!(pick_fast_explain_model(None, &["llama3.2:3b".into(), "qwen2.5-coder:3b".into()]), "qwen2.5-coder:3b");
        assert_eq!(pick_fast_explain_model(Some("llama3.2:3b"), &["qwen2.5-coder:3b".into()]), "llama3.2:3b");
        assert!(parse_ollama_list("").is_empty());
    }

    #[test]
    fn window_label_keeps_only_safe_characters() {
        assert_eq!(window_label("JEF-1A2B3C4D"), "terminal-JEF-1A2B3C4D");
        assert_eq!(window_label("../x y"), "terminal-xy");
    }

    #[test]
    fn env_names_the_ticket() {
        let env = ticket_env("JEF-1", "P", "feat/x", "/repo");
        assert!(env.contains(&("JEFECITO_TASK_ID".into(), "JEF-1".into())));
        assert!(env.contains(&("JEFECITO_BRANCH".into(), "feat/x".into())));
    }
    #[test]
    fn a_real_shell_sees_the_ticket_env_and_cwd() {
        let dir = std::env::temp_dir();
        let pair = native_pty_system().openpty(size(120, 30)).unwrap();
        let argv = default_shell();
        let mut cmd = CommandBuilder::new(&argv[0]);
        cmd.args(&argv[1..]);
        cmd.cwd(&dir);
        for (k, v) in ticket_env("JEF-PTY", "P", "b", "r") {
            cmd.env(k, v);
        }
        let mut child = pair.slave.spawn_command(cmd).unwrap();
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().unwrap();
        let mut writer = pair.master.take_writer().unwrap();
        let (tx, rx) = std::sync::mpsc::channel::<String>();
        std::thread::spawn(move || {
            let mut utf8 = Utf8Carry::default();
            let mut buf = [0u8; 4096];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 || tx.send(utf8.push(&buf[..n])).is_err() { break; }
            }
        });
        let line = if cfg!(windows) { "echo \"id=$env:JEFECITO_TASK_ID\"" } else { "echo \"id=$JEFECITO_TASK_ID\"" };
        // A busy machine can start the shell slowly, and PowerShell drops keys typed before its
        // prompt is ready: type the line once a prompt shows (or after 2 s), and again every 5 s
        // until the answer appears. Echoing twice is harmless.
        let start = std::time::Instant::now();
        let deadline = start + std::time::Duration::from_secs(40);
        let mut seen = String::new();
        let mut last_sent: Option<std::time::Instant> = None;
        while std::time::Instant::now() < deadline && !seen.contains("id=JEF-PTY") {
            let now = std::time::Instant::now();
            let prompt = seen.contains("PS ") || seen.trim_end().ends_with('>') || seen.trim_end().ends_with('$');
            let due = match last_sent {
                None => prompt || now >= start + std::time::Duration::from_secs(2),
                Some(at) => now >= at + std::time::Duration::from_secs(5),
            };
            if due {
                writer.write_all(line.as_bytes()).unwrap();
                writer.write_all(&[13u8]).unwrap(); // Enter
                writer.flush().unwrap();
                last_sent = Some(now);
            }
            if let Ok(chunk) = rx.recv_timeout(std::time::Duration::from_millis(200)) {
                // ConPTY asks for the cursor position and waits; xterm.js answers it in the app.
                if chunk.contains("[6n") {
                    let mut reply = vec![27u8]; // ESC, sent in one write with the rest
                    reply.extend_from_slice(b"[1;1R");
                    writer.write_all(&reply).unwrap();
                    writer.flush().unwrap();
                }
                seen.push_str(&chunk);
            }
        }
        let _ = child.kill();
        assert!(seen.contains("id=JEF-PTY"), "shell output was: {seen:?}");
    }
}

