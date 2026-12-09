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
    /// When output last arrived; a quiet terminal may be waiting for the user.
    last_output: Option<std::time::Instant>,
}

impl Scrollback {
    /// Appends a chunk and returns the stream offset where it starts.
    pub fn push(&mut self, chunk: &str, limit: usize) -> u64 {
        let offset = self.total;
        self.total += chunk.len() as u64;
        self.last_output = Some(std::time::Instant::now());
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

struct Session {
    generation: u64,
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    scrollback: Arc<Mutex<Scrollback>>,
    cwd: String,
    shell: String,
    /// The shell's process id: harnesses are found among its descendants.
    pid: Option<u32>,
    /// The harness last seen running, to record a new one once.
    seen: Mutex<Option<&'static str>>,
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
    let pid = child.process_id();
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
        Session { generation, master: pair.master, writer, killer, scrollback, cwd: cwd_s.clone(), shell: argv[0].clone(), pid, seen: Mutex::new(None) },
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
const WAITING_HINTS: &[&str] = &[
    "do you want to", "would you like", "(y/n)", "[y/n]", "y/n?", "(yes/no)", "allow ", "approve",
    "permission", "press enter", "proceed?", "continue?", "confirm", "1. yes", "esc to cancel",
    "waiting for your", "select an option", "choose an option",
];

/// Phrases that mean a plan was proposed and awaits approval (lower case).
const PLAN_HINTS: &[&str] = &[
    "plan mode", "ready to code", "here is the plan", "here's the plan", "proposed plan",
    "implementation plan", "## plan", "exit plan",
];

/// What a terminal is doing, from how long it has been quiet and its last lines:
/// `working` (output in the last few seconds), `plan` (a plan awaits approval),
/// `waiting` (a question or confirmation is showing) or `idle`.
pub fn attention(lines: &[String], quiet_secs: u64) -> &'static str {
    if quiet_secs < QUIET_SECS {
        return "working";
    }
    let text = lines.join("\n").to_lowercase();
    let has = |hints: &[&str]| hints.iter().any(|h| text.contains(h));
    if has(PLAN_HINTS) {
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
    ("Aider", &["aider"], &[]),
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
}

/// Preview lines and state of every running terminal, by ticket id.
pub fn tails(n: usize) -> HashMap<String, TerminalTail> {
    let mut newly_seen: Vec<(String, &'static str, String)> = vec![];
    let out = tails_locked(n, &mut newly_seen);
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
        _ => None,
    }
}

fn tails_locked(n: usize, newly_seen: &mut Vec<(String, &'static str, String)>) -> HashMap<String, TerminalTail> {
    let Ok(map) = sessions().lock() else { return HashMap::new() };
    let procs = if map.is_empty() { vec![] } else { process_table() };
    map.iter()
        .filter_map(|(id, s)| {
            let sb = s.scrollback.lock().ok()?;
            let quiet_secs = sb.last_output.map(|t| t.elapsed().as_secs()).unwrap_or(u64::MAX / 2);
            let recent = tail_lines(&sb.data, ATTENTION_LINES.max(n));
            let state = attention(&recent, quiet_secs);
            let skip = recent.len().saturating_sub(n);
            let harness = s.pid.and_then(|pid| detect_harness(&procs, pid));
            if let Ok(mut seen) = s.seen.lock() {
                if *seen != harness {
                    if let Some(key) = harness.and_then(harness_key) {
                        newly_seen.push((id.clone(), key, s.cwd.clone()));
                    }
                    *seen = harness;
                }
            }
            // No harness and quiet: the user is at the shell prompt, not being asked anything.
            let state = if harness.is_none() && state != "working" { "idle" } else { state };
            Some((id.clone(), TerminalTail { lines: recent[skip..].to_vec(), state, quiet_secs, harness }))
        })
        .collect()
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scrollback_counts_every_byte_and_keeps_the_tail() {
        let mut sb = Scrollback::default();
        assert_eq!(sb.push("hello", 8), 0);
        assert_eq!(sb.push(" world", 8), 5);
        assert_eq!(sb.total, 11);
        assert_eq!(sb.data, "lo world");
    }

    #[test]
    fn scrollback_trims_on_a_char_boundary() {
        let mut sb = Scrollback::default();
        sb.push("aé", 2); // 'é' is two bytes: cutting one byte would split it
        assert_eq!(sb.data, "é");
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
        assert_eq!(attention(&[], 60), "idle");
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
        ];
        assert_eq!(detect_harness(&procs, 10), Some("Claude"));
        assert_eq!(detect_harness(&procs, 20), Some("Codex"));
        assert_eq!(detect_harness(&procs, 30), Some("Antigravity"));
        assert_eq!(detect_harness(&procs, 40), None, "plain node is not a harness");
        assert_eq!(detect_harness(&procs, 99), None);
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
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
        let mut seen = String::new();
        let send_at = std::time::Instant::now() + std::time::Duration::from_secs(2);
        let mut sent = false;
        while std::time::Instant::now() < deadline && !seen.contains("id=JEF-PTY") {
            if !sent && std::time::Instant::now() >= send_at {
                writer.write_all(line.as_bytes()).unwrap();
                writer.write_all(&[13u8]).unwrap(); // Enter
                writer.flush().unwrap();
                sent = true;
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

