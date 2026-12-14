//! Terminal daemon: keeps ticket shells running while Jefecito restarts or updates.
//!
//! Jefecito starts a copy of its own exe with `--pty-daemon` (a copy, so a new
//! release can replace the original file while shells run). The daemon owns every
//! pseudo-terminal and listens on 127.0.0.1 with a random port and token, written
//! to `ptyd-v<PROTO>.json` beside the database. It speaks one JSON object per line.
//! A client first sends `{"op":"auth","token":...}`. Then either:
//! - requests (`open`, `write`, `resize`, `close`, `list`), one reply each, or
//! - `subscribe`: the connection then receives `sync` (every session with its recent
//!   output), followed by `started`, `output`, `exit` and periodic `ping` events.
//!
//! The daemon exits on its own once it has no shells and no clients for a minute.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::logger;
use crate::terminal::{Scrollback, Utf8Carry};

/// Wire protocol version; a client only talks to a daemon with the same one.
pub const PROTO: u32 = 1;
/// Command-line flag that makes the exe run as the daemon.
pub const FLAG: &str = "--pty-daemon";
/// How much recent output each shell keeps for redrawing, in bytes.
pub const SCROLLBACK_LIMIT: usize = 512 * 1024;
const IDLE_EXIT: Duration = Duration::from_secs(60);
const PING_EVERY: Duration = Duration::from_secs(5);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
/// A subscriber hears a ping every 5 s, so 20 s of silence means the daemon is gone.
const EVENT_TIMEOUT: Duration = Duration::from_secs(20);

/// Where the running daemon can be reached.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Info {
    pub port: u16,
    pub token: String,
    pub pid: u32,
    pub proto: u32,
}

fn base_dir() -> PathBuf {
    let db = crate::db::db_path();
    db.parent().map(Path::to_path_buf).unwrap_or_else(|| PathBuf::from("."))
}

pub fn info_path() -> PathBuf {
    base_dir().join(format!("ptyd-v{PROTO}.json"))
}

pub fn read_info() -> Option<Info> {
    let text = std::fs::read_to_string(info_path()).ok()?;
    serde_json::from_str::<Info>(&text).ok().filter(|i| i.proto == PROTO)
}

pub(crate) fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { rows: rows.max(2), cols: cols.max(10), pixel_width: 0, pixel_height: 0 }
}

// ---------------------------------------------------------------- server

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenReq {
    task_id: String,
    cwd: String,
    argv: Vec<String>,
    #[serde(default)]
    env: Vec<(String, String)>,
    cols: u16,
    rows: u16,
}

struct DSession {
    generation: u64,
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    scrollback: Arc<Mutex<Scrollback>>,
    cwd: String,
    shell: String,
    pid: Option<u32>,
}

impl DSession {
    /// The session as the wire sends it; `data` only for a `sync`.
    fn describe(&self, task_id: &str, with_data: bool) -> Value {
        let sb = self.scrollback.lock().unwrap_or_else(|e| e.into_inner());
        let quiet_ms = sb.last_output.map(|t| t.elapsed().as_millis() as u64);
        let mut v = json!({"taskId": task_id, "cwd": self.cwd, "shell": self.shell, "pid": self.pid, "end": sb.total, "quietMs": quiet_ms});
        if with_data {
            v["data"] = Value::String(sb.data.clone());
        }
        v
    }
}

/// Lock order: `sessions`, then `subs`, then a scrollback. Reader threads take a
/// scrollback alone and then `subs` alone, never both at once.
pub struct Daemon {
    token: String,
    sessions: Mutex<HashMap<String, DSession>>,
    subs: Mutex<Vec<Sender<String>>>,
    clients: AtomicUsize,
    generation: AtomicU64,
    last_active: Mutex<Instant>,
}

struct ClientGuard(Arc<Daemon>);
impl Drop for ClientGuard {
    fn drop(&mut self) {
        self.0.clients.fetch_sub(1, Ordering::SeqCst);
        self.0.touch();
    }
}

fn send_line(out: &mut TcpStream, v: &Value) -> std::io::Result<()> {
    let mut s = v.to_string();
    s.push('\n');
    out.write_all(s.as_bytes())?;
    out.flush()
}

impl Daemon {
    pub fn new(token: String) -> Arc<Self> {
        Arc::new(Daemon {
            token,
            sessions: Mutex::new(HashMap::new()),
            subs: Mutex::new(Vec::new()),
            clients: AtomicUsize::new(0),
            generation: AtomicU64::new(1),
            last_active: Mutex::new(Instant::now()),
        })
    }

    fn touch(&self) {
        if let Ok(mut t) = self.last_active.lock() {
            *t = Instant::now();
        }
    }

    /// True once there has been nothing to keep alive for `IDLE_EXIT`.
    fn idle(&self) -> bool {
        let no_shells = self.sessions.lock().map(|m| m.is_empty()).unwrap_or(false);
        let quiet = self.last_active.lock().map(|t| t.elapsed() >= IDLE_EXIT).unwrap_or(false);
        no_shells && self.clients.load(Ordering::SeqCst) == 0 && quiet
    }

    fn broadcast(&self, v: Value) {
        let s = v.to_string();
        if let Ok(mut subs) = self.subs.lock() {
            subs.retain(|tx| tx.send(s.clone()).is_ok());
        }
    }

    /// Accepts clients until the process ends.
    pub fn serve(self: Arc<Self>, listener: TcpListener) {
        for stream in listener.incoming().flatten() {
            let d = self.clone();
            std::thread::spawn(move || d.handle(stream));
        }
    }

    fn handle(self: Arc<Self>, stream: TcpStream) {
        self.clients.fetch_add(1, Ordering::SeqCst);
        let _guard = ClientGuard(self.clone());
        let _ = stream.set_nodelay(true);
        let Ok(read_half) = stream.try_clone() else { return };
        let mut lines = BufReader::new(read_half);
        let mut out = stream;
        let mut authed = false;
        let mut line = String::new();
        loop {
            line.clear();
            match lines.read_line(&mut line) {
                Ok(0) | Err(_) => return,
                Ok(_) => {}
            }
            let req: Value = match serde_json::from_str(line.trim()) {
                Ok(v) => v,
                Err(e) => {
                    let _ = send_line(&mut out, &json!({"ok": false, "error": format!("bad request: {e}")}));
                    continue;
                }
            };
            let op = req["op"].as_str().unwrap_or("").to_string();
            if !authed {
                if op == "auth" && req["token"].as_str() == Some(self.token.as_str()) {
                    authed = true;
                    if send_line(&mut out, &json!({"ok": true, "proto": PROTO, "pid": std::process::id()})).is_err() {
                        return;
                    }
                    continue;
                }
                let _ = send_line(&mut out, &json!({"ok": false, "error": "unauthorized"}));
                return;
            }
            if op == "subscribe" {
                self.stream_events(out);
                return;
            }
            let reply = match self.request(&op, req) {
                Ok(mut v) => {
                    v["ok"] = Value::Bool(true);
                    v
                }
                Err(e) => json!({"ok": false, "error": e}),
            };
            if send_line(&mut out, &reply).is_err() {
                return;
            }
        }
    }

    fn stream_events(&self, mut out: TcpStream) {
        let (tx, rx) = channel::<String>();
        {
            let Ok(sessions) = self.sessions.lock() else { return };
            let Ok(mut subs) = self.subs.lock() else { return };
            let list: Vec<Value> = sessions.iter().map(|(id, s)| s.describe(id, true)).collect();
            let _ = tx.send(json!({"ev": "sync", "sessions": list}).to_string());
            subs.push(tx);
        }
        loop {
            let msg = match rx.recv_timeout(PING_EVERY) {
                Ok(m) => m,
                // The ping also finds out when the client has gone.
                Err(RecvTimeoutError::Timeout) => json!({"ev": "ping"}).to_string(),
                Err(RecvTimeoutError::Disconnected) => return,
            };
            if out.write_all(msg.as_bytes()).and_then(|_| out.write_all(b"\n")).and_then(|_| out.flush()).is_err() {
                return;
            }
        }
    }

    fn request(self: &Arc<Self>, op: &str, req: Value) -> Result<Value, String> {
        let id = req["taskId"].as_str().unwrap_or("").to_string();
        match op {
            "open" => {
                let r: OpenReq = serde_json::from_value(req).map_err(|e| format!("bad open: {e}"))?;
                self.open(r)
            }
            "write" => {
                let data = req["data"].as_str().unwrap_or("");
                let mut map = self.sessions.lock().map_err(|e| e.to_string())?;
                let s = map.get_mut(&id).ok_or("terminal is not running")?;
                s.writer.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
                s.writer.flush().map_err(|e| e.to_string())?;
                Ok(json!({}))
            }
            "resize" => {
                let cols = req["cols"].as_u64().unwrap_or(80) as u16;
                let rows = req["rows"].as_u64().unwrap_or(24) as u16;
                let map = self.sessions.lock().map_err(|e| e.to_string())?;
                if let Some(s) = map.get(&id) {
                    s.master.resize(size(cols, rows)).map_err(|e| e.to_string())?;
                }
                Ok(json!({}))
            }
            "close" => {
                let mut map = self.sessions.lock().map_err(|e| e.to_string())?;
                let closed = match map.get_mut(&id) {
                    Some(s) => {
                        let _ = s.killer.kill();
                        true
                    }
                    None => false,
                };
                Ok(json!({"closed": closed}))
            }
            "list" => {
                let map = self.sessions.lock().map_err(|e| e.to_string())?;
                Ok(json!({"sessions": map.iter().map(|(id, s)| s.describe(id, false)).collect::<Vec<_>>()}))
            }
            other => Err(format!("unknown op '{other}'")),
        }
    }

    fn open(self: &Arc<Self>, r: OpenReq) -> Result<Value, String> {
        let mut map = self.sessions.lock().map_err(|e| e.to_string())?;
        if let Some(s) = map.get(&r.task_id) {
            let _ = s.master.resize(size(r.cols, r.rows));
            let sb = s.scrollback.lock().map_err(|e| e.to_string())?;
            return Ok(json!({"taskId": r.task_id, "cwd": s.cwd, "shell": s.shell, "data": sb.snapshot_data(), "end": sb.total, "started": false}));
        }
        let argv = r.argv.clone();
        if argv.is_empty() {
            return Err("no shell to start".into());
        }
        let pair = native_pty_system().openpty(size(r.cols, r.rows)).map_err(|e| e.to_string())?;
        let mut cmd = CommandBuilder::new(&argv[0]);
        cmd.args(&argv[1..]);
        cmd.cwd(&r.cwd);
        for (k, v) in &r.env {
            cmd.env(k, v);
        }
        let mut child = pair.slave.spawn_command(cmd).map_err(|e| format!("could not start {}: {e}", argv[0]))?;
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
        let killer = child.clone_killer();
        let pid = child.process_id();
        let generation = self.generation.fetch_add(1, Ordering::SeqCst);
        let scrollback = Arc::new(Mutex::new(Scrollback::default()));
        let task_id = r.task_id.clone();
        logger::info("ptyd", &format!("started {} for {task_id} in {}", argv[0], r.cwd));

        // Announced before any output, so clients know the shell first.
        self.broadcast(json!({"ev": "started", "taskId": task_id, "cwd": r.cwd, "shell": argv[0], "pid": pid}));
        {
            let d = self.clone();
            let id = task_id.clone();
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
                            d.broadcast(json!({"ev": "output", "taskId": id, "offset": offset, "data": text}));
                        }
                    }
                }
            });
        }
        {
            let d = self.clone();
            let id = task_id.clone();
            std::thread::spawn(move || {
                let code = child.wait().ok().map(|s| s.exit_code());
                logger::info("ptyd", &format!("shell for {id} exited ({code:?})"));
                if let Ok(mut map) = d.sessions.lock() {
                    if map.get(&id).map(|s| s.generation) == Some(generation) {
                        map.remove(&id);
                    }
                }
                d.touch();
                d.broadcast(json!({"ev": "exit", "taskId": id, "code": code}));
            });
        }
        map.insert(task_id.clone(), DSession { generation, master: pair.master, writer, killer, scrollback, cwd: r.cwd.clone(), shell: argv[0].clone(), pid });
        Ok(json!({"taskId": task_id, "cwd": r.cwd, "shell": argv[0], "data": "", "end": 0, "started": true}))
    }
}

/// Runs the daemon in this process; never returns.
pub fn run() -> ! {
    logger::info("ptyd", &format!("terminal daemon starting (pid {})", std::process::id()));
    if let Some(info) = read_info() {
        if Conn::connect(&info).is_ok() {
            logger::info("ptyd", "another terminal daemon is already running; exiting");
            std::process::exit(0);
        }
    }
    let listener = match TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, 0))) {
        Ok(l) => l,
        Err(e) => {
            logger::error("ptyd", &format!("could not listen: {e}"));
            std::process::exit(1);
        }
    };
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
    let token = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
    let info = Info { port, token: token.clone(), pid: std::process::id(), proto: PROTO };
    let path = info_path();
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Err(e) = std::fs::write(&path, serde_json::to_string(&info).unwrap_or_default()) {
        logger::error("ptyd", &format!("could not write {}: {e}", path.display()));
        std::process::exit(1);
    }
    let daemon = Daemon::new(token);
    {
        let d = daemon.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_secs(5));
            if d.idle() {
                // Only remove the file if a newer daemon has not replaced it.
                if read_info().map(|i| i.pid) == Some(std::process::id()) {
                    let _ = std::fs::remove_file(info_path());
                }
                logger::info("ptyd", "no shells and no clients for a minute; exiting");
                std::process::exit(0);
            }
        });
    }
    daemon.serve(listener);
    std::process::exit(0)
}

// ---------------------------------------------------------------- client

/// Why a call failed: the daemon answered with an error, or the connection broke.
#[derive(Debug)]
pub enum CallError {
    Remote(String),
    Io(String),
}

impl CallError {
    pub fn message(self) -> String {
        match self {
            CallError::Remote(m) | CallError::Io(m) => m,
        }
    }
}

pub struct Conn {
    reader: BufReader<TcpStream>,
    writer: TcpStream,
}

impl Conn {
    pub fn connect(info: &Info) -> Result<Conn, String> {
        let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, info.port));
        let stream = TcpStream::connect_timeout(&addr, Duration::from_secs(2)).map_err(|e| e.to_string())?;
        let _ = stream.set_nodelay(true);
        stream.set_read_timeout(Some(REQUEST_TIMEOUT)).map_err(|e| e.to_string())?;
        let reader = BufReader::new(stream.try_clone().map_err(|e| e.to_string())?);
        let mut conn = Conn { reader, writer: stream };
        conn.call(json!({"op": "auth", "token": info.token})).map_err(CallError::message)?;
        Ok(conn)
    }

    fn read_value(&mut self) -> Result<Value, CallError> {
        let mut line = String::new();
        match self.reader.read_line(&mut line) {
            Ok(0) => Err(CallError::Io("terminal daemon closed the connection".into())),
            Ok(_) => serde_json::from_str(line.trim()).map_err(|e| CallError::Io(format!("bad reply: {e}"))),
            Err(e) => Err(CallError::Io(e.to_string())),
        }
    }

    pub fn call(&mut self, req: Value) -> Result<Value, CallError> {
        send_line(&mut self.writer, &req).map_err(|e| CallError::Io(e.to_string()))?;
        let v = self.read_value()?;
        if v["ok"].as_bool() == Some(true) {
            Ok(v)
        } else {
            Err(CallError::Remote(v["error"].as_str().unwrap_or("terminal daemon error").to_string()))
        }
    }

    /// Turns this connection into an event stream; the first event is `sync`.
    pub fn subscribe(mut self) -> Result<Events, String> {
        self.writer.set_read_timeout(Some(EVENT_TIMEOUT)).map_err(|e| e.to_string())?;
        send_line(&mut self.writer, &json!({"op": "subscribe"})).map_err(|e| e.to_string())?;
        Ok(Events(self))
    }
}

pub struct Events(Conn);

impl Events {
    pub fn next(&mut self) -> Result<Value, String> {
        self.0.read_value().map_err(CallError::message)
    }
}

/// The exe the daemon runs from: a copy of this one, named after its size and date,
/// so replacing Jefecito's own exe never meets a file locked by a running daemon.
fn daemon_exe() -> Result<PathBuf, String> {
    let me = std::env::current_exe().map_err(|e| e.to_string())?;
    let meta = std::fs::metadata(&me).map_err(|e| e.to_string())?;
    let stamp = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
    let dir = base_dir().join("bin");
    std::fs::create_dir_all(&dir).map_err(|e| format!("could not create {}: {e}", dir.display()))?;
    let name = daemon_file_name(PROTO, meta.len(), stamp, cfg!(windows));
    let target = dir.join(&name);
    if !target.is_file() {
        std::fs::copy(&me, &target).map_err(|e| format!("could not copy the daemon to {}: {e}", target.display()))?;
        // Older copies go once nothing runs them; a running one refuses to be removed on Windows.
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for e in entries.flatten() {
                let n = e.file_name().to_string_lossy().to_string();
                if n.starts_with("jefecito-ptyd-") && n != name {
                    let _ = std::fs::remove_file(e.path());
                }
            }
        }
    }
    Ok(target)
}

pub fn daemon_file_name(proto: u32, len: u64, stamp: u64, windows: bool) -> String {
    format!("jefecito-ptyd-v{proto}-{len:x}-{stamp:x}{}", if windows { ".exe" } else { "" })
}

fn spawn_daemon() -> Result<(), String> {
    let exe = daemon_exe()?;
    let mut cmd = std::process::Command::new(&exe);
    cmd.arg(FLAG).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
        cmd.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_BREAKAWAY_FROM_JOB);
        if cmd.spawn().is_ok() {
            return Ok(());
        }
        // Some job objects forbid breaking away; a detached process still outlives Jefecito.
        cmd.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
    }
    cmd.spawn().map(|_| ()).map_err(|e| format!("could not start the terminal daemon: {e}"))
}

/// Connects to the running daemon, if there is one.
pub fn connect_existing() -> Option<Conn> {
    read_info().and_then(|i| Conn::connect(&i).ok())
}

/// Connects to the daemon, starting it first when none answers.
pub fn connect_or_spawn() -> Result<Conn, String> {
    if let Some(c) = connect_existing() {
        return Ok(c);
    }
    spawn_daemon()?;
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(8) {
        std::thread::sleep(Duration::from_millis(100));
        if let Some(c) = connect_existing() {
            logger::info("terminal", "terminal daemon started");
            return Ok(c);
        }
    }
    Err("the terminal daemon did not start within 8 seconds".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn start_test_daemon() -> (Info, Arc<Daemon>) {
        let listener = TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, 0))).unwrap();
        let info = Info { port: listener.local_addr().unwrap().port(), token: "t0ken".into(), pid: 0, proto: PROTO };
        let d = Daemon::new(info.token.clone());
        let server = d.clone();
        std::thread::spawn(move || server.serve(listener));
        (info, d)
    }

    fn echo_argv() -> Vec<String> {
        if cfg!(windows) {
            vec!["cmd.exe".into(), "/c".into(), "echo jefecito-ptyd-ok".into()]
        } else {
            vec!["/bin/sh".into(), "-c".into(), "echo jefecito-ptyd-ok".into()]
        }
    }

    #[test]
    fn rejects_a_wrong_token() {
        let (mut info, _d) = start_test_daemon();
        info.token = "nope".into();
        assert!(Conn::connect(&info).is_err());
    }

    #[test]
    fn daemon_copies_are_named_per_build() {
        assert_eq!(daemon_file_name(1, 255, 16, true), "jefecito-ptyd-v1-ff-10.exe");
        assert_eq!(daemon_file_name(2, 1, 1, false), "jefecito-ptyd-v2-1-1");
    }

    #[test]
    fn shells_stream_to_subscribers_and_report_exit() {
        let (info, _d) = start_test_daemon();
        let mut events = Conn::connect(&info).unwrap().subscribe().unwrap();
        assert_eq!(events.next().unwrap()["ev"], "sync");

        let mut req = Conn::connect(&info).unwrap();
        let mut answered = false;
        let dir = std::env::temp_dir().to_string_lossy().to_string();
        let snap = req
            .call(json!({"op": "open", "taskId": "T-1", "cwd": dir, "argv": echo_argv(), "env": [], "cols": 80, "rows": 24}))
            .unwrap();
        assert_eq!(snap["started"], true);
        assert!(matches!(req.call(json!({"op": "nope"})), Err(CallError::Remote(_))));

        let (mut seen_started, mut text, mut exited) = (false, String::new(), false);
        // Output can trail the exit event, so wait for both.
        let deadline = Instant::now() + Duration::from_secs(30);
        while !(exited && text.contains("jefecito-ptyd-ok")) && Instant::now() < deadline {
            let ev = events.next().expect("event before timeout");
            match ev["ev"].as_str().unwrap_or("") {
                "started" => seen_started = ev["taskId"] == "T-1",
                "output" => {
                    let chunk = ev["data"].as_str().unwrap_or("");
                    // ConPTY asks for the cursor position and waits; xterm.js answers it in the app.
                    if chunk.contains("[6n") && !answered {
                        answered = true;
                        req.call(json!({"op": "write", "taskId": "T-1", "data": "\u{1b}[1;1R"})).ok();
                    }
                    text.push_str(chunk);
                }
                "exit" => exited = ev["taskId"] == "T-1",
                _ => {}
            }
        }
        assert!(seen_started, "started comes before output");
        assert!(text.contains("jefecito-ptyd-ok"), "output was {text:?}");
        let list = req.call(json!({"op": "list"})).unwrap();
        assert_eq!(list["sessions"].as_array().map(Vec::len), Some(0), "exited shells leave the list");
    }
}
