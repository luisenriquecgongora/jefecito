//! Health at a glance for the office's server room: is the local API answering, is the
//! terminal daemon up, is the database readable, and how much is waiting in the basement
//! (Trash, Underground). Cheap checks only: local TCP connects with a short timeout and a
//! few COUNT queries, so the UI can poll it every few seconds.

use serde::Serialize;
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

#[derive(Debug, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct SystemHealth {
    /// The local HTTP API (agents and the CLI talk to it) accepts connections.
    pub api_ok: bool,
    pub api_port: Option<u16>,
    /// The terminal daemon that keeps ticket shells alive accepts connections.
    pub daemon_ok: bool,
    /// The database answered `PRAGMA quick_check` with "ok".
    pub db_ok: bool,
    /// Database file plus its write-ahead log, in bytes.
    pub db_bytes: u64,
    pub tickets: i64,
    /// Tickets waiting in the Trash.
    pub trash: i64,
    /// Boards in the Underground.
    pub hidden_boards: i64,
    pub checked_at: String,
}

fn answers(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&addr, Duration::from_millis(250)).is_ok()
}

fn api_port() -> Option<u16> {
    let db = crate::db::db_path();
    let path = db.parent().map(|p| p.join("api.json"))?;
    let text = std::fs::read_to_string(path).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    v.get("port").and_then(|p| p.as_u64()).and_then(|p| u16::try_from(p).ok())
}

fn file_len(p: &std::path::Path) -> u64 {
    std::fs::metadata(p).map(|m| m.len()).unwrap_or(0)
}

pub fn check() -> SystemHealth {
    let mut h = SystemHealth { checked_at: crate::db::now(), ..Default::default() };
    h.api_port = api_port();
    h.api_ok = h.api_port.map(answers).unwrap_or(false);
    h.daemon_ok = crate::ptyd::read_info().map(|i| answers(i.port)).unwrap_or(false);
    let db = crate::db::db_path();
    h.db_bytes = file_len(&db) + file_len(&db.with_extension("db-wal"));
    if let Ok(conn) = crate::db::open() {
        h.db_ok = conn.query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0)).map(|s| s == "ok").unwrap_or(false);
        let count = |sql: &str| conn.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap_or(0);
        h.tickets = count("SELECT COUNT(*) FROM tasks");
        h.trash = count("SELECT COUNT(*) FROM task_trash");
        h.hidden_boards = count("SELECT COUNT(*) FROM projects WHERE hidden=1");
    }
    h
}
