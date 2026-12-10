//! Harness conversations as plain transcripts, for handing a ticket from one coding agent
//! to another (for example when one reaches its usage limit).
//!
//! Each harness keeps its own history on disk; this reads only the readable messages:
//! - Claude Code: `~/.claude/projects/<folder>/<session>.jsonl` (user text, assistant text).
//! - Codex: `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` (`response_item` messages).
//! - Antigravity: the search index in `~/.gemini/antigravity-cli/conversation_summaries.db`
//!   (user and agent bodies with per-step byte offsets) plus the plans it wrote in
//!   `brain/<conversation>/*.md`. Credential files are never read.
//!
//! Tool calls and their output are left out: the next agent re-reads the repo instead.

use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, OpenFlags};
use serde::Serialize;
use serde_json::Value;

use crate::sessions::{self, Stores};

/// How much transcript text a hand-off keeps (the first request plus the latest turns).
const HANDOFF_CHARS: usize = 60_000;

#[derive(Debug, Clone, PartialEq)]
pub struct Turn {
    pub role: &'static str,
    pub text: String,
}

fn push(turns: &mut Vec<Turn>, role: &'static str, text: &str) {
    let text = text.trim();
    if !text.is_empty() {
        turns.push(Turn { role, text: text.to_string() });
    }
}

fn text_blocks(content: &Value, kinds: &[&str]) -> String {
    match content {
        Value::String(s) => s.clone(),
        Value::Array(items) => items
            .iter()
            .filter(|b| kinds.contains(&b["type"].as_str().unwrap_or("")))
            .filter_map(|b| b["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

/// Claude Code session log: user prompts and assistant text, in order.
pub fn claude_turns(lines: impl Iterator<Item = String>) -> Vec<Turn> {
    let mut turns = vec![];
    for line in lines {
        let Ok(o) = serde_json::from_str::<Value>(&line) else { continue };
        if o["isMeta"].as_bool() == Some(true) {
            continue;
        }
        match o["type"].as_str() {
            Some("user") => {
                let text = text_blocks(&o["message"]["content"], &["text"]);
                // Command echoes and hook output are wrapped in tags; they are not the user's words.
                if !text.trim_start().starts_with('<') {
                    push(&mut turns, "user", &text);
                }
            }
            Some("assistant") => push(&mut turns, "agent", &text_blocks(&o["message"]["content"], &["text"])),
            _ => {}
        }
    }
    turns
}

/// Codex rollout: user and assistant messages, without the setup it injects.
pub fn codex_turns(lines: impl Iterator<Item = String>) -> Vec<Turn> {
    let mut turns = vec![];
    for line in lines {
        let Ok(o) = serde_json::from_str::<Value>(&line) else { continue };
        let p = &o["payload"];
        if o["type"].as_str() != Some("response_item") || p["type"].as_str() != Some("message") {
            continue;
        }
        let text = text_blocks(&p["content"], &["input_text", "output_text"]);
        match p["role"].as_str() {
            Some("user") if !text.trim_start().starts_with('<') && !text.trim_start().starts_with("# AGENTS.md") => push(&mut turns, "user", &text),
            Some("assistant") => push(&mut turns, "agent", &text),
            _ => {}
        }
    }
    turns
}

/// Splits a body at `[[step, byte offset], ...]` into (step, text) pieces.
pub fn split_by_offsets(body: &str, offsets: &str) -> Vec<(i64, String)> {
    let Ok(pairs) = serde_json::from_str::<Vec<(i64, usize)>>(offsets) else { return vec![] };
    let bytes = body.as_bytes();
    pairs
        .iter()
        .enumerate()
        .filter_map(|(i, &(step, start))| {
            let end = pairs.get(i + 1).map(|p| p.1).unwrap_or(bytes.len()).min(bytes.len());
            (start < end).then(|| (step, String::from_utf8_lossy(&bytes[start..end]).to_string()))
        })
        .collect()
}

/// Antigravity conversation from its search index: user and agent text merged by step.
pub fn agy_turns(conn: &Connection, conversation_id: &str) -> rusqlite::Result<Vec<Turn>> {
    let mut stmt = conn.prepare(
        "SELECT user_body, agent_body, CAST(user_step_byte_offsets AS TEXT), CAST(agent_step_byte_offsets AS TEXT)
         FROM conversations_fts WHERE conversation_id=?1 AND chunk_index >= 0 ORDER BY chunk_index",
    )?;
    let rows = stmt.query_map(params![conversation_id], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?, r.get::<_, Option<String>>(3)?))
    })?;
    let mut steps: Vec<(i64, &'static str, String)> = vec![];
    for row in rows.flatten() {
        let (user, agent, uo, ao) = row;
        steps.extend(split_by_offsets(&user, &uo.unwrap_or_default()).into_iter().map(|(s, t)| (s, "user", t)));
        steps.extend(split_by_offsets(&agent, &ao.unwrap_or_default()).into_iter().map(|(s, t)| (s, "agent", t)));
    }
    steps.sort_by_key(|(s, role, _)| (*s, *role == "agent"));
    let mut turns = vec![];
    for (_, role, text) in steps {
        push(&mut turns, role, &text);
    }
    Ok(turns)
}

/// Plans and notes Antigravity wrote for a conversation (`brain/<id>/*.md`).
pub fn agy_notes(brain: &Path, conversation_id: &str) -> Vec<(String, String)> {
    let dir = brain.join(conversation_id);
    let Ok(entries) = std::fs::read_dir(&dir) else { return vec![] };
    let mut notes: Vec<(String, String)> = entries
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            (name.ends_with(".md") && !name.starts_with('.')).then_some(name)
        })
        .filter_map(|name| std::fs::read_to_string(dir.join(&name)).ok().map(|t| (name, t)))
        .collect();
    notes.sort();
    notes
}

fn read_lines(path: &Path) -> Vec<String> {
    std::fs::File::open(path).map(|f| BufReader::new(f).lines().map_while(Result::ok).collect()).unwrap_or_default()
}

pub(crate) fn codex_file(root: &Path, session_id: &str) -> Option<PathBuf> {
    // rollout-<date>-<id>.jsonl under YYYY/MM/DD, newest first.
    let mut found = None;
    for y in std::fs::read_dir(root).ok()?.flatten() {
        for m in std::fs::read_dir(y.path()).into_iter().flatten().flatten() {
            for d in std::fs::read_dir(m.path()).into_iter().flatten().flatten() {
                for f in std::fs::read_dir(d.path()).into_iter().flatten().flatten() {
                    let n = f.file_name().to_string_lossy().to_string();
                    if n.starts_with("rollout-") && n.ends_with(&format!("{session_id}.jsonl")) {
                        found = Some(f.path());
                    }
                }
            }
        }
    }
    found
}

/// A conversation's turns and any notes, by harness key and session id.
/// A saved note: file name and text.
pub type Note = (String, String);

pub fn load(stores: &Stores, harness: &str, session_id: &str, cwd: &str) -> Result<(Vec<Turn>, Vec<Note>), String> {
    match harness {
        "claude" => {
            let path = stores.claude_projects.join(sessions::claude_dir_name(cwd)).join(format!("{session_id}.jsonl"));
            let path = if path.is_file() { path } else { find_claude(&stores.claude_projects, session_id).ok_or("Claude conversation file not found")? };
            Ok((claude_turns(read_lines(&path).into_iter()), vec![]))
        }
        "codex" => {
            let path = codex_file(&stores.codex_sessions, session_id).ok_or("Codex conversation file not found")?;
            Ok((codex_turns(read_lines(&path).into_iter()), vec![]))
        }
        "agy" => {
            let root = stores.agy_conversations.parent().map(Path::to_path_buf).unwrap_or_default();
            let db = root.join("conversation_summaries.db");
            let conn = Connection::open_with_flags(&db, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|e| format!("could not open {}: {e}", db.display()))?;
            let turns = agy_turns(&conn, session_id).map_err(|e| e.to_string())?;
            Ok((turns, agy_notes(&root.join("brain"), session_id)))
        }
        other => Err(format!("no transcript reader for '{other}'")),
    }
}

pub(crate) fn find_claude(root: &Path, session_id: &str) -> Option<PathBuf> {
    std::fs::read_dir(root).ok()?.flatten().map(|d| d.path().join(format!("{session_id}.jsonl"))).find(|p| p.is_file())
}

/// Keeps the first user request and as many of the latest turns as fit in `budget` characters.
pub fn trim_turns(turns: &[Turn], budget: usize) -> (Vec<Turn>, usize) {
    if turns.is_empty() {
        return (vec![], 0);
    }
    let first = turns.iter().position(|t| t.role == "user").unwrap_or(0);
    let mut used = turns[first].text.chars().count();
    let mut tail: Vec<Turn> = vec![];
    for t in turns.iter().skip(first + 1).rev() {
        let n = t.text.chars().count();
        if used + n > budget {
            break;
        }
        used += n;
        tail.push(t.clone());
    }
    tail.reverse();
    let skipped = turns.len() - first - 1 - tail.len();
    let mut out = vec![turns[first].clone()];
    out.extend(tail);
    (out, skipped)
}

pub fn render(task_id: &str, harness_label: &str, session_id: &str, turns: &[Turn], notes: &[(String, String)], budget: usize) -> String {
    let (kept, skipped) = trim_turns(turns, budget);
    let mut md = format!(
        "# Hand-off for {task_id}\n\nThe previous agent ({harness_label}, conversation `{session_id}`) stopped before finishing. \
         Below is its conversation: the first request, then the latest turns. Tool calls and their output are left out, \
         so check the repository and git state for what was actually changed.\n\n"
    );
    if !notes.is_empty() {
        md.push_str("## Plans and notes it wrote\n\n");
        for (name, text) in notes {
            md.push_str(&format!("### {name}\n\n{}\n\n", text.trim()));
        }
    }
    md.push_str("## Conversation\n\n");
    for (i, t) in kept.iter().enumerate() {
        if i == 1 && skipped > 0 {
            md.push_str(&format!("_… {skipped} earlier turns left out …_\n\n"));
        }
        let who = if t.role == "user" { "User" } else { "Agent" };
        md.push_str(&format!("**{who}:**\n\n{}\n\n", t.text.trim()));
    }
    md
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Handoff {
    pub path: String,
    pub harness: String,
    pub session_id: String,
    pub turns: usize,
    pub notes: usize,
}

fn label(harness: &str) -> &str {
    match harness {
        "claude" => "Claude Code",
        "codex" => "Codex",
        "agy" => "Antigravity",
        "opencode" => "OpenCode",
        "grok" => "Grok",
        other => other,
    }
}

/// Saves the ticket's latest conversation with `harness` as a hand-off file beside the database.
pub fn handoff(task_id: &str, harness: &str, cwd: &str) -> Result<Handoff, String> {
    let stores = Stores::from_home().ok_or("no home folder")?;
    let found = sessions::resolve(task_id, harness, cwd)?.filter(|s| !s.session_id.is_empty()).ok_or_else(|| format!("no {} conversation found for {task_id}", label(harness)))?;
    let (turns, notes) = load(&stores, harness, &found.session_id, if found.cwd.is_empty() { cwd } else { &found.cwd })?;
    if turns.is_empty() && notes.is_empty() {
        return Err(format!("the {} conversation {} has no readable messages", label(harness), found.session_id));
    }
    let md = render(task_id, label(harness), &found.session_id, &turns, &notes, HANDOFF_CHARS);
    let safe: String = task_id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let db = crate::db::db_path();
    let dir = db.parent().map(Path::to_path_buf).unwrap_or_else(|| PathBuf::from(".")).join("handoffs");
    std::fs::create_dir_all(&dir).map_err(|e| format!("could not create {}: {e}", dir.display()))?;
    let path = dir.join(format!("{safe}-{harness}-{stamp}.md"));
    std::fs::write(&path, md).map_err(|e| format!("could not write {}: {e}", path.display()))?;
    let file_name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    if let Err(e) = crate::db::record_handoff(task_id, label(harness), &file_name, turns.len()) {
        crate::logger::warn("handoff", &format!("could not record the hand-off of {task_id}: {e}"));
    }
    Ok(Handoff { path: path.to_string_lossy().to_string(), harness: harness.into(), session_id: found.session_id, turns: turns.len(), notes: notes.len() })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lines(v: &[&str]) -> impl Iterator<Item = String> {
        v.iter().map(|s| s.to_string()).collect::<Vec<_>>().into_iter()
    }

    #[test]
    fn claude_keeps_prompts_and_replies_only() {
        let t = claude_turns(lines(&[
            r#"{"type":"user","message":{"content":"Fix the login bug"}}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"hmm"},{"type":"tool_use","name":"Bash"}]}}"#,
            r#"{"type":"user","message":{"content":[{"type":"tool_result","content":"ok"}]}}"#,
            r#"{"type":"user","isMeta":true,"message":{"content":"caveat"}}"#,
            r#"{"type":"user","message":{"content":"<command-name>/clear</command-name>"}}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Fixed in auth.ts"}]}}"#,
            "not json",
        ]));
        assert_eq!(t, vec![Turn { role: "user", text: "Fix the login bug".into() }, Turn { role: "agent", text: "Fixed in auth.ts".into() }]);
    }

    #[test]
    fn codex_skips_injected_setup() {
        let t = codex_turns(lines(&[
            r#"{"type":"response_item","payload":{"type":"message","role":"developer","content":[{"type":"input_text","text":"rules"}]}}"#,
            r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<environment_context>cwd</environment_context>"}]}}"#,
            r##"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"# AGENTS.md instructions"}]}}"##,
            r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Add tests"}]}}"#,
            r#"{"type":"response_item","payload":{"type":"function_call","name":"shell"}}"#,
            r#"{"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Added 3 tests"}]}}"#,
        ]));
        assert_eq!(t.iter().map(|x| (x.role, x.text.as_str())).collect::<Vec<_>>(), vec![("user", "Add tests"), ("agent", "Added 3 tests")]);
    }

    #[test]
    fn offsets_split_a_body_into_steps() {
        let body = "hiñthere";
        assert_eq!(split_by_offsets(body, "[[0,0],[5,2],[9,4]]"), vec![(0, "hi".to_string()), (5, "ñ".to_string()), (9, "there".to_string())]);
        assert!(split_by_offsets(body, "garbage").is_empty());
        assert_eq!(split_by_offsets("ab", "[[1,0],[2,9]]"), vec![(1, "ab".to_string())], "offsets past the end are clamped");
    }

    #[test]
    fn agy_index_rebuilds_the_conversation_in_step_order() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE conversations_fts (conversation_id TEXT, chunk_index INTEGER, user_step_byte_offsets BLOB, agent_step_byte_offsets BLOB, user_body TEXT, agent_body TEXT);
             INSERT INTO conversations_fts VALUES ('c1', -1, '', '', '', '');
             INSERT INTO conversations_fts VALUES ('c1', 0, CAST('[[0,0],[4,5]]' AS BLOB), CAST('[[1,0],[5,3]]' AS BLOB), 'Plan Go on', 'Ok.Done.');",
        )
        .unwrap();
        let t = agy_turns(&conn, "c1").unwrap();
        assert_eq!(t.iter().map(|x| (x.role, x.text.as_str())).collect::<Vec<_>>(), vec![("user", "Plan"), ("agent", "Ok."), ("user", "Go on"), ("agent", "Done.")]);
    }

    #[test]
    fn trimming_keeps_the_first_request_and_the_latest_turns() {
        let t = |role, text: &str| Turn { role, text: text.into() };
        let turns = vec![t("agent", "hello"), t("user", "Goal"), t("agent", "aaaa"), t("user", "bbbb"), t("agent", "cc")];
        let (kept, skipped) = trim_turns(&turns, 10);
        assert_eq!(kept.iter().map(|x| x.text.as_str()).collect::<Vec<_>>(), vec!["Goal", "bbbb", "cc"]);
        assert_eq!(skipped, 1);
        let md = render("T-1", "Antigravity", "abc", &turns, &[("plan.md".into(), "Step 1".into())], 10);
        assert!(md.contains("### plan.md") && md.contains("**User:**\n\nGoal") && md.contains("1 earlier turns left out"));
    }
}

