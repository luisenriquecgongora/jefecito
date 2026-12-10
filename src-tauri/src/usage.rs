//! How much context and usage limit each ticket's coding agent has used, for the AI usage
//! panel (Advanced mode). Read-only and local: it reads the end of the same conversation files
//! Resume and hand-off use (see `sessions.rs`, `transcripts.rs`) and sends nothing anywhere.
//!
//! - Claude Code: the last assistant message's `usage` (input + cache + output tokens). The
//!   window size and the 5-hour / weekly limits are not on disk, so they stay unknown.
//! - Codex: the last `token_count` event: tokens, `model_context_window` and `rate_limits`.
//! - Antigravity: nothing on disk; the panel uses the terminal state only.
//!
//! Unknown numbers are `None`, never guessed.

use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

use crate::sessions::{self, Stores};
use crate::transcripts;

/// How much of the end of a conversation file is read: the latest usage is always near the end.
const TAIL_BYTES: u64 = 512 * 1024;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UsageLimit {
    pub used_percent: f64,
    pub window_minutes: Option<i64>,
    /// Unix seconds.
    pub resets_at: Option<i64>,
}

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub model: Option<String>,
    pub context_tokens: Option<u64>,
    pub context_window: Option<u64>,
    pub limits: Vec<UsageLimit>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionUsage {
    pub task_id: String,
    pub harness: String,
    pub session_id: String,
    /// RFC 3339 time the conversation file last changed; empty when unknown.
    pub updated_at: String,
    #[serde(flatten)]
    pub usage: Usage,
}

fn num(v: &Value, key: &str) -> u64 {
    v.get(key).and_then(Value::as_u64).unwrap_or(0)
}

/// Claude Code: usage of the newest assistant message in the lines.
pub fn claude_usage<I: IntoIterator<Item = String>>(lines: I) -> Usage {
    let mut out = Usage::default();
    for line in lines {
        let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
        if v.get("type").and_then(Value::as_str) != Some("assistant") {
            continue;
        }
        let Some(msg) = v.get("message") else { continue };
        let Some(u) = msg.get("usage") else { continue };
        let total = num(u, "input_tokens") + num(u, "cache_creation_input_tokens") + num(u, "cache_read_input_tokens") + num(u, "output_tokens");
        if total == 0 {
            continue;
        }
        out.context_tokens = Some(total);
        out.model = msg.get("model").and_then(Value::as_str).map(str::to_string);
    }
    out
}

fn codex_limit(v: &Value) -> Option<UsageLimit> {
    Some(UsageLimit {
        used_percent: v.get("used_percent")?.as_f64()?,
        window_minutes: v.get("window_minutes").and_then(Value::as_i64),
        resets_at: v.get("resets_at").and_then(Value::as_i64),
    })
}

/// Codex: the newest `token_count` event with token info, and the newest reported limits.
pub fn codex_usage<I: IntoIterator<Item = String>>(lines: I) -> Usage {
    let mut out = Usage::default();
    for line in lines {
        let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
        let Some(p) = v.get("payload") else { continue };
        if p.get("type").and_then(Value::as_str) == Some("turn_context") {
            if let Some(m) = p.get("model").and_then(Value::as_str) {
                out.model = Some(m.to_string());
            }
        }
        if p.get("type").and_then(Value::as_str) != Some("token_count") {
            continue;
        }
        if let Some(info) = p.get("info").filter(|i| !i.is_null()) {
            if let Some(last) = info.get("last_token_usage") {
                let total = num(last, "total_tokens");
                let total = if total > 0 { total } else { num(last, "input_tokens") + num(last, "output_tokens") };
                if total > 0 {
                    out.context_tokens = Some(total);
                }
            }
            if let Some(w) = info.get("model_context_window").and_then(Value::as_u64) {
                out.context_window = Some(w);
            }
        }
        if let Some(r) = p.get("rate_limits") {
            let limits: Vec<UsageLimit> = ["primary", "secondary"].iter().filter_map(|k| r.get(*k).and_then(codex_limit)).collect();
            if !limits.is_empty() {
                out.limits = limits;
            }
        }
    }
    out
}

/// The whole lines in the last `max` bytes of a file (the first, partial line is dropped).
pub fn tail_lines(path: &Path, max: u64) -> Vec<String> {
    let Ok(mut f) = std::fs::File::open(path) else { return vec![] };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    // Start one byte early: if that byte is a newline, the first line read is whole.
    let start = len.saturating_sub(max).saturating_sub(1);
    if f.seek(SeekFrom::Start(start)).is_err() {
        return vec![];
    }
    let mut buf = Vec::new();
    if f.read_to_end(&mut buf).is_err() {
        return vec![];
    }
    let body = if start > 0 {
        match buf.iter().position(|b| *b == b'\n') {
            Some(i) => &buf[i + 1..],
            None => &[][..],
        }
    } else {
        &buf[..]
    };
    String::from_utf8_lossy(body).lines().map(str::to_string).collect()
}

fn modified_rfc3339(p: &Path) -> String {
    p.metadata()
        .and_then(|m| m.modified())
        .map(|t| chrono::DateTime::<chrono::Utc>::from(t).to_rfc3339())
        .unwrap_or_default()
}

fn session_file(stores: &Stores, harness: &str, session_id: &str, cwd: &str) -> Option<PathBuf> {
    match harness {
        "claude" => {
            let p = stores.claude_projects.join(sessions::claude_dir_name(cwd)).join(format!("{session_id}.jsonl"));
            if p.is_file() { Some(p) } else { transcripts::find_claude(&stores.claude_projects, session_id) }
        }
        "codex" => transcripts::codex_file(&stores.codex_sessions, session_id),
        _ => None,
    }
}

/// Usage of the latest conversation of each ticket started in the last `hours`.
pub fn recent_usage(hours: i64) -> Result<Vec<SessionUsage>, String> {
    let stores = Stores::from_home().ok_or("no home folder")?;
    let mut out = Vec::new();
    for s in sessions::recent(hours)? {
        let file = session_file(&stores, &s.harness, &s.session_id, &s.cwd);
        let (usage, updated_at) = match &file {
            Some(p) => {
                let lines = tail_lines(p, TAIL_BYTES);
                let u = if s.harness == "codex" { codex_usage(lines) } else { claude_usage(lines) };
                (u, modified_rfc3339(p))
            }
            None => (Usage::default(), String::new()),
        };
        out.push(SessionUsage { task_id: s.task_id, harness: s.harness, session_id: s.session_id, updated_at, usage });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn l(s: &str) -> String {
        s.to_string()
    }

    #[test]
    fn claude_takes_the_newest_assistant_usage() {
        let u = claude_usage(vec![
            l(r#"{"type":"assistant","message":{"model":"m1","usage":{"input_tokens":5,"cache_read_input_tokens":100,"output_tokens":1}}}"#),
            l(r#"{"type":"user","message":{"content":"hi"}}"#),
            l(r#"{"type":"assistant","message":{"model":"m2","usage":{"input_tokens":2,"cache_creation_input_tokens":10,"cache_read_input_tokens":200,"output_tokens":8}}}"#),
            l("not json"),
        ]);
        assert_eq!(u.context_tokens, Some(220));
        assert_eq!(u.model.as_deref(), Some("m2"));
        assert_eq!(u.context_window, None);
        assert!(u.limits.is_empty());
    }

    #[test]
    fn codex_reads_tokens_window_and_limits() {
        let u = codex_usage(vec![
            l(r#"{"type":"turn_context","payload":{"type":"turn_context","model":"gpt-x"}}"#),
            l(r#"{"type":"event_msg","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":100,"output_tokens":5,"total_tokens":105},"model_context_window":258400},"rate_limits":{"primary":{"used_percent":26.0,"window_minutes":300,"resets_at":1796831664},"secondary":null}}}"#),
            l(r#"{"type":"event_msg","payload":{"type":"token_count","info":null,"rate_limits":{"primary":null,"secondary":null}}}"#),
        ]);
        assert_eq!(u.context_tokens, Some(105));
        assert_eq!(u.context_window, Some(258400));
        assert_eq!(u.model.as_deref(), Some("gpt-x"));
        assert_eq!(u.limits, vec![UsageLimit { used_percent: 26.0, window_minutes: Some(300), resets_at: Some(1796831664) }]);
    }

    #[test]
    fn tail_drops_the_partial_first_line() {
        let dir = std::env::temp_dir().join(format!("jef-usage-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("t.jsonl");
        std::fs::write(&p, "aaaaaaaaaa\nbbb\nccc\n").unwrap();
        assert_eq!(tail_lines(&p, 8), vec!["bbb", "ccc"]); // cut exactly at a line start
        assert_eq!(tail_lines(&p, 6), vec!["ccc"]); // cut inside "bbb"
        assert_eq!(tail_lines(&p, 1000), vec!["aaaaaaaaaa", "bbb", "ccc"]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
