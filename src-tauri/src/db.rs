use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension, Result as SqlResult, Row};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

static INITIALIZED_DBS: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();

pub(crate) fn git_cmd(repo_path: &Path) -> std::process::Command {
    let mut cmd = std::process::Command::new("git");
    cmd.arg("-C").arg(repo_path);
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    cmd
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProjectStatus {
    pub key: String,
    pub label: String,
    pub color: String,
    pub description: String,
    pub position: i64,
    pub is_done: bool,
    pub is_cancelled: bool,
    pub wip_limit: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub description: String,
    pub ticket_prefix: String,
    pub workflow_policy: String,
    pub workflow_mode: String,
    pub dev_branch: String,
    /// Lines of a running terminal shown on this board's cards (0 = off).
    pub terminal_preview_lines: i64,
    /// Board features switched off (see BOARD_FEATURES); empty = everything on.
    pub disabled_features: Vec<String>,
    /// The preset this board was last set up from ("" = none).
    pub board_preset: String,
    /// Underground board: left out of the tabs, switcher and HQ tower until "Underground" is shown.
    pub hidden: bool,
    /// Curiosity switch (off by default): agents may file research proposals, nothing else.
    pub curiosity_enabled: bool,
    /// Topics the Research room's agents look into, one per line.
    pub curiosity_topics: String,
    /// Most proposals agents may file per day on this board.
    pub curiosity_budget: i64,
    pub protected_branches: String,
    pub created_at: String,
    pub updated_at: String,
    pub last_opened_at: Option<String>,
    pub primary_path: String,
    pub paths: Vec<String>,
    pub statuses: Vec<ProjectStatus>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TaskApproval {
    pub id: String,
    pub task_id: String,
    pub project_id: String,
    pub gate_key: String,
    pub target_branch: String,
    pub commit_sha: String,
    pub status: String,
    pub summary: String,
    pub diff_stat: String,
    pub requested_by: String,
    pub requested_harness: String,
    pub decided_by: String,
    pub decision_note: String,
    pub created_at: String,
    pub decided_at: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GateCheckResult {
    pub allowed: bool,
    pub requires_approval: bool,
    pub target_branch: String,
    pub reason: String,
    pub approval_id: Option<String>,
}

/// Ticket priorities, most urgent first. Stored as these words; P0-P3 and common
/// synonyms (critical, medium, minor...) are accepted as input and converted.
pub const PRIORITIES: [&str; 4] = ["urgent", "high", "normal", "low"];
pub const DEFAULT_PRIORITY: &str = "normal";

/// The stored priority key for `raw`, or None when it is not a priority at all.
pub fn normalize_priority(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "urgent" | "p0" | "0" | "critical" | "blocker" | "sev0" | "sev1" | "highest" => Some("urgent"),
        "high" | "p1" | "1" | "important" | "major" => Some("high"),
        "normal" | "p2" | "2" | "medium" | "med" | "default" | "moderate" | "" => Some("normal"),
        "low" | "p3" | "3" | "minor" | "trivial" | "lowest" => Some("low"),
        _ => None,
    }
}

fn priority_or_err(raw: Option<String>) -> SqlResult<String> {
    match raw {
        None => Ok(DEFAULT_PRIORITY.into()),
        Some(r) => normalize_priority(&r)
            .map(String::from)
            .ok_or_else(|| rule_err(format!("unknown priority \"{r}\": use urgent, high, normal or low (P0-P3 also work)"))),
    }
}

/// SQL that sorts tickets by priority, most urgent first.
const PRIORITY_ORDER_SQL: &str = "CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END";

/// Rewrites stored priorities to the word keys (P0 -> urgent ...); anything unknown becomes normal.
fn migrate_priorities(conn: &Connection) -> SqlResult<()> {
    let found: Vec<String> = conn
        .prepare("SELECT DISTINCT priority FROM tasks")?
        .query_map([], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    for old in found.into_iter().filter(|p| !PRIORITIES.contains(&p.as_str())) {
        let new = normalize_priority(&old).unwrap_or(DEFAULT_PRIORITY);
        conn.execute("UPDATE tasks SET priority=?1 WHERE priority=?2", params![new, old])?;
    }
    Ok(())
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub project_id: String,
    pub title: String,
    pub description: String,
    pub status: String,
    pub priority: String,
    pub kind: String,
    pub repo_path: String,
    pub branch: String,
    pub owner: String,
    pub source_harness: String,
    #[serde(default)]
    pub preferred_harness: String,
    #[serde(default)]
    pub preferred_model: String,
    pub session_id: String,
    pub acceptance: String,
    pub notes: String,
    pub claimed_by: String,
    pub lease_expires_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
    /// Parent ticket (epic or story); None for top-level tickets.
    #[serde(default)]
    pub parent_id: Option<String>,
    /// Order among siblings.
    #[serde(default)]
    pub position: i64,
    /// Manual order of the card inside its board column (0 = never reordered).
    #[serde(default)]
    pub board_position: i64,
    /// Children not in a cancelled status (progress denominator).
    #[serde(default)]
    pub child_count: i64,
    /// Children in a done status.
    #[serde(default)]
    pub child_done: i64,
    /// Steps on the ticket (skipped ones excluded) and how many are done (calculated).
    #[serde(default)]
    pub step_count: i64,
    #[serde(default)]
    pub step_done: i64,
    /// Set when a person sent this finished ticket to Archive (off the board).
    /// Never set automatically; cleared on restore or when the ticket reopens.
    #[serde(default)]
    pub archived_at: Option<String>,
    /// Latest plan / screenshot / note event not made in the app itself (calculated; 0 = none).
    /// Cards compare these with the last event seen per tab to show "new plan" style chips.
    #[serde(default)]
    pub plan_event_id: i64,
    #[serde(default)]
    pub screen_event_id: i64,
    #[serde(default)]
    pub update_event_id: i64,
    /// Screenshot shown on the card: newest "after", else newest "other", else newest "before" (calculated).
    #[serde(default)]
    pub card_screen_id: Option<String>,
    /// Newest "before" screenshot, for the card's before -> after fade (calculated).
    #[serde(default)]
    pub before_screen_id: Option<String>,
    /// When the ticket entered its current column, and its latest event of any kind (calculated).
    /// Cards use them for the "days in column" badge and to spot stuck tickets.
    #[serde(default)]
    pub status_since: Option<String>,
    #[serde(default)]
    pub last_activity_at: Option<String>,
}

/// One North Star / life goal pinned at the top of the Global Priority Board.
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PriorityGoal {
    pub id: String,
    pub title: String,
    pub color: String,
    pub position: i64,
    pub created_at: String,
    pub updated_at: String,
}

/// One forced-ranked entry in the Global Priority Board (either a freeform life item or a linked ticket).
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PriorityItem {
    pub id: String,
    pub kind: String, // "freeform" | "ticket"
    pub task_id: Option<String>,
    pub title: String,
    pub note: String,
    pub goal_id: Option<String>,
    pub position: i64,
    pub completed: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PriorityBoardData {
    pub goals: Vec<PriorityGoal>,
    pub items: Vec<PriorityItem>,
}

/// One line of the board's Updates feed: an event plus its ticket's title.
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ActivityItem {
    #[serde(flatten)]
    pub event: TaskEvent,
    pub task_title: String,
}

/// Events worth telling the person about: what agents and scripts did, not their own clicks.
const FEED_TYPES: &str = "'status_changed','note','created','screen','plan','gate_requested','limit_reached','handoff','merged'";

/// The board's newest events (agents, CLI, API; not changes made in the app), newest first.
pub fn board_activity(project_id: &str, limit: i64) -> SqlResult<Vec<ActivityItem>> {
    let conn = open()?;
    let mut stmt = conn.prepare(&format!(
        "SELECT e.*, t.title AS task_title FROM task_events e JOIN tasks t ON t.id=e.task_id \
         WHERE t.project_id=?1 AND e.event_type IN ({FEED_TYPES}) AND e.harness NOT LIKE 'ui%' \
         ORDER BY e.id DESC LIMIT ?2"
    ))?;
    let rows = stmt.query_map(params![project_id, limit.clamp(1, 500)], |r| Ok(ActivityItem { event: row_to_event(r)?, task_title: r.get("task_title")? }))?;
    rows.collect()
}

/// A commit that reached an environment (e.g. prod) in one repo.
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Deployment {
    pub id: String,
    pub project_id: String,
    pub repo: String,
    pub environment: String,
    pub commit_sha: String,
    pub deployed_at: String,
    /// "github" (synced), "api" (a script), or "manual".
    pub source: String,
    /// Dedupe key for synced records (e.g. the GitHub deployment ID).
    pub external_id: String,
    pub actor: String,
    pub url: String,
    pub note: String,
    pub created_at: String,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DeploymentInput {
    pub project_id: String,
    pub repo: String,
    #[serde(default)]
    pub environment: Option<String>,
    pub commit_sha: String,
    #[serde(default)]
    pub deployed_at: Option<String>,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub external_id: Option<String>,
    #[serde(default)]
    pub actor: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub note: Option<String>,
}

/// A ticket's plan or proposal: one Markdown document per task, shown in the Plan tab.
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TaskPlan {
    pub task_id: String,
    pub content: String,
    pub updated_by: String,
    pub updated_harness: String,
    pub updated_at: String,
}

/// An inline highlight comment attached to a passage in a ticket's plan.
/// One step (node) in a ticket's flow: what to do next, in order.
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TaskStep {
    pub id: String,
    pub task_id: String,
    pub title: String,
    /// todo | doing | done | skipped
    pub status: String,
    pub position: i64,
    /// Agent meant to run this step ("" = whoever runs the ticket).
    pub harness: String,
    pub note: String,
    pub created_at: String,
    pub updated_at: String,
    pub done_at: Option<String>,
}

/// Fields to change on a step; None keeps the current value.
#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct StepPatch {
    pub title: Option<String>,
    pub status: Option<String>,
    pub harness: Option<String>,
    pub note: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PlanComment {
    pub id: String,
    pub task_id: String,
    pub quote: String,
    pub prefix: String,
    pub suffix: String,
    pub section: String,
    pub body: String,
    pub status: String,
    pub author: String,
    pub created_at: String,
    pub resolved_at: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TaskEvent {
    pub id: i64,
    pub task_id: String,
    pub event_type: String,
    pub from_status: Option<String>,
    pub to_status: Option<String>,
    pub actor: String,
    pub harness: String,
    pub note: String,
    pub created_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BoardStats {
    pub total: i64,
    pub by_status: std::collections::BTreeMap<String, i64>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskInput {
    pub project_id: Option<String>,
    pub title: String,
    pub description: Option<String>,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub kind: Option<String>,
    pub repo_path: Option<String>,
    pub branch: Option<String>,
    pub owner: Option<String>,
    pub source_harness: Option<String>,
    #[serde(default)]
    pub preferred_harness: Option<String>,
    #[serde(default)]
    pub preferred_model: Option<String>,
    pub session_id: Option<String>,
    pub acceptance: Option<String>,
    pub notes: Option<String>,
    /// Create the ticket as a child of this one (same project, max depth 3).
    #[serde(default)]
    pub parent_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TaskPatch {
    pub project_id: Option<String>,
    pub title: Option<String>,
    pub description: Option<String>,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub kind: Option<String>,
    pub repo_path: Option<String>,
    pub branch: Option<String>,
    pub owner: Option<String>,
    pub source_harness: Option<String>,
    #[serde(default)]
    pub preferred_harness: Option<String>,
    #[serde(default)]
    pub preferred_model: Option<String>,
    pub session_id: Option<String>,
    pub acceptance: Option<String>,
    pub notes: Option<String>,
    pub claimed_by: Option<String>,
    pub lease_expires_at: Option<Option<String>>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInput {
    pub name: String,
    pub description: Option<String>,
    pub paths: Option<Vec<String>>,
    pub ticket_prefix: Option<String>,
}

fn is_false(v: &bool) -> bool {
    !*v
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GitCommit {
    pub hash: String,
    pub short_hash: String,
    pub author: String,
    pub date: String,
    pub subject: String,
    pub refs: String,
    pub branch: String,
    /// True for the single fork/base commit anchoring where a ticket branch started.
    #[serde(default, skip_serializing_if = "is_false")]
    pub is_base: bool,
}

fn is_shared_base_branch(name: &str) -> bool {
    let trimmed = name.trim();
    let short = trimmed.strip_prefix("origin/").unwrap_or(trimmed);
    matches!(
        short.to_ascii_lowercase().as_str(),
        "head" | "main" | "master" | "dev" | "develop" | "prod" | "production"
    )
}

fn git_rev_exists(repo_path: &Path, rev: &str) -> bool {
    let mut cmd = git_cmd(repo_path);
    cmd.args(["rev-parse", "--verify", "--quiet", &format!("{rev}^{{commit}}")]);
    cmd.output().map(|o| o.status.success()).unwrap_or(false)
}

fn parse_git_log_lines(stdout: &str, branch: &str, is_base: bool) -> Vec<GitCommit> {
    let mut commits = vec![];
    for line in stdout.lines() {
        let parts: Vec<&str> = line.splitn(6, '\x1f').collect();
        if parts.len() < 6 { continue; }
        commits.push(GitCommit {
            hash: parts[0].to_string(),
            short_hash: parts[1].to_string(),
            author: parts[2].to_string(),
            date: parts[3].to_string(),
            subject: parts[4].to_string(),
            refs: parts[5].to_string(),
            branch: branch.to_string(),
            is_base,
        });
    }
    commits
}

fn closest_merge_base(repo_path: &Path, branch: &str, base_hint: Option<&str>) -> Option<String> {
    let mut candidates: Vec<String> = vec![];
    if let Some(hint) = base_hint.map(str::trim).filter(|s| !s.is_empty()) {
        candidates.push(format!("origin/{hint}"));
        candidates.push(hint.to_string());
    }
    for b in ["origin/main", "main", "origin/master", "master", "origin/dev", "dev", "origin/develop", "develop"] {
        if !candidates.iter().any(|c| c == b) {
            candidates.push(b.to_string());
        }
    }
    let mut best: Option<(usize, String)> = None;
    for base in candidates {
        if base == branch || !git_rev_exists(repo_path, &base) {
            continue;
        }
        let Ok(mb_out) = git_cmd(repo_path).args(["merge-base", &base, branch]).output() else { continue; };
        if !mb_out.status.success() { continue; }
        let mb = String::from_utf8_lossy(&mb_out.stdout).trim().to_string();
        if mb.is_empty() { continue; }
        let count = git_cmd(repo_path)
            .args(["rev-list", "--count", &format!("{mb}..{branch}")])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse::<usize>().ok())
            .unwrap_or(usize::MAX);
        if best.as_ref().map(|(c, _)| count < *c).unwrap_or(true) {
            best = Some((count, mb));
        }
    }
    best.map(|(_, mb)| mb)
}

pub(crate) fn git_history_for_repo(repo_path: &Path, task_id: &str, task_branch: &str, base_hint: Option<&str>) -> Vec<GitCommit> {
    if !repo_path.exists() { return vec![]; }
    let fmt = "--pretty=format:%H\x1f%h\x1f%an\x1f%aI\x1f%s\x1f%D";
    let mut ticket_branches: Vec<String> = vec![];
    let tb = task_branch.trim();
    if !tb.is_empty() && !is_shared_base_branch(tb) {
        if git_rev_exists(repo_path, tb) {
            ticket_branches.push(tb.to_string());
        } else if !tb.starts_with("origin/") {
            let remote = format!("origin/{tb}");
            if git_rev_exists(repo_path, &remote) {
                ticket_branches.push(remote);
            }
        }
    }
    let id_lower = task_id.trim().to_lowercase();
    if !id_lower.is_empty() {
        if let Ok(o) = git_cmd(repo_path).args(["for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes"]).output() {
            if o.status.success() {
                for raw in String::from_utf8_lossy(&o.stdout).lines() {
                    let r = raw.trim();
                    if r.is_empty() || r == "HEAD" || r.ends_with("/HEAD") || is_shared_base_branch(r) {
                        continue;
                    }
                    if !r.to_lowercase().contains(&id_lower) {
                        continue;
                    }
                    let short = r.strip_prefix("origin/").unwrap_or(r);
                    if ticket_branches.iter().any(|x| x == r || x == short || x.strip_prefix("origin/") == Some(short)) {
                        continue;
                    }
                    ticket_branches.push(r.to_string());
                }
            }
        }
    }

    let mut seen = std::collections::HashSet::new();
    let mut out: Vec<GitCommit> = vec![];
    let mut bases: Vec<GitCommit> = vec![];

    for b in &ticket_branches {
        if let Some(mb) = closest_merge_base(repo_path, b, base_hint) {
            if let Ok(o) = git_cmd(repo_path)
                .args(["log", "--date=iso-strict", "--max-count=60", fmt, &format!("{mb}..{b}")])
                .output()
            {
                if o.status.success() {
                    for c in parse_git_log_lines(&String::from_utf8_lossy(&o.stdout), b, false) {
                        if seen.insert(c.hash.clone()) {
                            out.push(c);
                        }
                    }
                }
            }
            if let Ok(o) = git_cmd(repo_path)
                .args(["log", "-n", "1", "--date=iso-strict", fmt, &mb])
                .output()
            {
                if o.status.success() {
                    for c in parse_git_log_lines(&String::from_utf8_lossy(&o.stdout), b, true) {
                        bases.push(c);
                    }
                }
            }
        } else if let Ok(o) = git_cmd(repo_path)
            .args(["log", "--date=iso-strict", "--max-count=20", fmt, b])
            .output()
        {
            if o.status.success() {
                for c in parse_git_log_lines(&String::from_utf8_lossy(&o.stdout), b, false) {
                    if seen.insert(c.hash.clone()) {
                        out.push(c);
                    }
                }
            }
        }
    }

    // Also find commits mentioning the ticket ID across refs (covers merged/deleted branches).
    if !task_id.trim().is_empty() {
        let grep = format!("--grep={}", task_id.trim());
        if let Ok(o) = git_cmd(repo_path)
            .args(["log", "--all", "-i", "--fixed-strings", &grep, "--date=iso-strict", "--max-count=40", fmt])
            .output()
        {
            if o.status.success() {
                let fallback_branch = if !tb.is_empty() { tb } else { "" };
                for c in parse_git_log_lines(&String::from_utf8_lossy(&o.stdout), fallback_branch, false) {
                    if seen.insert(c.hash.clone()) {
                        out.push(c);
                    }
                }
            }
        }
    }

    out.sort_by(|a, b| b.date.cmp(&a.date));
    out.truncate(80);
    for base in bases {
        if seen.insert(base.hash.clone()) {
            out.push(base);
        }
    }
    out
}

pub fn git_history(task_id: &str) -> SqlResult<Vec<GitCommit>> {
    let Some(task) = get_task(task_id)? else { return Ok(vec![]); };
    let repo = task.repo_path.trim().to_string();
    if repo.is_empty() { return Ok(vec![]); }
    let base_hint = list_projects()
        .ok()
        .and_then(|ps| ps.into_iter().find(|p| p.id == task.project_id))
        .map(|p| p.dev_branch)
        .filter(|b| !b.trim().is_empty());
    Ok(git_history_for_repo(Path::new(&repo), task_id, &task.branch, base_hint.as_deref()))
}

pub fn db_path() -> PathBuf {
    if let Ok(p) = std::env::var("JEFECITO_DB") {
        return PathBuf::from(p);
    }
    let base = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join(".jefecito").join("jefecito.db")
}

pub fn open() -> SqlResult<Connection> {
    let path = db_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let conn = Connection::open(&path)?;
    conn.execute_batch(
        "PRAGMA foreign_keys=ON;
         PRAGMA busy_timeout=5000;",
    )?;
    let set = INITIALIZED_DBS.get_or_init(|| Mutex::new(HashSet::new()));
    let needs_init = {
        let guard = set.lock().unwrap_or_else(|e| e.into_inner());
        !guard.contains(&path)
    };
    if needs_init {
        conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             PRAGMA synchronous=NORMAL;",
        )?;
        init(&conn)?;
        let mut guard = set.lock().unwrap_or_else(|e| e.into_inner());
        guard.insert(path);
    }
    Ok(conn)
}

fn init(conn: &Connection) -> SqlResult<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            ticket_prefix TEXT NOT NULL DEFAULT 'JEF',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            last_opened_at TEXT
        );
        CREATE TABLE IF NOT EXISTS project_paths (
            project_id TEXT NOT NULL,
            path TEXT NOT NULL,
            created_at TEXT NOT NULL,
            is_primary INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY(project_id, path),
            FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS project_statuses (
            project_id TEXT NOT NULL,
            key TEXT NOT NULL,
            label TEXT NOT NULL,
            color TEXT NOT NULL DEFAULT '#7A7F87',
            description TEXT NOT NULL DEFAULT '',
            position INTEGER NOT NULL DEFAULT 0,
            is_done INTEGER NOT NULL DEFAULT 0,
            is_cancelled INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY(project_id, key),
            FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS app_state (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS tasks (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'backlog',
            priority TEXT NOT NULL DEFAULT 'normal',
            kind TEXT NOT NULL DEFAULT 'task',
            repo_path TEXT NOT NULL DEFAULT '',
            branch TEXT NOT NULL DEFAULT '',
            owner TEXT NOT NULL DEFAULT '',
            source_harness TEXT NOT NULL DEFAULT 'manual',
            session_id TEXT NOT NULL DEFAULT '',
            acceptance TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            claimed_by TEXT NOT NULL DEFAULT '',
            lease_expires_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            started_at TEXT,
            completed_at TEXT
        );
        CREATE TABLE IF NOT EXISTS task_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            task_id TEXT NOT NULL,
            event_type TEXT NOT NULL,
            from_status TEXT,
            to_status TEXT,
            actor TEXT NOT NULL DEFAULT 'user',
            harness TEXT NOT NULL DEFAULT 'ui',
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
        CREATE INDEX IF NOT EXISTS idx_tasks_repo ON tasks(repo_path);
        CREATE INDEX IF NOT EXISTS idx_tasks_updated ON tasks(updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_events_task ON task_events(task_id, id DESC);
        CREATE TABLE IF NOT EXISTS task_approvals (
            id TEXT PRIMARY KEY,
            task_id TEXT NOT NULL,
            project_id TEXT NOT NULL,
            gate_key TEXT NOT NULL DEFAULT 'merge_prod',
            target_branch TEXT NOT NULL DEFAULT '',
            commit_sha TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'pending',
            summary TEXT NOT NULL DEFAULT '',
            diff_stat TEXT NOT NULL DEFAULT '',
            requested_by TEXT NOT NULL DEFAULT 'agent',
            requested_harness TEXT NOT NULL DEFAULT 'cli',
            decided_by TEXT NOT NULL DEFAULT '',
            decision_note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            decided_at TEXT,
            FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_approvals_task ON task_approvals(task_id, status);
        CREATE TABLE IF NOT EXISTS task_plans (
            task_id TEXT PRIMARY KEY,
            content TEXT NOT NULL DEFAULT '',
            updated_by TEXT NOT NULL DEFAULT '',
            updated_harness TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL,
            FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS task_plan_comments (
            id TEXT PRIMARY KEY,
            task_id TEXT NOT NULL,
            quote TEXT NOT NULL,
            prefix TEXT NOT NULL DEFAULT '',
            suffix TEXT NOT NULL DEFAULT '',
            section TEXT NOT NULL DEFAULT '',
            body TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'open',
            author TEXT NOT NULL DEFAULT 'user',
            created_at TEXT NOT NULL,
            resolved_at TEXT,
            FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_plan_comments_task ON task_plan_comments(task_id, status, created_at);
        CREATE TABLE IF NOT EXISTS task_plan_versions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            task_id TEXT NOT NULL,
            major INTEGER NOT NULL,
            minor INTEGER NOT NULL DEFAULT 0,
            content TEXT NOT NULL,
            reason TEXT NOT NULL DEFAULT '',
            author TEXT NOT NULL DEFAULT '',
            harness TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_plan_versions_task ON task_plan_versions(task_id, major, minor);
        -- Plans written before versions were kept become Plan 1.
        INSERT INTO task_plan_versions (task_id, major, minor, content, reason, author, harness, created_at)
            SELECT p.task_id, 1, 0, p.content, 'Plan written before versions were kept', p.updated_by, p.updated_harness, p.updated_at
            FROM task_plans p
            WHERE trim(p.content) <> '' AND NOT EXISTS (SELECT 1 FROM task_plan_versions v WHERE v.task_id = p.task_id);
        CREATE TABLE IF NOT EXISTS task_steps (
            id TEXT PRIMARY KEY,
            task_id TEXT NOT NULL,
            title TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'todo',
            position INTEGER NOT NULL DEFAULT 0,
            harness TEXT NOT NULL DEFAULT '',
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            done_at TEXT,
            FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_steps_task ON task_steps(task_id, position);
        CREATE TABLE IF NOT EXISTS task_screens (
            id TEXT PRIMARY KEY,
            task_id TEXT NOT NULL,
            kind TEXT NOT NULL DEFAULT 'after',
            caption TEXT NOT NULL DEFAULT '',
            file_name TEXT NOT NULL,
            mime TEXT NOT NULL,
            bytes INTEGER NOT NULL DEFAULT 0,
            created_by TEXT NOT NULL DEFAULT '',
            harness TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_screens_task ON task_screens(task_id, created_at);
        CREATE TABLE IF NOT EXISTS priority_goals (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            color TEXT NOT NULL DEFAULT '#EA6A35',
            position INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS priority_items (
            id TEXT PRIMARY KEY,
            kind TEXT NOT NULL DEFAULT 'freeform',
            task_id TEXT,
            title TEXT NOT NULL DEFAULT '',
            note TEXT NOT NULL DEFAULT '',
            goal_id TEXT,
            position INTEGER NOT NULL DEFAULT 0,
            completed INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE,
            FOREIGN KEY(goal_id) REFERENCES priority_goals(id) ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_priority_items_pos ON priority_items(completed, position);
        CREATE TABLE IF NOT EXISTS task_trash (
            task_id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT '',
            deleted_at TEXT NOT NULL,
            deleted_by TEXT NOT NULL DEFAULT '',
            snapshot TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_trash_deleted ON task_trash(deleted_at DESC);
        CREATE TABLE IF NOT EXISTS plan_periods (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            start_date TEXT NOT NULL,
            end_date TEXT NOT NULL,
            color TEXT NOT NULL DEFAULT '#2563EB',
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS plan_period_goals (
            period_id TEXT NOT NULL,
            goal_id TEXT NOT NULL,
            PRIMARY KEY (period_id, goal_id)
        );
        CREATE TABLE IF NOT EXISTS plan_period_tasks (
            period_id TEXT NOT NULL,
            task_id TEXT NOT NULL,
            position INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (period_id, task_id)
        );
        CREATE TABLE IF NOT EXISTS column_terminals (
            project_id TEXT NOT NULL,
            status_key TEXT NOT NULL,
            task_id TEXT NOT NULL,
            PRIMARY KEY (project_id, status_key)
        );
        CREATE TABLE IF NOT EXISTS curiosity_log (
            project_id TEXT NOT NULL,
            task_id TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_curiosity_log ON curiosity_log(project_id, created_at);",
    )?;
    // migration for existing DBs
    let has_project_id: i64 = conn.query_row("SELECT COUNT(*) FROM pragma_table_info('tasks') WHERE name='project_id'", [], |r| r.get(0)).unwrap_or(0);
    if has_project_id == 0 {
        conn.execute("ALTER TABLE tasks ADD COLUMN project_id TEXT NOT NULL DEFAULT ''", [])?;
    }
    let has_primary: i64 = conn.query_row("SELECT COUNT(*) FROM pragma_table_info('project_paths') WHERE name='is_primary'", [], |r| r.get(0)).unwrap_or(0);
    if has_primary == 0 {
        conn.execute("ALTER TABLE project_paths ADD COLUMN is_primary INTEGER NOT NULL DEFAULT 0", [])?;
    }
    let has_project_pos: i64 = conn.query_row("SELECT COUNT(*) FROM pragma_table_info('projects') WHERE name='position'", [], |r| r.get(0)).unwrap_or(0);
    if has_project_pos == 0 {
        let _ = conn.execute("ALTER TABLE projects ADD COLUMN position INTEGER NOT NULL DEFAULT 0", []);
    }
    let has_ticket_prefix: i64 = conn.query_row("SELECT COUNT(*) FROM pragma_table_info('projects') WHERE name='ticket_prefix'", [], |r| r.get(0)).unwrap_or(0);
    if has_ticket_prefix == 0 {
        let _ = conn.execute("ALTER TABLE projects ADD COLUMN ticket_prefix TEXT NOT NULL DEFAULT 'JEF'", []);
    }
    let has_wf_policy: i64 = conn.query_row("SELECT COUNT(*) FROM pragma_table_info('projects') WHERE name='workflow_policy'", [], |r| r.get(0)).unwrap_or(0);
    if has_wf_policy == 0 {
        let _ = conn.execute("ALTER TABLE projects ADD COLUMN workflow_policy TEXT NOT NULL DEFAULT ''", []);
    }
    let has_wf_mode: i64 = conn.query_row("SELECT COUNT(*) FROM pragma_table_info('projects') WHERE name='workflow_mode'", [], |r| r.get(0)).unwrap_or(0);
    if has_wf_mode == 0 {
        let _ = conn.execute("ALTER TABLE projects ADD COLUMN workflow_mode TEXT NOT NULL DEFAULT 'custom'", []);
    }
    let has_dev_branch: i64 = conn.query_row("SELECT COUNT(*) FROM pragma_table_info('projects') WHERE name='dev_branch'", [], |r| r.get(0)).unwrap_or(0);
    if has_dev_branch == 0 {
        let _ = conn.execute("ALTER TABLE projects ADD COLUMN dev_branch TEXT NOT NULL DEFAULT 'dev'", []);
    }
    let has_term_preview: i64 = conn.query_row("SELECT COUNT(*) FROM pragma_table_info('projects') WHERE name='terminal_preview_lines'", [], |r| r.get(0)).unwrap_or(0);
    if has_term_preview == 0 {
        let _ = conn.execute("ALTER TABLE projects ADD COLUMN terminal_preview_lines INTEGER NOT NULL DEFAULT 3", []);
    }
    for (col, ddl) in [
        ("disabled_features", "ALTER TABLE projects ADD COLUMN disabled_features TEXT NOT NULL DEFAULT ''"),
        ("board_preset", "ALTER TABLE projects ADD COLUMN board_preset TEXT NOT NULL DEFAULT ''"),
        ("hidden", "ALTER TABLE projects ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0"),
        ("curiosity_enabled", "ALTER TABLE projects ADD COLUMN curiosity_enabled INTEGER NOT NULL DEFAULT 0"),
        ("curiosity_topics", "ALTER TABLE projects ADD COLUMN curiosity_topics TEXT NOT NULL DEFAULT ''"),
        ("curiosity_budget", "ALTER TABLE projects ADD COLUMN curiosity_budget INTEGER NOT NULL DEFAULT 3"),
    ] {
        let has: i64 = conn.query_row("SELECT COUNT(*) FROM pragma_table_info('projects') WHERE name=?1", params![col], |r| r.get(0)).unwrap_or(0);
        if has == 0 {
            let _ = conn.execute(ddl, []);
        }
    }
    let has_prot_branches: i64 = conn.query_row("SELECT COUNT(*) FROM pragma_table_info('projects') WHERE name='protected_branches'", [], |r| r.get(0)).unwrap_or(0);
    if has_prot_branches == 0 {
        let _ = conn.execute("ALTER TABLE projects ADD COLUMN protected_branches TEXT NOT NULL DEFAULT 'main,master,prod'", []);
    }
    conn.execute("CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id)", [])?;
    let tcols: Vec<String> = conn.prepare("PRAGMA table_info(tasks)")?.query_map([], |r| r.get(1))?.collect::<Result<Vec<_>,_>>()?;
    if !tcols.iter().any(|c| c=="parent_id") { conn.execute("ALTER TABLE tasks ADD COLUMN parent_id TEXT", [])?; }
    if !tcols.iter().any(|c| c=="position") { conn.execute("ALTER TABLE tasks ADD COLUMN position INTEGER NOT NULL DEFAULT 0", [])?; }
    if !tcols.iter().any(|c| c=="board_position") { conn.execute("ALTER TABLE tasks ADD COLUMN board_position INTEGER NOT NULL DEFAULT 0", [])?; }
    if !tcols.iter().any(|c| c=="archived_at") { conn.execute("ALTER TABLE tasks ADD COLUMN archived_at TEXT", [])?; }
    if !tcols.iter().any(|c| c=="preferred_harness") { conn.execute("ALTER TABLE tasks ADD COLUMN preferred_harness TEXT NOT NULL DEFAULT ''", [])?; }
    if !tcols.iter().any(|c| c=="preferred_model") { conn.execute("ALTER TABLE tasks ADD COLUMN preferred_model TEXT NOT NULL DEFAULT ''", [])?; }
    conn.execute("CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_id)", [])?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS deployments (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            repo TEXT NOT NULL,
            environment TEXT NOT NULL,
            commit_sha TEXT NOT NULL,
            deployed_at TEXT NOT NULL,
            source TEXT NOT NULL DEFAULT 'manual',
            external_id TEXT NOT NULL DEFAULT '',
            actor TEXT NOT NULL DEFAULT '',
            url TEXT NOT NULL DEFAULT '',
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_deploy_lookup ON deployments(project_id, repo, environment, deployed_at DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_deploy_external ON deployments(source, external_id) WHERE external_id <> '';",
    )?;
    let scols: Vec<String> = conn.prepare("PRAGMA table_info(project_statuses)")?.query_map([], |r| r.get(1))?.collect::<Result<Vec<_>,_>>()?;
    if !scols.is_empty() && !scols.iter().any(|c| c=="description") { conn.execute("ALTER TABLE project_statuses ADD COLUMN description TEXT NOT NULL DEFAULT ''", [])?; }
    if !scols.is_empty() && !scols.iter().any(|c| c=="wip_limit") { conn.execute("ALTER TABLE project_statuses ADD COLUMN wip_limit INTEGER NOT NULL DEFAULT 0", [])?; }
    conn.execute("CREATE INDEX IF NOT EXISTS idx_project_paths_primary ON project_paths(project_id, is_primary)", [])?;
    ensure_default_project(conn)?;
    conn.execute("UPDATE project_paths SET is_primary=1 WHERE rowid IN (SELECT MIN(rowid) FROM project_paths GROUP BY project_id HAVING SUM(is_primary)=0)", [])?;
    ensure_default_statuses_all(&conn)?;
    migrate_priorities(conn)?;
    Ok(())
}

fn default_statuses() -> Vec<ProjectStatus> {
    vec![
        ProjectStatus{key:"backlog".into(),label:"Backlog".into(),color:"#9AA3AD".into(),description:"Untriaged work.".into(),position:0,is_done:false,is_cancelled:false,wip_limit:0},
        ProjectStatus{key:"ready".into(),label:"To Do".into(),color:"#2F5DA9".into(),description:"To do - ready to be picked up.".into(),position:1,is_done:false,is_cancelled:false,wip_limit:0},
        ProjectStatus{key:"in_progress".into(),label:"In Progress".into(),color:"#C2410C".into(),description:"Actively being worked on.".into(),position:2,is_done:false,is_cancelled:false,wip_limit:0},
        ProjectStatus{key:"blocked".into(),label:"Blocked".into(),color:"#B42318".into(),description:"Blocked; needs unblock.".into(),position:3,is_done:false,is_cancelled:false,wip_limit:0},
        ProjectStatus{key:"review".into(),label:"Review".into(),color:"#805AD5".into(),description:"Waiting for review/verification.".into(),position:4,is_done:false,is_cancelled:false,wip_limit:0},
        ProjectStatus{key:"done".into(),label:"Done".into(),color:"#2F7A4F".into(),description:"Completed.".into(),position:5,is_done:true,is_cancelled:false,wip_limit:0},
        ProjectStatus{key:"cancelled".into(),label:"Cancelled".into(),color:"#8B949E".into(),description:"Cancelled/won't do.".into(),position:6,is_done:false,is_cancelled:true,wip_limit:0},
    ]
}

fn ensure_default_statuses(conn: &Connection, project_id: &str) -> SqlResult<()> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM project_statuses WHERE project_id=?1", params![project_id], |r| r.get(0)).unwrap_or(0);
    if count > 0 { return Ok(()); }
    for s in default_statuses() {
        conn.execute("INSERT OR IGNORE INTO project_statuses(project_id,key,label,color,description,position,is_done,is_cancelled,wip_limit) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![project_id,s.key,s.label,s.color,s.description,s.position, if s.is_done{1}else{0}, if s.is_cancelled{1}else{0}, s.wip_limit])?;
    }
    Ok(())
}

fn ensure_default_statuses_all(conn: &Connection) -> SqlResult<()> {
    let mut stmt = conn.prepare("SELECT id FROM projects")?;
    let ids = stmt.query_map([], |r| r.get::<_,String>(0))?.collect::<Result<Vec<_>,_>>()?;
    for id in ids { ensure_default_statuses(conn, &id)?; }
    Ok(())
}

fn project_statuses(conn: &Connection, project_id: &str) -> SqlResult<Vec<ProjectStatus>> {
    ensure_default_statuses(conn, project_id)?;
    let mut stmt = conn.prepare("SELECT key,label,color,description,position,is_done,is_cancelled,wip_limit FROM project_statuses WHERE project_id=?1 ORDER BY position, key")?;
    let rows = stmt.query_map(params![project_id], |r| Ok(ProjectStatus{
        key:r.get(0)?, label:r.get(1)?, color:r.get(2)?, description:r.get::<_,String>(3).unwrap_or_default(), position:r.get(4)?,
        is_done:r.get::<_,i64>(5)?!=0, is_cancelled:r.get::<_,i64>(6)?!=0, wip_limit:r.get::<_,i64>(7).unwrap_or(0),
    }))?;
    let mut out=vec![]; for r in rows { out.push(r?); } Ok(out)
}

fn normalize_status_for_project(conn: &Connection, project_id: &str, status: &str) -> SqlResult<String> {
    let statuses = project_statuses(conn, project_id)?;
    let s = if status.trim().is_empty() { "backlog" } else { status.trim() };
    if statuses.iter().any(|x| x.key == s) { return Ok(s.to_string()); }
    // aliases
    let alias = match s { "in-progress"=>"in_progress", "todo"=>"ready", "complete"=>"done", _=>s };
    if statuses.iter().any(|x| x.key == alias) { return Ok(alias.to_string()); }
    Ok(statuses.first().map(|x|x.key.clone()).unwrap_or_else(||"backlog".into()))
}

fn ensure_default_project(conn: &Connection) -> SqlResult<String> {
    let id: Option<String> = conn.query_row("SELECT value FROM app_state WHERE key='default_project_id'", [], |r| r.get(0)).optional()?;
    if let Some(pid) = id {
        let exists: i64 = conn.query_row("SELECT COUNT(*) FROM projects WHERE id=?1", params![pid], |r| r.get(0)).unwrap_or(0);
        if exists > 0 { return Ok(pid); }
    }
    let ts = now();
    let pid = format!("PRJ-{}", &uuid::Uuid::new_v4().simple().to_string()[..8].to_uppercase());
    conn.execute("INSERT INTO projects(id,name,description,created_at,updated_at,last_opened_at) VALUES(?1,?2,'',?3,?4,?5)", params![pid, "Inbox", ts, ts, ts])?;
    conn.execute("INSERT OR REPLACE INTO app_state(key,value) VALUES('default_project_id', ?1)", params![pid])?;
    conn.execute("INSERT OR REPLACE INTO app_state(key,value) VALUES('active_project_id', ?1)", params![pid])?;
    // backfill existing tasks without project into default
    conn.execute("UPDATE tasks SET project_id=?1 WHERE project_id='' OR project_id IS NULL", params![pid])?;
    // infer project paths from existing task repo_path values
    let mut stmt = conn.prepare("SELECT DISTINCT repo_path FROM tasks WHERE repo_path <> ''")?;
    let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
    for r in rows {
        let pth = r?;
        conn.execute("INSERT OR IGNORE INTO project_paths(project_id,path,created_at) VALUES(?1,?2,?3)", params![pid, pth, ts])?;
    }
    Ok(pid)
}

fn get_state(conn: &Connection, key: &str) -> SqlResult<Option<String>> {
    conn.query_row("SELECT value FROM app_state WHERE key=?1", params![key], |r| r.get(0)).optional()
}
fn set_state(conn: &Connection, key: &str, value: &str) -> SqlResult<()> {
    conn.execute("INSERT OR REPLACE INTO app_state(key,value) VALUES(?1,?2)", params![key, value])?;
    Ok(())
}

fn row_to_task(row: &Row<'_>) -> SqlResult<Task> {
    Ok(Task {
        id: row.get("id")?,
        project_id: row.get("project_id")?,
        title: row.get("title")?,
        description: row.get("description")?,
        status: row.get("status")?,
        priority: normalize_priority(&row.get::<_, String>("priority")?).unwrap_or(DEFAULT_PRIORITY).into(),
        kind: row.get("kind")?,
        repo_path: row.get("repo_path")?,
        branch: row.get("branch")?,
        owner: row.get("owner")?,
        source_harness: row.get("source_harness")?,
        preferred_harness: row.get("preferred_harness").unwrap_or_default(),
        preferred_model: row.get("preferred_model").unwrap_or_default(),
        session_id: row.get("session_id")?,
        acceptance: row.get("acceptance")?,
        notes: row.get("notes")?,
        claimed_by: row.get("claimed_by")?,
        lease_expires_at: row.get("lease_expires_at")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        started_at: row.get("started_at")?,
        completed_at: row.get("completed_at")?,
        parent_id: row.get::<_, Option<String>>("parent_id")?.filter(|p| !p.is_empty()),
        position: row.get("position")?,
        board_position: row.get("board_position").unwrap_or(0),
        child_count: row.get("child_count").unwrap_or(0),
        child_done: row.get("child_done").unwrap_or(0),
        step_count: row.get::<_, Option<i64>>("step_count").ok().flatten().unwrap_or(0),
        step_done: row.get::<_, Option<i64>>("step_done").ok().flatten().unwrap_or(0),
        archived_at: row.get("archived_at").unwrap_or(None),
        plan_event_id: row.get::<_, Option<i64>>("plan_event_id").ok().flatten().unwrap_or(0),
        screen_event_id: row.get::<_, Option<i64>>("screen_event_id").ok().flatten().unwrap_or(0),
        update_event_id: row.get::<_, Option<i64>>("update_event_id").ok().flatten().unwrap_or(0),
        card_screen_id: row.get::<_, Option<String>>("card_screen_id").ok().flatten(),
        before_screen_id: row.get::<_, Option<String>>("before_screen_id").ok().flatten(),
        status_since: row.get::<_, Option<String>>("status_since").ok().flatten(),
        last_activity_at: row.get::<_, Option<String>>("last_activity_at").ok().flatten(),
    })
}

/// Task columns plus calculated child progress. Use as `SELECT {TASK_SELECT} FROM tasks t`.
const TASK_SELECT: &str = "t.*, \
    (SELECT COUNT(*) FROM tasks c LEFT JOIN project_statuses cs ON cs.project_id=c.project_id AND cs.key=c.status \
     WHERE c.parent_id=t.id AND COALESCE(cs.is_cancelled,0)=0) AS child_count, \
    (SELECT COUNT(*) FROM tasks c LEFT JOIN project_statuses cs ON cs.project_id=c.project_id AND cs.key=c.status \
     WHERE c.parent_id=t.id AND COALESCE(cs.is_done,0)=1 AND COALESCE(cs.is_cancelled,0)=0) AS child_done, \
    (SELECT COUNT(*) FROM task_steps st WHERE st.task_id=t.id AND st.status<>'skipped') AS step_count, \
    (SELECT COUNT(*) FROM task_steps st WHERE st.task_id=t.id AND st.status='done') AS step_done, \
    (SELECT MAX(e.id) FROM task_events e WHERE e.task_id=t.id AND e.event_type='plan' AND e.harness NOT LIKE 'ui%') AS plan_event_id, \
    (SELECT MAX(e.id) FROM task_events e WHERE e.task_id=t.id AND e.event_type='screen' AND e.harness NOT LIKE 'ui%') AS screen_event_id, \
    (SELECT MAX(e.id) FROM task_events e WHERE e.task_id=t.id AND e.event_type IN ('note','handoff') AND e.harness NOT LIKE 'ui%') AS update_event_id, \
    (SELECT s.id FROM task_screens s WHERE s.task_id=t.id \
     ORDER BY CASE s.kind WHEN 'after' THEN 0 WHEN 'other' THEN 1 ELSE 2 END, s.created_at DESC, s.id DESC LIMIT 1) AS card_screen_id, \
    (SELECT s.id FROM task_screens s WHERE s.task_id=t.id AND s.kind='before' ORDER BY s.created_at DESC, s.id DESC LIMIT 1) AS before_screen_id, \
    (SELECT MAX(e.created_at) FROM task_events e WHERE e.task_id=t.id AND e.event_type IN ('status_changed','created')) AS status_since, \
    (SELECT MAX(e.created_at) FROM task_events e WHERE e.task_id=t.id) AS last_activity_at";

/// Epic › task › subtask.
pub const MAX_TASK_DEPTH: usize = 3;

fn rule_err(msg: String) -> rusqlite::Error {
    rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CONSTRAINT), Some(msg))
}

/// Parent chain of `id`, nearest first. Stops on a broken or looping chain.
fn ancestors(conn: &Connection, id: &str) -> SqlResult<Vec<String>> {
    let mut out: Vec<String> = vec![];
    let mut cur = id.to_string();
    while out.len() < 64 {
        let parent: Option<String> = conn
            .query_row("SELECT parent_id FROM tasks WHERE id=?1", params![cur], |r| r.get(0))
            .optional()?
            .flatten()
            .filter(|p: &String| !p.is_empty());
        match parent {
            Some(p) if !out.contains(&p) && p != id => { out.push(p.clone()); cur = p; }
            _ => break,
        }
    }
    Ok(out)
}

/// Levels in the subtree rooted at `id` (1 for a leaf).
fn subtree_height(conn: &Connection, id: &str) -> SqlResult<usize> {
    let mut level = vec![id.to_string()];
    let mut height = 0;
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    while !level.is_empty() && height < 64 {
        height += 1;
        let mut next = vec![];
        for n in &level {
            let mut stmt = conn.prepare("SELECT id FROM tasks WHERE parent_id=?1")?;
            for c in stmt.query_map(params![n], |r| r.get::<_, String>(0))? {
                let c = c?;
                if seen.insert(c.clone()) { next.push(c); }
            }
        }
        level = next;
    }
    Ok(height)
}

/// Every ticket below `id` (children, grandchildren…), parents before their children.
fn descendant_ids(conn: &Connection, id: &str) -> SqlResult<Vec<String>> {
    let mut out: Vec<String> = vec![];
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::from([id.to_string()]);
    let mut level = vec![id.to_string()];
    let mut stmt = conn.prepare("SELECT id FROM tasks WHERE parent_id=?1 ORDER BY position, created_at")?;
    while !level.is_empty() && out.len() < 10_000 {
        let mut next = vec![];
        for n in &level {
            for c in stmt.query_map(params![n], |r| r.get::<_, String>(0))? {
                let c = c?;
                if seen.insert(c.clone()) { next.push(c); }
            }
        }
        out.extend(next.iter().cloned());
        level = next;
    }
    Ok(out)
}

/// Moves every descendant of `id` to `project_id`, mapping each status onto the
/// target board's columns. Returns how many tickets moved.
fn move_subtree_project(conn: &Connection, id: &str, project_id: &str, ts: &str, actor: &str, harness: &str) -> SqlResult<usize> {
    let ids = descendant_ids(conn, id)?;
    for d in &ids {
        let (from_project, from_status): (String, String) =
            conn.query_row("SELECT project_id, status FROM tasks WHERE id=?1", params![d], |r| Ok((r.get(0)?, r.get(1)?)))?;
        if from_project == project_id { continue; }
        let status = normalize_status_for_project(conn, project_id, &from_status)?;
        conn.execute(
            "UPDATE tasks SET project_id=?1, status=?2, board_position=0, updated_at=?3 WHERE id=?4",
            params![project_id, status, ts, d],
        )?;
        let note = format!("moved project with {id}");
        if status != from_status {
            log_event(conn, d, "status_changed", Some(&from_status), Some(&status), actor, harness, &note)?;
        } else {
            log_event(conn, d, "updated", Some(&from_status), Some(&status), actor, harness, &note)?;
        }
    }
    Ok(ids.len())
}

/// Rules for making `parent_id` the parent of `child` (None = a ticket not created yet):
/// parent exists, same project, no cycle, depth at most MAX_TASK_DEPTH.
fn check_parent(conn: &Connection, child: Option<&str>, child_project: &str, parent_id: &str) -> SqlResult<()> {
    let parent_project: Option<String> = conn
        .query_row("SELECT project_id FROM tasks WHERE id=?1", params![parent_id], |r| r.get(0))
        .optional()?;
    let Some(parent_project) = parent_project else { return Err(rule_err(format!("parent {parent_id} not found"))); };
    if parent_project != child_project {
        return Err(rule_err(format!("parent {parent_id} is in another project")));
    }
    let chain = ancestors(conn, parent_id)?;
    if let Some(c) = child {
        if c == parent_id || chain.iter().any(|a| a == c) {
            return Err(rule_err(format!("{c} cannot be under {parent_id}: that would make a cycle")));
        }
    }
    let height = match child { Some(c) => subtree_height(conn, c)?, None => 1 };
    if chain.len() + 1 + height > MAX_TASK_DEPTH {
        return Err(rule_err(format!("too deep: at most {MAX_TASK_DEPTH} levels (epic > task > subtask)")));
    }
    Ok(())
}

fn next_child_position(conn: &Connection, parent_id: &str) -> SqlResult<i64> {
    conn.query_row("SELECT COALESCE(MAX(position)+1, 0) FROM tasks WHERE parent_id=?1", params![parent_id], |r| r.get(0))
}

/// Set or clear (`None` / empty) a ticket's parent, enforcing `check_parent`.
pub fn set_task_parent(id: &str, parent_id: Option<String>, actor: &str, harness: &str) -> SqlResult<Option<Task>> {
    let Some(existing) = get_task(id)? else { return Ok(None); };
    let parent_id = parent_id.map(|p| p.trim().to_string()).filter(|p| !p.is_empty());
    if parent_id == existing.parent_id {
        return Ok(Some(existing));
    }
    let conn = open()?;
    let position = match &parent_id {
        Some(p) => { check_parent(&conn, Some(id), &existing.project_id, p)?; next_child_position(&conn, p)? }
        None => 0,
    };
    conn.execute("UPDATE tasks SET parent_id=?1, position=?2, updated_at=?3 WHERE id=?4", params![parent_id, position, now(), id])?;
    let note = match &parent_id { Some(p) => format!("parent: {p}"), None => "parent cleared".to_string() };
    log_event(&conn, id, "updated", Some(&existing.status), Some(&existing.status), actor, harness, &note)?;
    get_task(id)
}

/// Direct children, in sibling order.
pub fn list_children(parent_id: &str) -> SqlResult<Vec<Task>> {
    let conn = open()?;
    let mut stmt = conn.prepare(&format!("SELECT {TASK_SELECT} FROM tasks t WHERE t.parent_id=?1 ORDER BY t.position, t.created_at"))?;
    let rows = stmt.query_map(params![parent_id], row_to_task)?;
    rows.collect()
}

fn project_paths(conn: &Connection, project_id: &str) -> SqlResult<(String, Vec<String>)> {
    let mut stmt = conn.prepare("SELECT path, is_primary FROM project_paths WHERE project_id=?1 ORDER BY is_primary DESC, path")?;
    let rows = stmt.query_map(params![project_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
    let mut primary = String::new();
    let mut out = vec![];
    for r in rows {
        let (path, is_primary) = r?;
        if is_primary != 0 && primary.is_empty() { primary = path.clone(); }
        out.push(path);
    }
    if primary.is_empty() { primary = out.first().cloned().unwrap_or_default(); }
    Ok((primary, out))
}

fn ensure_primary_path(conn: &Connection, project_id: &str) -> SqlResult<()> {
    let (primary, paths) = project_paths(conn, project_id)?;
    if primary.is_empty() || paths.is_empty() { return Ok(()); }
    let has: i64 = conn.query_row("SELECT COUNT(*) FROM project_paths WHERE project_id=?1 AND is_primary=1", params![project_id], |r| r.get(0)).unwrap_or(0);
    if has == 0 {
        conn.execute("UPDATE project_paths SET is_primary=CASE WHEN path=?2 THEN 1 ELSE 0 END WHERE project_id=?1", params![project_id, primary])?;
    }
    Ok(())
}


fn row_to_event(row: &Row<'_>) -> SqlResult<TaskEvent> {
    Ok(TaskEvent {
        id: row.get("id")?,
        task_id: row.get("task_id")?,
        event_type: row.get("event_type")?,
        from_status: row.get("from_status")?,
        to_status: row.get("to_status")?,
        actor: row.get("actor")?,
        harness: row.get("harness")?,
        note: row.get("note")?,
        created_at: row.get("created_at")?,
    })
}

pub(crate) fn now() -> String {
    Utc::now().to_rfc3339()
}


/// Records that a ticket's harness stopped at a usage or rate limit, once per episode:
/// nothing is added while the ticket's latest event is already a limit (for example after a restart).
pub fn record_limit(task_id: &str, harness: &str) -> SqlResult<bool> {
    let conn = open()?;
    record_limit_in(&conn, task_id, harness)
}

fn record_limit_in(conn: &Connection, task_id: &str, harness: &str) -> SqlResult<bool> {
    let exists: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM tasks WHERE id=?1)", params![task_id], |r| r.get(0))?;
    let latest: Option<String> = conn
        .query_row("SELECT event_type FROM task_events WHERE task_id=?1 ORDER BY id DESC LIMIT 1", params![task_id], |r| r.get(0))
        .optional()?;
    if !exists || latest.as_deref() == Some("limit_reached") {
        return Ok(false);
    }
    let who = if harness.is_empty() { "The harness" } else { harness };
    log_event(conn, task_id, "limit_reached", None, None, "jefecito", harness, &format!("{who} stopped at a usage or rate limit"))?;
    Ok(true)
}

/// Records that a ticket's conversation was saved for another harness to continue.
pub fn record_handoff(task_id: &str, from_harness: &str, file_name: &str, turns: usize) -> SqlResult<()> {
    let conn = open()?;
    log_event(&conn, task_id, "handoff", None, None, "jefecito", from_harness, &format!("Saved the {from_harness} conversation ({turns} messages) for a hand-off: {file_name}"))
}

pub(crate) fn log_event(conn: &Connection, task_id: &str, event_type: &str, from: Option<&str>, to: Option<&str>, actor: &str, harness: &str, note: &str) -> SqlResult<()> {
    conn.execute(
        "INSERT INTO task_events (task_id, event_type, from_status, to_status, actor, harness, note, created_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
        params![task_id, event_type, from, to, actor, harness, note, now()],
    )?;
    Ok(())
}

pub fn list_tasks(status: Option<String>, repo: Option<String>, q: Option<String>, project_id: Option<String>) -> SqlResult<Vec<Task>> {
    let conn = open()?;
    // Column tickets only back a column's terminal: never cards, never work.
    let mut sql = format!("SELECT {TASK_SELECT} FROM tasks t WHERE t.kind <> '{COLUMN_KIND}'");
    let mut p: Vec<Box<dyn rusqlite::ToSql>> = vec![];
    if let Some(pid) = project_id.filter(|s| !s.is_empty() && s != "all") {
        sql.push_str(" AND project_id = ?");
        p.push(Box::new(pid));
    }
    if let Some(s) = status.filter(|s| !s.is_empty() && s != "all") {
        sql.push_str(" AND status = ?");
        p.push(Box::new(s));
    }
    if let Some(r) = repo.filter(|r| !r.is_empty() && r != "all") {
        sql.push_str(" AND repo_path = ?");
        p.push(Box::new(r));
    }
    if let Some(qs) = q.filter(|s| !s.trim().is_empty()) {
        sql.push_str(" AND (LOWER(title) LIKE ? OR LOWER(description) LIKE ? OR LOWER(repo_path) LIKE ? OR LOWER(id) LIKE ?)");
        let like = format!("%{}%", qs.to_lowercase());
        p.push(Box::new(like.clone()));
        p.push(Box::new(like.clone()));
        p.push(Box::new(like.clone()));
        p.push(Box::new(like));
    }
    sql.push_str(" ORDER BY CASE status WHEN 'in_progress' THEN 0 WHEN 'ready' THEN 1 WHEN 'review' THEN 2 WHEN 'blocked' THEN 3 WHEN 'backlog' THEN 4 WHEN 'done' THEN 5 ELSE 6 END, ");
    sql.push_str("t.board_position, ");
    sql.push_str(PRIORITY_ORDER_SQL);
    sql.push_str(", updated_at DESC");
    let mut stmt = conn.prepare(&sql)?;
    let params_refs: Vec<&dyn rusqlite::ToSql> = p.iter().map(|b| b.as_ref()).collect();
    let rows = stmt.query_map(params_refs.as_slice(), row_to_task)?;
    let mut out = vec![];
    for r in rows { out.push(r?); }
    Ok(out)
}

pub fn get_task(id: &str) -> SqlResult<Option<Task>> {
    let conn = open()?;
    conn.query_row(&format!("SELECT {TASK_SELECT} FROM tasks t WHERE t.id = ?1"), params![id], row_to_task).optional()
}

fn resolve_project_id(conn: &Connection, requested: Option<String>) -> SqlResult<String> {
    if let Some(pid) = requested.filter(|s| !s.trim().is_empty() && s != "all") {
        let exists: i64 = conn.query_row("SELECT COUNT(*) FROM projects WHERE id=?1", params![pid], |r| r.get(0)).unwrap_or(0);
        if exists > 0 { return Ok(pid); }
    }
    if let Some(active) = get_state(conn, "active_project_id")? {
        let exists: i64 = conn.query_row("SELECT COUNT(*) FROM projects WHERE id=?1", params![active], |r| r.get(0)).unwrap_or(0);
        if exists > 0 { return Ok(active); }
    }
    ensure_default_project(conn)
}

fn normalize_ticket_prefix(raw: &str) -> String {
    let clean: String = raw
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .take(8)
        .collect();
    if clean.is_empty() { "JEF".to_string() } else { clean }
}

fn project_ticket_prefix(conn: &Connection, project_id: &str) -> String {
    let raw: Option<String> = conn
        .query_row("SELECT ticket_prefix FROM projects WHERE id=?1", params![project_id], |r| r.get(0))
        .optional()
        .ok()
        .flatten();
    normalize_ticket_prefix(raw.as_deref().unwrap_or("JEF"))
}

pub fn create_task(input: TaskInput, actor: &str, harness: &str) -> SqlResult<Task> {
    let conn = open()?;
    let ts = now();
    let project_id = resolve_project_id(&conn, input.project_id)?;
    let prefix = project_ticket_prefix(&conn, &project_id);
    let id = format!("{prefix}-{}", &uuid::Uuid::new_v4().simple().to_string()[..8].to_uppercase());
    let status = normalize_status_for_project(&conn, &project_id, &input.status.unwrap_or_else(|| "backlog".into()))?;
    let started_at = if status == "in_progress" { Some(ts.clone()) } else { None };
    let completed_at = if project_statuses(&conn,&project_id)?.iter().any(|x|x.key==status && x.is_done) { Some(ts.clone()) } else { None };
    let parent_id = input.parent_id.map(|p| p.trim().to_string()).filter(|p| !p.is_empty());
    if let Some(p) = &parent_id { check_parent(&conn, None, &project_id, p)?; }
    let repo_path = input.repo_path.unwrap_or_default();
    if !repo_path.trim().is_empty() {
        conn.execute("INSERT OR IGNORE INTO project_paths(project_id,path,created_at) VALUES(?1,?2,?3)", params![project_id, repo_path, ts])?;
    }
    conn.execute(
        "INSERT INTO tasks (id,project_id,title,description,status,priority,kind,repo_path,branch,owner,source_harness,preferred_harness,preferred_model,session_id,acceptance,notes,claimed_by,lease_expires_at,created_at,updated_at,started_at,completed_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,'',NULL,?17,?18,?19,?20)",
        params![
            id, project_id,
            input.title.trim(),
            input.description.unwrap_or_default(),
            status,
            priority_or_err(input.priority)?,
            input.kind.unwrap_or_else(|| "task".into()),
            repo_path,
            input.branch.unwrap_or_default(),
            input.owner.unwrap_or_default(),
            input.source_harness.unwrap_or_else(|| harness.into()),
            input.preferred_harness.unwrap_or_default().trim().to_string(),
            input.preferred_model.unwrap_or_default().trim().to_string(),
            input.session_id.unwrap_or_default(),
            input.acceptance.unwrap_or_default(),
            input.notes.unwrap_or_default(),
            ts, ts, started_at, completed_at
        ],
    )?;
    if let Some(p) = &parent_id {
        conn.execute("UPDATE tasks SET parent_id=?1, position=?2 WHERE id=?3", params![p, next_child_position(&conn, p)?, id])?;
    }
    log_event(&conn, &id, "created", None, Some(&status), actor, harness, &parent_id.map(|p| format!("parent: {p}")).unwrap_or_default())?;
    Ok(get_task(&id)?.unwrap())
}

pub fn create_tasks_bulk(inputs: Vec<TaskInput>, actor: &str, harness: &str) -> SqlResult<Vec<Task>> {
    let valid_inputs: Vec<TaskInput> = inputs
        .into_iter()
        .filter(|i| !i.title.trim().is_empty())
        .collect();
    if valid_inputs.is_empty() {
        return Ok(vec![]);
    }
    let total = valid_inputs.len();
    let audit_note = if total > 1 {
        format!("Bulk import (batch of {total})")
    } else {
        "Bulk import".to_string()
    };
    let mut conn = open()?;
    let ts = now();
    let tx = conn.transaction()?;
    let mut created_ids: Vec<String> = Vec::with_capacity(total);
    for input in valid_inputs {
        let project_id = resolve_project_id(&tx, input.project_id)?;
        let prefix = project_ticket_prefix(&tx, &project_id);
        let id = format!("{prefix}-{}", &uuid::Uuid::new_v4().simple().to_string()[..8].to_uppercase());
        let status = normalize_status_for_project(&tx, &project_id, &input.status.unwrap_or_else(|| "backlog".into()))?;
        let started_at = if status == "in_progress" { Some(ts.clone()) } else { None };
        let completed_at = if project_statuses(&tx, &project_id)?.iter().any(|x| x.key == status && x.is_done) {
            Some(ts.clone())
        } else {
            None
        };
        let parent_id = input.parent_id.map(|p| p.trim().to_string()).filter(|p| !p.is_empty());
        if let Some(p) = &parent_id { check_parent(&tx, None, &project_id, p)?; }
        let repo_path = input.repo_path.unwrap_or_default();
        if !repo_path.trim().is_empty() {
            tx.execute(
                "INSERT OR IGNORE INTO project_paths(project_id,path,created_at) VALUES(?1,?2,?3)",
                params![project_id, repo_path, ts],
            )?;
        }
        tx.execute(
            "INSERT INTO tasks (id,project_id,title,description,status,priority,kind,repo_path,branch,owner,source_harness,preferred_harness,preferred_model,session_id,acceptance,notes,claimed_by,lease_expires_at,created_at,updated_at,started_at,completed_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,'',NULL,?17,?18,?19,?20)",
            params![
                id,
                project_id,
                input.title.trim(),
                input.description.unwrap_or_default(),
                status,
                priority_or_err(input.priority)?,
                input.kind.unwrap_or_else(|| "task".into()),
                repo_path,
                input.branch.unwrap_or_default(),
                input.owner.unwrap_or_default(),
                input.source_harness.unwrap_or_else(|| harness.into()),
                input.preferred_harness.unwrap_or_default().trim().to_string(),
                input.preferred_model.unwrap_or_default().trim().to_string(),
                input.session_id.unwrap_or_default(),
                input.acceptance.unwrap_or_default(),
                input.notes.unwrap_or_default(),
                ts,
                ts,
                started_at,
                completed_at
            ],
        )?;
        if let Some(p) = &parent_id {
            tx.execute("UPDATE tasks SET parent_id=?1, position=?2 WHERE id=?3", params![p, next_child_position(&tx, p)?, id])?;
        }
        log_event(&tx, &id, "created", None, Some(&status), actor, harness, &audit_note)?;
        created_ids.push(id);
    }
    tx.commit()?;
    let mut created = Vec::with_capacity(created_ids.len());
    for id in created_ids {
        if let Some(t) = get_task(&id)? {
            created.push(t);
        }
    }
    Ok(created)
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    let trimmed = s.trim();
    if trimmed.chars().count() <= max_chars {
        trimmed.to_string()
    } else {
        let mut out: String = trimmed.chars().take(max_chars.saturating_sub(1)).collect();
        out.push('…');
        out
    }
}

pub fn get_task_plan(task_id: &str) -> SqlResult<Option<TaskPlan>> {
    let conn = open()?;
    conn.query_row(
        "SELECT task_id, content, updated_by, updated_harness, updated_at FROM task_plans WHERE task_id=?1",
        params![task_id],
        |r| Ok(TaskPlan {
            task_id: r.get(0)?,
            content: r.get(1)?,
            updated_by: r.get(2)?,
            updated_harness: r.get(3)?,
            updated_at: r.get(4)?,
        }),
    ).optional()
}

/// One saved version of a ticket's plan. A big rewrite starts a new major version (Plan 2, Plan 3);
/// a smaller correction is an amendment of the current one (Amend 1.1, 1.2). `content` is only
/// filled when a single version is read.
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PlanVersion {
    pub id: i64,
    pub task_id: String,
    pub major: i64,
    pub minor: i64,
    pub reason: String,
    pub author: String,
    pub harness: String,
    pub created_at: String,
    pub chars: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
}

/// How a plan save is filed: `New` starts Plan N+1, `Amend` adds N.k+1, `Auto` decides by how much changed.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum PlanSaveMode { Auto, Amend, New }

impl PlanSaveMode {
    pub fn parse(s: &str) -> Result<Self, String> {
        match s.trim().to_ascii_lowercase().as_str() {
            "" | "auto" => Ok(Self::Auto),
            "amend" | "amendment" | "fix" => Ok(Self::Amend),
            "new" | "version" | "new-version" | "rewrite" => Ok(Self::New),
            other => Err(format!("mode must be auto, amend or new (got {other})")),
        }
    }
}

/// Share of lines that differ between two texts (0 = same, 1 = nothing in common), by line multiset.
pub fn plan_change_share(old: &str, new: &str) -> f64 {
    let mut pool: HashMap<&str, i64> = HashMap::new();
    for l in old.lines().map(str::trim).filter(|l| !l.is_empty()) {
        *pool.entry(l).or_default() += 1;
    }
    let old_n: i64 = pool.values().sum();
    let mut kept = 0i64;
    let mut new_n = 0i64;
    for l in new.lines().map(str::trim).filter(|l| !l.is_empty()) {
        new_n += 1;
        if let Some(c) = pool.get_mut(l) {
            if *c > 0 {
                *c -= 1;
                kept += 1;
            }
        }
    }
    let total = old_n + new_n;
    if total == 0 { 0.0 } else { (total - 2 * kept) as f64 / total as f64 }
}

/// A rewrite changing more than this share of lines becomes a new plan version under `Auto`.
const NEW_VERSION_SHARE: f64 = 0.5;

/// "Plan 2" for a major version, "Amend 1.2" for an amendment.
pub fn plan_version_label(major: i64, minor: i64) -> String {
    if minor == 0 { format!("Plan {major}") } else { format!("Amend {major}.{minor}") }
}

fn row_to_plan_version(r: &Row, with_content: bool) -> SqlResult<PlanVersion> {
    Ok(PlanVersion {
        id: r.get("id")?,
        task_id: r.get("task_id")?,
        major: r.get("major")?,
        minor: r.get("minor")?,
        reason: r.get("reason")?,
        author: r.get("author")?,
        harness: r.get("harness")?,
        created_at: r.get("created_at")?,
        chars: r.get("chars")?,
        content: if with_content { Some(r.get("content")?) } else { None },
    })
}

/// Every saved version of a ticket's plan, oldest first, without their text.
pub fn list_plan_versions(task_id: &str) -> SqlResult<Vec<PlanVersion>> {
    let conn = open()?;
    let mut stmt = conn.prepare(
        "SELECT id, task_id, major, minor, reason, author, harness, created_at, length(content) AS chars
         FROM task_plan_versions WHERE task_id=?1 ORDER BY major, minor, id",
    )?;
    let rows = stmt.query_map(params![task_id], |r| row_to_plan_version(r, false))?;
    rows.collect()
}

/// One version with its text.
pub fn get_plan_version(id: i64) -> SqlResult<Option<PlanVersion>> {
    let conn = open()?;
    conn.query_row(
        "SELECT id, task_id, major, minor, reason, author, harness, created_at, length(content) AS chars, content
         FROM task_plan_versions WHERE id=?1",
        params![id],
        |r| row_to_plan_version(r, true),
    ).optional()
}

/// Replace a ticket's plan. Returns None when the ticket does not exist.
pub fn set_task_plan(task_id: &str, content: &str, actor: &str, harness: &str) -> SqlResult<Option<TaskPlan>> {
    set_task_plan_with(task_id, content, actor, harness, "", PlanSaveMode::Auto)
}

/// Replace a ticket's plan and keep the new text as a version (Plan N or Amend N.k) with the reason given.
/// An unchanged or cleared plan adds no version.
pub fn set_task_plan_with(task_id: &str, content: &str, actor: &str, harness: &str, reason: &str, mode: PlanSaveMode) -> SqlResult<Option<TaskPlan>> {
    let Some(task) = get_task(task_id)? else { return Ok(None); };
    let conn = open()?;
    let ts = now();
    let latest: Option<(i64, i64, String)> = conn.query_row(
        "SELECT major, minor, content FROM task_plan_versions WHERE task_id=?1 ORDER BY major DESC, minor DESC, id DESC LIMIT 1",
        params![task_id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    ).optional()?;
    let reason = truncate_chars(reason, 500);
    let version = if content.trim().is_empty() {
        None
    } else {
        match &latest {
            None => Some((1, 0)),
            Some((_, _, prev)) if prev == content => None,
            Some((major, minor, prev)) => {
                let new = match mode {
                    PlanSaveMode::New => true,
                    PlanSaveMode::Amend => false,
                    PlanSaveMode::Auto => plan_change_share(prev, content) > NEW_VERSION_SHARE,
                };
                Some(if new { (major + 1, 0) } else { (*major, minor + 1) })
            }
        }
    };
    if let Some((major, minor)) = version {
        conn.execute(
            "INSERT INTO task_plan_versions (task_id, major, minor, content, reason, author, harness, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![task_id, major, minor, content, reason, actor, harness, ts],
        )?;
    }
    conn.execute(
        "INSERT INTO task_plans (task_id, content, updated_by, updated_harness, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(task_id) DO UPDATE SET content=excluded.content, updated_by=excluded.updated_by,
             updated_harness=excluded.updated_harness, updated_at=excluded.updated_at",
        params![task_id, content, actor, harness, ts],
    )?;
    conn.execute("UPDATE tasks SET updated_at=?1 WHERE id=?2", params![ts, task_id])?;
    let note = match version {
        _ if content.trim().is_empty() => "plan cleared".to_string(),
        Some((major, minor)) => {
            let why = if reason.is_empty() { String::new() } else { format!(": {reason}") };
            format!("plan updated, {} ({} chars){why}", plan_version_label(major, minor), content.chars().count())
        }
        None => format!("plan updated ({} chars)", content.chars().count()),
    };
    log_event(&conn, task_id, "plan", Some(&task.status), Some(&task.status), actor, harness, &note)?;
    get_task_plan(task_id)
}

fn row_to_plan_comment(r: &Row) -> SqlResult<PlanComment> {
    Ok(PlanComment {
        id: r.get("id")?,
        task_id: r.get("task_id")?,
        quote: r.get("quote")?,
        prefix: r.get("prefix")?,
        suffix: r.get("suffix")?,
        section: r.get("section")?,
        body: r.get("body")?,
        status: r.get("status")?,
        author: r.get("author")?,
        created_at: r.get("created_at")?,
        resolved_at: r.get("resolved_at")?,
    })
}

pub fn list_plan_comments(task_id: &str) -> SqlResult<Vec<PlanComment>> {
    let conn = open()?;
    let mut stmt = conn.prepare(
        "SELECT id, task_id, quote, prefix, suffix, section, body, status, author, created_at, resolved_at
         FROM task_plan_comments WHERE task_id=?1 ORDER BY CASE WHEN status='open' THEN 0 ELSE 1 END, created_at ASC",
    )?;
    let rows = stmt.query_map(params![task_id], row_to_plan_comment)?;
    rows.collect()
}

pub fn add_plan_comment(
    task_id: &str,
    quote: &str,
    prefix: &str,
    suffix: &str,
    section: &str,
    body: &str,
    author: &str,
    harness: &str,
) -> SqlResult<Option<PlanComment>> {
    let Some(task) = get_task(task_id)? else { return Ok(None); };
    let q = quote.trim();
    let b = body.trim();
    if q.is_empty() || b.is_empty() {
        return Ok(None);
    }
    let conn = open()?;
    let ts = now();
    let id = format!("PC-{}", &uuid::Uuid::new_v4().simple().to_string()[..8].to_uppercase());
    conn.execute(
        "INSERT INTO task_plan_comments (id, task_id, quote, prefix, suffix, section, body, status, author, created_at, resolved_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'open', ?8, ?9, NULL)",
        params![id, task_id, q, prefix, suffix, section.trim(), b, author, ts],
    )?;
    conn.execute("UPDATE tasks SET updated_at=?1 WHERE id=?2", params![ts, task_id])?;
    let preview = truncate_chars(b, 80);
    let _ = log_event(&conn, task_id, "note", Some(&task.status), Some(&task.status), author, harness, &format!("plan comment: {preview}"));
    conn.query_row(
        "SELECT id, task_id, quote, prefix, suffix, section, body, status, author, created_at, resolved_at FROM task_plan_comments WHERE id=?1",
        params![id],
        row_to_plan_comment,
    ).optional()
}

pub fn set_plan_comment_status(comment_id: &str, status: &str, actor: &str, harness: &str) -> SqlResult<Option<PlanComment>> {
    let norm = if status.eq_ignore_ascii_case("resolved") { "resolved" } else { "open" };
    let conn = open()?;
    let existing: Option<PlanComment> = conn.query_row(
        "SELECT id, task_id, quote, prefix, suffix, section, body, status, author, created_at, resolved_at FROM task_plan_comments WHERE id=?1",
        params![comment_id],
        row_to_plan_comment,
    ).optional()?;
    let Some(c) = existing else { return Ok(None); };
    let ts = now();
    let resolved_at = if norm == "resolved" { Some(ts.clone()) } else { None };
    conn.execute(
        "UPDATE task_plan_comments SET status=?1, resolved_at=?2 WHERE id=?3",
        params![norm, resolved_at, comment_id],
    )?;
    conn.execute("UPDATE tasks SET updated_at=?1 WHERE id=?2", params![ts, c.task_id])?;
    let _ = log_event(&conn, &c.task_id, "note", None, None, actor, harness, &format!("plan comment {comment_id} marked {norm}"));
    conn.query_row(
        "SELECT id, task_id, quote, prefix, suffix, section, body, status, author, created_at, resolved_at FROM task_plan_comments WHERE id=?1",
        params![comment_id],
        row_to_plan_comment,
    ).optional()
}

pub fn resolve_all_plan_comments(task_id: &str, actor: &str, harness: &str) -> SqlResult<usize> {
    let conn = open()?;
    let ts = now();
    let n = conn.execute(
        "UPDATE task_plan_comments SET status='resolved', resolved_at=?1 WHERE task_id=?2 AND status='open'",
        params![ts, task_id],
    )?;
    if n > 0 {
        conn.execute("UPDATE tasks SET updated_at=?1 WHERE id=?2", params![ts, task_id])?;
        let _ = log_event(&conn, task_id, "note", None, None, actor, harness, &format!("resolved {n} plan comment(s)"));
    }
    Ok(n)
}

pub fn delete_plan_comment(comment_id: &str) -> SqlResult<bool> {
    let conn = open()?;
    let task_id: Option<String> = conn.query_row(
        "SELECT task_id FROM task_plan_comments WHERE id=?1",
        params![comment_id],
        |r| r.get(0),
    ).optional()?;
    let n = conn.execute("DELETE FROM task_plan_comments WHERE id=?1", params![comment_id])?;
    if n > 0 {
        if let Some(tid) = task_id {
            let _ = conn.execute("UPDATE tasks SET updated_at=?1 WHERE id=?2", params![now(), tid]);
        }
    }
    Ok(n > 0)
}


/// Stored step status for raw input (a few synonyms accepted), or None if unknown.
pub fn normalize_step_status(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "todo" | "to do" | "open" | "pending" | "" => Some("todo"),
        "doing" | "in_progress" | "in-progress" | "active" | "start" | "started" => Some("doing"),
        "done" | "complete" | "completed" | "finished" => Some("done"),
        "skipped" | "skip" | "cancelled" | "canceled" => Some("skipped"),
        _ => None,
    }
}

const STEP_COLS: &str = "id, task_id, title, status, position, harness, note, created_at, updated_at, done_at";

fn row_to_step(r: &Row) -> SqlResult<TaskStep> {
    Ok(TaskStep {
        id: r.get("id")?,
        task_id: r.get("task_id")?,
        title: r.get("title")?,
        status: r.get("status")?,
        position: r.get("position")?,
        harness: r.get("harness")?,
        note: r.get("note")?,
        created_at: r.get("created_at")?,
        updated_at: r.get("updated_at")?,
        done_at: r.get("done_at")?,
    })
}

fn get_step(conn: &Connection, step_id: &str) -> SqlResult<Option<TaskStep>> {
    conn.query_row(&format!("SELECT {STEP_COLS} FROM task_steps WHERE id=?1"), params![step_id], row_to_step).optional()
}

pub fn list_task_steps(task_id: &str) -> SqlResult<Vec<TaskStep>> {
    let conn = open()?;
    let mut stmt = conn.prepare(&format!("SELECT {STEP_COLS} FROM task_steps WHERE task_id=?1 ORDER BY position, created_at"))?;
    let rows = stmt.query_map(params![task_id], row_to_step)?;
    rows.collect()
}

/// Appends a step to the ticket's flow. None when the ticket does not exist or the title is blank.
pub fn add_task_step(task_id: &str, title: &str, step_harness: &str, actor: &str, harness: &str) -> SqlResult<Option<TaskStep>> {
    let Some(task) = get_task(task_id)? else { return Ok(None); };
    let title = title.trim();
    if title.is_empty() { return Ok(None); }
    let conn = open()?;
    let ts = now();
    let id = format!("ST-{}", &uuid::Uuid::new_v4().simple().to_string()[..8].to_uppercase());
    let position: i64 = conn.query_row("SELECT COALESCE(MAX(position)+1, 0) FROM task_steps WHERE task_id=?1", params![task_id], |r| r.get(0))?;
    conn.execute(
        "INSERT INTO task_steps (id, task_id, title, status, position, harness, note, created_at, updated_at, done_at) VALUES (?1, ?2, ?3, 'todo', ?4, ?5, '', ?6, ?6, NULL)",
        params![id, task_id, truncate_chars(title, 300), position, step_harness.trim(), ts],
    )?;
    conn.execute("UPDATE tasks SET updated_at=?1 WHERE id=?2", params![ts, task_id])?;
    let _ = log_event(&conn, task_id, "updated", Some(&task.status), Some(&task.status), actor, harness, &format!("step added: {}", truncate_chars(title, 80)));
    get_step(&conn, &id)
}

pub fn update_task_step(step_id: &str, patch: StepPatch, actor: &str, harness: &str) -> SqlResult<Option<TaskStep>> {
    let conn = open()?;
    let Some(cur) = get_step(&conn, step_id)? else { return Ok(None); };
    let title = patch.title.map(|t| truncate_chars(t.trim(), 300)).filter(|t| !t.is_empty()).unwrap_or(cur.title.clone());
    let status = match patch.status {
        Some(s) => normalize_step_status(&s).ok_or_else(|| rule_err(format!("unknown step status {s:?} (use todo, doing, done or skipped)")))?.to_string(),
        None => cur.status.clone(),
    };
    let step_harness = patch.harness.map(|h| h.trim().to_string()).unwrap_or(cur.harness.clone());
    let note = patch.note.unwrap_or(cur.note.clone());
    let ts = now();
    let done_at = if status == "done" { cur.done_at.clone().or(Some(ts.clone())) } else { None };
    conn.execute(
        "UPDATE task_steps SET title=?1, status=?2, harness=?3, note=?4, updated_at=?5, done_at=?6 WHERE id=?7",
        params![title, status, step_harness, note, ts, done_at, step_id],
    )?;
    conn.execute("UPDATE tasks SET updated_at=?1 WHERE id=?2", params![ts, cur.task_id])?;
    if status != cur.status {
        let _ = log_event(&conn, &cur.task_id, "updated", None, None, actor, harness, &format!("step {status}: {}", truncate_chars(&title, 80)));
    }
    get_step(&conn, step_id)
}

pub fn delete_task_step(step_id: &str) -> SqlResult<bool> {
    let conn = open()?;
    let Some(cur) = get_step(&conn, step_id)? else { return Ok(false); };
    conn.execute("DELETE FROM task_steps WHERE id=?1", params![step_id])?;
    conn.execute("UPDATE tasks SET updated_at=?1 WHERE id=?2", params![now(), cur.task_id])?;
    Ok(true)
}

/// Saves the order of a ticket's steps. Unknown ids are ignored; steps left out keep their order after the listed ones.
pub fn reorder_task_steps(task_id: &str, ordered_ids: &[String]) -> SqlResult<Vec<TaskStep>> {
    let mut conn = open()?;
    let tx = conn.transaction()?;
    let existing: Vec<String> = {
        let mut stmt = tx.prepare("SELECT id FROM task_steps WHERE task_id=?1 ORDER BY position, created_at")?;
        let rows = stmt.query_map(params![task_id], |r| r.get::<_, String>(0))?;
        rows.collect::<SqlResult<Vec<_>>>()?
    };
    let mut order: Vec<String> = ordered_ids.iter().filter(|id| existing.contains(id)).cloned().collect();
    order.dedup();
    for id in &existing { if !order.contains(id) { order.push(id.clone()); } }
    for (i, id) in order.iter().enumerate() {
        tx.execute("UPDATE task_steps SET position=?1 WHERE id=?2", params![i as i64, id])?;
    }
    tx.execute("UPDATE tasks SET updated_at=?1 WHERE id=?2", params![now(), task_id])?;
    tx.commit()?;
    list_task_steps(task_id)
}

pub fn get_priority_board() -> SqlResult<PriorityBoardData> {
    let conn = open()?;
    priority_board_from(&conn)
}

fn priority_board_from(conn: &Connection) -> SqlResult<PriorityBoardData> {
    let mut g_stmt = conn.prepare(
        "SELECT id, title, color, position, created_at, updated_at
         FROM priority_goals ORDER BY position ASC, created_at ASC",
    )?;
    let goals = g_stmt
        .query_map([], |r| {
            Ok(PriorityGoal {
                id: r.get(0)?,
                title: r.get(1)?,
                color: r.get(2)?,
                position: r.get(3)?,
                created_at: r.get(4)?,
                updated_at: r.get(5)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut i_stmt = conn.prepare(
        "SELECT id, kind, task_id, title, note, goal_id, position, completed, created_at, updated_at
         FROM priority_items ORDER BY completed ASC, position ASC, created_at ASC",
    )?;
    let items = i_stmt
        .query_map([], |r| {
            Ok(PriorityItem {
                id: r.get(0)?,
                kind: r.get(1)?,
                task_id: r.get(2)?,
                title: r.get(3)?,
                note: r.get(4)?,
                goal_id: r.get(5)?,
                position: r.get(6)?,
                completed: r.get::<_, i64>(7)? != 0,
                created_at: r.get(8)?,
                updated_at: r.get(9)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(PriorityBoardData { goals, items })
}

pub fn add_priority_goal(title: &str, color: Option<&str>) -> SqlResult<PriorityGoal> {
    let conn = open()?;
    add_priority_goal_in(&conn, title, color)
}

fn add_priority_goal_in(conn: &Connection, title: &str, color: Option<&str>) -> SqlResult<PriorityGoal> {
    let trimmed = title.trim();
    let ts = now();
    let id = format!("GOL-{}", &uuid::Uuid::new_v4().simple().to_string()[..8].to_uppercase());
    let max_pos: i64 = conn
        .query_row("SELECT COALESCE(MAX(position), 0) FROM priority_goals", [], |r| r.get(0))
        .unwrap_or(0);
    let col = color.map(str::trim).filter(|c| !c.is_empty()).unwrap_or("#EA6A35");
    conn.execute(
        "INSERT INTO priority_goals (id, title, color, position, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
        params![id, trimmed, col, max_pos + 1, ts],
    )?;
    Ok(PriorityGoal {
        id,
        title: trimmed.to_string(),
        color: col.to_string(),
        position: max_pos + 1,
        created_at: ts.clone(),
        updated_at: ts,
    })
}

pub fn delete_priority_goal(id: &str) -> SqlResult<bool> {
    let conn = open()?;
    let n = conn.execute("DELETE FROM priority_goals WHERE id=?1", params![id])?;
    Ok(n > 0)
}

pub fn add_priority_item(
    kind: &str,
    task_id: Option<&str>,
    title: &str,
    note: Option<&str>,
    goal_id: Option<&str>,
    to_top: bool,
) -> SqlResult<PriorityItem> {
    let conn = open()?;
    add_priority_item_in(&conn, kind, task_id, title, note, goal_id, to_top)
}

fn add_priority_item_in(
    conn: &Connection,
    kind: &str,
    task_id: Option<&str>,
    title: &str,
    note: Option<&str>,
    goal_id: Option<&str>,
    to_top: bool,
) -> SqlResult<PriorityItem> {
    let clean_task = task_id.map(str::trim).filter(|s| !s.is_empty());
    let clean_goal = goal_id.map(str::trim).filter(|s| !s.is_empty());
    let clean_note = note.unwrap_or("").trim();
    let clean_kind = if clean_task.is_some() || kind == "ticket" { "ticket" } else { "freeform" };
    let ts = now();

    // If this ticket is already pinned, return/uncomplete it cleanly instead of duplicating.
    if let Some(tid) = clean_task {
        let existing: Option<String> = conn
            .query_row("SELECT id FROM priority_items WHERE task_id=?1 LIMIT 1", params![tid], |r| r.get(0))
            .optional()?;
        if let Some(eid) = existing {
            if to_top {
                let min_pos: i64 = conn
                    .query_row("SELECT COALESCE(MIN(position), 1) FROM priority_items WHERE completed=0", [], |r| r.get(0))
                    .unwrap_or(1);
                conn.execute(
                    "UPDATE priority_items SET completed=0, position=?1, updated_at=?2 WHERE id=?3",
                    params![min_pos - 1, ts, eid],
                )?;
            } else {
                conn.execute("UPDATE priority_items SET completed=0, updated_at=?1 WHERE id=?2", params![ts, eid])?;
            }
            return conn.query_row(
                "SELECT id, kind, task_id, title, note, goal_id, position, completed, created_at, updated_at FROM priority_items WHERE id=?1",
                params![eid],
                |r| {
                    Ok(PriorityItem {
                        id: r.get(0)?,
                        kind: r.get(1)?,
                        task_id: r.get(2)?,
                        title: r.get(3)?,
                        note: r.get(4)?,
                        goal_id: r.get(5)?,
                        position: r.get(6)?,
                        completed: r.get::<_, i64>(7)? != 0,
                        created_at: r.get(8)?,
                        updated_at: r.get(9)?,
                    })
                },
            );
        }
    }

    let resolved_title = if !title.trim().is_empty() {
        title.trim().to_string()
    } else if let Some(tid) = clean_task {
        conn.query_row("SELECT title FROM tasks WHERE id=?1", params![tid], |r| r.get::<_, String>(0))
            .unwrap_or_else(|_| tid.to_string())
    } else {
        "Untitled priority".to_string()
    };

    let pos: i64 = if to_top {
        let min_pos: i64 = conn
            .query_row("SELECT COALESCE(MIN(position), 1) FROM priority_items WHERE completed=0", [], |r| r.get(0))
            .unwrap_or(1);
        min_pos - 1
    } else {
        let max_pos: i64 = conn
            .query_row("SELECT COALESCE(MAX(position), 0) FROM priority_items WHERE completed=0", [], |r| r.get(0))
            .unwrap_or(0);
        max_pos + 1
    };

    let id = format!("PRI-{}", &uuid::Uuid::new_v4().simple().to_string()[..8].to_uppercase());
    conn.execute(
        "INSERT INTO priority_items (id, kind, task_id, title, note, goal_id, position, completed, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8, ?8)",
        params![id, clean_kind, clean_task, resolved_title, clean_note, clean_goal, pos, ts],
    )?;
    Ok(PriorityItem {
        id,
        kind: clean_kind.to_string(),
        task_id: clean_task.map(str::to_string),
        title: resolved_title,
        note: clean_note.to_string(),
        goal_id: clean_goal.map(str::to_string),
        position: pos,
        completed: false,
        created_at: ts.clone(),
        updated_at: ts,
    })
}

pub fn update_priority_item(
    id: &str,
    title: Option<&str>,
    note: Option<&str>,
    goal_id: Option<&str>,
    completed: Option<bool>,
) -> SqlResult<Option<PriorityItem>> {
    let conn = open()?;
    let ts = now();
    if let Some(t) = title {
        conn.execute("UPDATE priority_items SET title=?1, updated_at=?2 WHERE id=?3", params![t.trim(), ts, id])?;
    }
    if let Some(n) = note {
        conn.execute("UPDATE priority_items SET note=?1, updated_at=?2 WHERE id=?3", params![n.trim(), ts, id])?;
    }
    if let Some(g) = goal_id {
        let clean = Some(g.trim()).filter(|s| !s.is_empty());
        conn.execute("UPDATE priority_items SET goal_id=?1, updated_at=?2 WHERE id=?3", params![clean, ts, id])?;
    }
    if let Some(c) = completed {
        conn.execute("UPDATE priority_items SET completed=?1, updated_at=?2 WHERE id=?3", params![if c { 1 } else { 0 }, ts, id])?;
    }
    conn.query_row(
        "SELECT id, kind, task_id, title, note, goal_id, position, completed, created_at, updated_at FROM priority_items WHERE id=?1",
        params![id],
        |r| {
            Ok(PriorityItem {
                id: r.get(0)?,
                kind: r.get(1)?,
                task_id: r.get(2)?,
                title: r.get(3)?,
                note: r.get(4)?,
                goal_id: r.get(5)?,
                position: r.get(6)?,
                completed: r.get::<_, i64>(7)? != 0,
                created_at: r.get(8)?,
                updated_at: r.get(9)?,
            })
        },
    )
    .optional()
}

pub fn reorder_priority_items(ordered_ids: &[String]) -> SqlResult<Vec<PriorityItem>> {
    let mut conn = open()?;
    reorder_priority_items_in(&mut conn, ordered_ids)?;
    Ok(priority_board_from(&conn)?.items)
}

fn reorder_priority_items_in(conn: &mut Connection, ordered_ids: &[String]) -> SqlResult<()> {
    let ts = now();
    let tx = conn.transaction()?;
    for (idx, item_id) in ordered_ids.iter().enumerate() {
        tx.execute(
            "UPDATE priority_items SET position=?1, updated_at=?2 WHERE id=?3",
            params![(idx as i64) + 1, ts, item_id],
        )?;
    }
    tx.commit()
}

pub fn delete_priority_item(id: &str) -> SqlResult<bool> {
    let conn = open()?;
    let n = conn.execute("DELETE FROM priority_items WHERE id=?1", params![id])?;
    Ok(n > 0)
}

pub fn clear_completed_priority_items() -> SqlResult<usize> {
    let conn = open()?;
    let n = conn.execute("DELETE FROM priority_items WHERE completed=1", [])?;
    Ok(n)
}

pub fn add_task_note(id: &str, note: &str, append: bool, actor: &str, harness: &str) -> SqlResult<Option<Task>> {
    let Some(existing) = get_task(id)? else { return Ok(None); };
    let trimmed = note.trim();
    if trimmed.is_empty() {
        return Ok(Some(existing));
    }
    let conn = open()?;
    let ts = now();
    let entry = if trimmed.starts_with('[') && trimmed.contains("] ") {
        trimmed.to_string()
    } else {
        format!("[{ts}] {trimmed}")
    };
    let new_notes = if append {
        if existing.notes.trim().is_empty() {
            entry
        } else {
            format!("{}\n{}", existing.notes.trim_end(), entry)
        }
    } else {
        trimmed.to_string()
    };
    conn.execute(
        "UPDATE tasks SET notes=?1, updated_at=?2 WHERE id=?3",
        params![new_notes, ts, id],
    )?;
    log_event(
        &conn,
        id,
        "note",
        Some(&existing.status),
        Some(&existing.status),
        actor,
        harness,
        &truncate_chars(trimmed, 1000),
    )?;
    Ok(get_task(id)?)
}

pub fn update_task(id: &str, patch: TaskPatch, actor: &str, harness: &str) -> SqlResult<Option<Task>> {
    let Some(existing) = get_task(id)? else { return Ok(None); };
    let conn = open()?;
    let ts = now();
    let project_id = patch.project_id.filter(|s| !s.trim().is_empty()).unwrap_or(existing.project_id.clone());
    let status = normalize_status_for_project(&conn, &project_id, &patch.status.unwrap_or_else(|| existing.status.clone()))?;
    let from_status = existing.status.clone();
    let title = patch.title.unwrap_or_else(|| existing.title.clone());
    let description = patch.description.unwrap_or_else(|| existing.description.clone());
    let priority = match patch.priority { Some(p) => priority_or_err(Some(p))?, None => existing.priority.clone() };
    let kind = patch.kind.unwrap_or_else(|| existing.kind.clone());
    let branch = patch.branch.unwrap_or_else(|| existing.branch.clone());
    let owner = patch.owner.unwrap_or_else(|| existing.owner.clone());
    let source_harness = patch.source_harness.unwrap_or_else(|| existing.source_harness.clone());
    let preferred_harness = patch.preferred_harness.map(|s| s.trim().to_string()).unwrap_or_else(|| existing.preferred_harness.clone());
    let preferred_model = patch.preferred_model.map(|s| s.trim().to_string()).unwrap_or_else(|| existing.preferred_model.clone());
    let session_id = patch.session_id.unwrap_or_else(|| existing.session_id.clone());
    let acceptance = patch.acceptance.unwrap_or_else(|| existing.acceptance.clone());
    let notes = patch.notes.unwrap_or_else(|| existing.notes.clone());
    let claimed_by = patch.claimed_by.unwrap_or_else(|| existing.claimed_by.clone());
    let lease_expires_at = match patch.lease_expires_at {
        Some(v) => v,
        None => existing.lease_expires_at.clone(),
    };
    let repo_path = patch.repo_path.unwrap_or_else(|| existing.repo_path.clone());

    let mut changes: Vec<String> = vec![];
    if project_id != existing.project_id { changes.push("moved project".to_string()); }
    if title != existing.title { changes.push("title updated".to_string()); }
    if description != existing.description { changes.push("description updated".to_string()); }
    if priority != existing.priority { changes.push(format!("priority: {} -> {}", existing.priority, priority)); }
    if kind != existing.kind { changes.push(format!("kind: {} -> {}", existing.kind, kind)); }
    if repo_path != existing.repo_path { changes.push("repo path updated".to_string()); }
    if branch != existing.branch {
        if branch.trim().is_empty() {
            changes.push("branch cleared".to_string());
        } else {
            changes.push(format!("branch: {}", truncate_chars(&branch, 80)));
        }
    }
    if owner != existing.owner { changes.push(format!("owner: {}", if owner.trim().is_empty() { "unassigned" } else { owner.trim() })); }
    if source_harness != existing.source_harness { changes.push(format!("harness: {}", source_harness.trim())); }
    if preferred_harness != existing.preferred_harness || preferred_model != existing.preferred_model {
        let target = if preferred_harness.is_empty() {
            "auto".to_string()
        } else if preferred_model.is_empty() {
            preferred_harness.clone()
        } else {
            format!("{preferred_harness} ({preferred_model})")
        };
        changes.push(format!("assigned agent: {target}"));
    }
    if session_id != existing.session_id { changes.push("session updated".to_string()); }
    if acceptance != existing.acceptance { changes.push("acceptance updated".to_string()); }
    if claimed_by != existing.claimed_by {
        changes.push(format!("claimed by: {}", if claimed_by.trim().is_empty() { "unassigned" } else { claimed_by.trim() }));
    }
    let lease_changed = lease_expires_at != existing.lease_expires_at;
    let notes_changed = notes != existing.notes;
    let appended_note = if notes_changed {
        let old_trim = existing.notes.trim_end();
        if old_trim.is_empty() {
            Some(notes.trim().to_string())
        } else if let Some(rest) = notes.strip_prefix(old_trim) {
            let trimmed_rest = rest.trim();
            if !trimmed_rest.is_empty() {
                Some(trimmed_rest.to_string())
            } else {
                None
            }
        } else {
            None
        }
    } else {
        None
    };

    if from_status == status && changes.is_empty() && !notes_changed && !lease_changed {
        return Ok(Some(existing));
    }

    let started_at = if status == "in_progress" && existing.started_at.is_none() { Some(ts.clone()) } else { existing.started_at.clone() };
    let is_done = project_statuses(&conn,&project_id)?.iter().any(|x|x.key==status && x.is_done);
    let completed_at = if is_done { Some(ts.clone()) } else { None };
    if existing.archived_at.is_some() && from_status != status {
        // Reopened (or moved between finished columns): back on the board.
        let still_terminal = project_statuses(&conn, &project_id)?.iter().any(|x| x.key == status && (x.is_done || x.is_cancelled));
        if !still_terminal {
            conn.execute("UPDATE tasks SET archived_at=NULL WHERE id=?1", params![id])?;
        }
    }
    if !repo_path.trim().is_empty() {
        conn.execute("INSERT OR IGNORE INTO project_paths(project_id,path,created_at) VALUES(?1,?2,?3)", params![project_id, repo_path, ts])?;
    }
    if project_id != existing.project_id {
        // Parent and children must share a project: the ticket leaves its old parent,
        // and its whole subtree (stories, subtasks) moves with it, links intact.
        conn.execute("UPDATE tasks SET parent_id=NULL WHERE id=?1", params![id])?;
        move_subtree_project(&conn, id, &project_id, &ts, actor, harness)?;
    }
    let board_position = if from_status != status || project_id != existing.project_id { 0 } else { existing.board_position };
    conn.execute(
        "UPDATE tasks SET project_id=?1,title=?2,description=?3,status=?4,priority=?5,kind=?6,repo_path=?7,branch=?8,owner=?9,source_harness=?10,preferred_harness=?11,preferred_model=?12,session_id=?13,acceptance=?14,notes=?15,claimed_by=?16,lease_expires_at=?17,updated_at=?18,started_at=?19,completed_at=?20,board_position=?21 WHERE id=?22",
        params![
            project_id,
            title,
            description,
            status,
            priority,
            kind,
            repo_path,
            branch,
            owner,
            source_harness,
            preferred_harness,
            preferred_model,
            session_id,
            acceptance,
            notes,
            claimed_by,
            lease_expires_at,
            ts,
            started_at,
            completed_at,
            board_position,
            id
        ],
    )?;
    if from_status != status {
        if notes_changed {
            changes.push("notes updated".to_string());
        }
        let summary = truncate_chars(&changes.join(" · "), 500);
        log_event(&conn, id, "status_changed", Some(&from_status), Some(&status), actor, harness, &summary)?;
    } else if notes_changed && changes.is_empty() {
        if let Some(added) = appended_note {
            log_event(&conn, id, "note", Some(&from_status), Some(&status), actor, harness, &truncate_chars(&added, 1000))?;
        } else {
            log_event(&conn, id, "updated", Some(&from_status), Some(&status), actor, harness, "notes updated")?;
        }
    } else {
        if notes_changed {
            changes.push("notes updated".to_string());
        }
        if changes.is_empty() && lease_changed {
            changes.push("lease updated".to_string());
        }
        let summary = truncate_chars(&changes.join(" · "), 500);
        log_event(&conn, id, "updated", Some(&from_status), Some(&status), actor, harness, &summary)?;
    }
    Ok(get_task(id)?)
}

/// Send finished tickets to Archive (`archived = true`) or bring them back to the
/// board (`false`). Only tickets in a done or cancelled status are archived;
/// nothing is deleted and every change is logged. Returns how many changed.
pub fn set_tasks_archived(ids: &[String], archived: bool, actor: &str, harness: &str) -> SqlResult<usize> {
    let mut conn = open()?;
    let tx = conn.transaction()?;
    let ts = now();
    let mut changed = 0;
    for id in ids {
        let row: Option<(String, Option<String>, i64)> = tx
            .query_row(
                "SELECT t.status, t.archived_at, COALESCE(s.is_done,0) + COALESCE(s.is_cancelled,0) \
                 FROM tasks t LEFT JOIN project_statuses s ON s.project_id=t.project_id AND s.key=t.status WHERE t.id=?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        let Some((status, archived_at, terminal)) = row else { continue };
        if archived {
            if archived_at.is_some() || terminal == 0 { continue; }
            tx.execute("UPDATE tasks SET archived_at=?1 WHERE id=?2", params![ts, id])?;
            log_event(&tx, id, "archived", Some(&status), Some(&status), actor, harness, "sent to Archive")?;
        } else {
            if archived_at.is_none() { continue; }
            tx.execute("UPDATE tasks SET archived_at=NULL WHERE id=?1", params![id])?;
            log_event(&tx, id, "unarchived", Some(&status), Some(&status), actor, harness, "restored to the board")?;
        }
        changed += 1;
    }
    tx.commit()?;
    Ok(changed)
}

/// Deleting a ticket moves it to the Trash: every row it owns is saved, then removed from the board.
/// Restore it with `restore_from_trash`; only `purge_trash` deletes for good.
pub fn delete_task(id: &str) -> SqlResult<bool> {
    delete_task_by(id, "user")
}

pub fn delete_task_by(id: &str, actor: &str) -> SqlResult<bool> {
    let mut conn = open()?;
    let tx = conn.transaction()?;
    let Some(task) = tx.query_row("SELECT project_id, title, status FROM tasks WHERE id=?1", params![id], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
    }).optional()? else { return Ok(false) };
    let mut tables = serde_json::Map::new();
    for (table, col) in TRASH_TABLES {
        tables.insert((*table).to_string(), serde_json::Value::Array(trash_rows(&tx, table, col, id)?));
    }
    let children: Vec<String> = {
        let mut stmt = tx.prepare("SELECT id FROM tasks WHERE parent_id=?1")?;
        let rows = stmt.query_map(params![id], |r| r.get::<_, String>(0))?;
        rows.collect::<SqlResult<_>>()?
    };
    let snapshot = serde_json::json!({ "tables": tables, "children": children });
    tx.execute(
        "INSERT OR REPLACE INTO task_trash(task_id, project_id, title, status, deleted_at, deleted_by, snapshot) VALUES(?1,?2,?3,?4,?5,?6,?7)",
        params![id, task.0, task.1, task.2, now(), actor, snapshot.to_string()],
    )?;
    // Never delete children silently: they become top-level tickets (and get their parent back on restore).
    tx.execute("UPDATE tasks SET parent_id=NULL WHERE parent_id=?1", params![id])?;
    tx.execute("DELETE FROM tasks WHERE id = ?1", params![id])?;
    tx.commit()?;
    // Screenshot rows were saved above; their files move to the trash folder beside them.
    let from = crate::screens::task_dir(id);
    if from.exists() {
        let to = crate::screens::trash_dir(id);
        if let Some(parent) = to.parent() { let _ = fs::create_dir_all(parent); }
        let _ = fs::remove_dir_all(&to);
        let _ = fs::rename(&from, &to);
    }
    Ok(true)
}

/// Tables holding a ticket's rows and the column naming the ticket, in insert order (tasks first).
const TRASH_TABLES: &[(&str, &str)] = &[
    ("tasks", "id"),
    ("task_events", "task_id"),
    ("task_approvals", "task_id"),
    ("task_plans", "task_id"),
    ("task_plan_comments", "task_id"),
    ("task_plan_versions", "task_id"),
    ("task_steps", "task_id"),
    ("task_screens", "task_id"),
    ("priority_items", "task_id"),
];

fn trash_rows(conn: &Connection, table: &str, col: &str, id: &str) -> SqlResult<Vec<serde_json::Value>> {
    use rusqlite::types::Value as Sql;
    let mut stmt = conn.prepare(&format!("SELECT * FROM {table} WHERE {col}=?1"))?;
    let names: Vec<String> = stmt.column_names().iter().map(|s| s.to_string()).collect();
    let rows = stmt.query_map(params![id], |r| {
        let mut m = serde_json::Map::new();
        for (i, n) in names.iter().enumerate() {
            let v = match r.get::<_, Sql>(i)? {
                Sql::Null => serde_json::Value::Null,
                Sql::Integer(n) => serde_json::json!(n),
                Sql::Real(f) => serde_json::json!(f),
                Sql::Text(t) => serde_json::Value::String(t),
                Sql::Blob(b) => serde_json::json!({ "$blob": b }),
            };
            m.insert(n.clone(), v);
        }
        Ok(serde_json::Value::Object(m))
    })?;
    rows.collect()
}

fn json_to_sql(v: &serde_json::Value) -> rusqlite::types::Value {
    use rusqlite::types::Value as Sql;
    match v {
        serde_json::Value::Null => Sql::Null,
        serde_json::Value::Bool(b) => Sql::Integer(*b as i64),
        serde_json::Value::Number(n) => n.as_i64().map(Sql::Integer).unwrap_or_else(|| Sql::Real(n.as_f64().unwrap_or(0.0))),
        serde_json::Value::String(s) => Sql::Text(s.clone()),
        serde_json::Value::Object(o) => match o.get("$blob").and_then(|b| b.as_array()) {
            Some(bytes) => Sql::Blob(bytes.iter().map(|x| x.as_u64().unwrap_or(0) as u8).collect()),
            None => Sql::Text(v.to_string()),
        },
        serde_json::Value::Array(_) => Sql::Text(v.to_string()),
    }
}

/// A ticket in the Trash, as listed (its saved rows stay in the database).
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TrashItem {
    pub task_id: String,
    pub project_id: String,
    pub title: String,
    pub status: String,
    pub deleted_at: String,
    pub deleted_by: String,
}

/// Tickets in the Trash, newest first; `project_id` None or "all" lists every board.
pub fn list_trash(project_id: Option<String>) -> SqlResult<Vec<TrashItem>> {
    let conn = open()?;
    let pid = project_id.filter(|p| !p.is_empty() && p != "all");
    let mut stmt = conn.prepare(
        "SELECT task_id, project_id, title, status, deleted_at, deleted_by FROM task_trash \
         WHERE (?1 IS NULL OR project_id = ?1) ORDER BY deleted_at DESC",
    )?;
    let rows = stmt.query_map(params![pid], |r| Ok(TrashItem {
        task_id: r.get(0)?,
        project_id: r.get(1)?,
        title: r.get(2)?,
        status: r.get(3)?,
        deleted_at: r.get(4)?,
        deleted_by: r.get(5)?,
    }))?;
    rows.collect()
}

/// Puts a ticket from the Trash back on its board with all its rows; children whose parent was
/// cleared on delete (and still have none) get it back. Ok(None) when it is not in the Trash.
pub fn restore_from_trash(id: &str, actor: &str, harness: &str) -> SqlResult<Option<Task>> {
    let mut conn = open()?;
    let tx = conn.transaction()?;
    let Some(raw) = tx.query_row("SELECT snapshot FROM task_trash WHERE task_id=?1", params![id], |r| r.get::<_, String>(0)).optional()? else {
        return Ok(None);
    };
    let exists: i64 = tx.query_row("SELECT COUNT(*) FROM tasks WHERE id=?1", params![id], |r| r.get(0))?;
    if exists > 0 {
        return Err(rusqlite::Error::InvalidParameterName(format!("{id} is already on a board")));
    }
    let snap: serde_json::Value = serde_json::from_str(&raw).map_err(|e| rusqlite::Error::InvalidParameterName(format!("broken trash entry: {e}")))?;
    for (table, _) in TRASH_TABLES {
        let Some(rows) = snap["tables"][*table].as_array() else { continue };
        let cols: Vec<String> = {
            let mut stmt = tx.prepare(&format!("SELECT name FROM pragma_table_info('{table}')"))?;
            let r = stmt.query_map([], |r| r.get::<_, String>(0))?;
            r.collect::<SqlResult<_>>()?
        };
        for row in rows {
            let Some(obj) = row.as_object() else { continue };
            let mut names = vec![];
            let mut vals = vec![];
            for c in &cols {
                let Some(v) = obj.get(c) else { continue };
                let mut v = json_to_sql(v);
                // A parent epic or priority goal deleted since then: keep the ticket, drop the link.
                if (*table == "tasks" && c == "parent_id") || (*table == "priority_items" && c == "goal_id") {
                    if let rusqlite::types::Value::Text(ref t) = v {
                        let (other, key) = if *table == "tasks" { ("tasks", "id") } else { ("priority_goals", "id") };
                        let n: i64 = tx.query_row(&format!("SELECT COUNT(*) FROM {other} WHERE {key}=?1"), params![t], |r| r.get(0))?;
                        if n == 0 { v = rusqlite::types::Value::Null; }
                    }
                }
                names.push(c.clone());
                vals.push(v);
            }
            if names.is_empty() { continue; }
            let marks = (1..=names.len()).map(|i| format!("?{i}")).collect::<Vec<_>>().join(",");
            tx.execute(&format!("INSERT INTO {table} ({}) VALUES ({marks})", names.join(",")), rusqlite::params_from_iter(vals))?;
        }
    }
    if let Some(children) = snap["children"].as_array() {
        for c in children.iter().filter_map(|c| c.as_str()) {
            tx.execute("UPDATE tasks SET parent_id=?1 WHERE id=?2 AND parent_id IS NULL", params![id, c])?;
        }
    }
    let status: String = tx.query_row("SELECT status FROM tasks WHERE id=?1", params![id], |r| r.get(0))?;
    tx.execute("DELETE FROM task_trash WHERE task_id=?1", params![id])?;
    tx.execute(
        "INSERT INTO task_events(task_id,event_type,from_status,to_status,actor,harness,note,created_at) VALUES(?1,'updated',?2,?2,?3,?4,'restored from Trash',?5)",
        params![id, status, actor, harness, now()],
    )?;
    tx.commit()?;
    let from = crate::screens::trash_dir(id);
    if from.exists() {
        let to = crate::screens::task_dir(id);
        if !to.exists() { let _ = fs::rename(&from, &to); }
    }
    get_task(id)
}

/// Deletes for good: one ticket from the Trash (`Some(id)`), or the whole Trash of a board / all boards.
/// Returns how many tickets were removed. The UI asks for confirmation first.
pub fn purge_trash(id: Option<&str>, project_id: Option<String>) -> SqlResult<usize> {
    let ids: Vec<String> = match id {
        Some(one) => vec![one.to_string()],
        None => list_trash(project_id)?.into_iter().map(|t| t.task_id).collect(),
    };
    let conn = open()?;
    let mut n = 0;
    for tid in ids {
        n += conn.execute("DELETE FROM task_trash WHERE task_id=?1", params![tid])?;
        let _ = fs::remove_dir_all(crate::screens::trash_dir(&tid));
    }
    Ok(n)
}

/// What a merge did, for the confirmation shown afterwards.
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MergeResult {
    pub kept: Task,
    pub merged: Vec<String>,
    pub moved_screens: usize,
    pub moved_children: usize,
    /// Children that could not move under the kept ticket (depth or loop rules); they stay where they were.
    pub skipped_children: Vec<String>,
}

fn appended(base: &str, extra: &str) -> String {
    if base.trim().is_empty() { extra.trim().to_string() } else { format!("{}\n\n{}", base.trim_end(), extra.trim()) }
}

/// Merges `others` into `keep`, the way trackers mark duplicates: the kept ticket gets their
/// description, acceptance, notes and plan (each under a "Merged from" heading), their screenshots
/// and their subtasks; the others move to the board's cancelled column with a note. Nothing is deleted,
/// so a merged ticket can be reopened.
pub fn merge_tasks(keep_id: &str, others: &[String], actor: &str, harness: &str) -> SqlResult<Option<MergeResult>> {
    let Some(keep) = get_task(keep_id)? else { return Ok(None) };
    let mut merged_tasks = vec![];
    for id in others {
        if id == &keep.id || merged_tasks.iter().any(|t: &Task| &t.id == id) { continue; }
        let Some(t) = get_task(id)? else { continue };
        if t.project_id != keep.project_id {
            return Err(rule_err(format!("{} is on another board; only tickets of the same board can be merged", t.id)));
        }
        merged_tasks.push(t);
    }
    if merged_tasks.is_empty() {
        return Err(rule_err("choose at least one other ticket to merge".into()));
    }
    let conn = open()?;
    let cancelled: Option<String> = conn
        .query_row("SELECT key FROM project_statuses WHERE project_id=?1 AND is_cancelled=1 ORDER BY position LIMIT 1", params![keep.project_id], |r| r.get(0))
        .optional()?;
    let Some(cancelled) = cancelled else {
        return Err(rule_err("this board has no cancelled column to send merged tickets to".into()));
    };

    let (mut description, mut acceptance, mut notes) = (keep.description.clone(), keep.acceptance.clone(), keep.notes.clone());
    let mut plan = get_task_plan(&keep.id)?.map(|p| p.content).unwrap_or_default();
    let mut plan_changed = false;
    let (mut moved_screens, mut moved_children, mut skipped_children) = (0usize, 0usize, vec![]);
    for t in &merged_tasks {
        let head = format!("**Merged from {}: {}**", t.id, t.title);
        let body = if t.description.trim().is_empty() { head.clone() } else { format!("{head}\n\n{}", t.description.trim()) };
        description = appended(&description, &format!("---\n{body}"));
        if !t.acceptance.trim().is_empty() { acceptance = appended(&acceptance, &format!("From {}: {}", t.id, t.acceptance.trim())); }
        if !t.notes.trim().is_empty() { notes = appended(&notes, &format!("From {}:\n{}", t.id, t.notes.trim())); }
        if let Some(p) = get_task_plan(&t.id)?.filter(|p| !p.content.trim().is_empty()) {
            plan = appended(&plan, &format!("---\n## Merged from {}: {}\n\n{}", t.id, t.title, p.content.trim()));
            plan_changed = true;
        }
        // Screenshots: rows and files (with thumbnails) move to the kept ticket's folder.
        let ids: Vec<String> = {
            let mut st = conn.prepare("SELECT id FROM task_screens WHERE task_id=?1")?;
            let rows = st.query_map(params![t.id], |r| r.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>()?;
            rows
        };
        if !ids.is_empty() {
            let (from, to) = (crate::screens::task_dir(&t.id), crate::screens::task_dir(&keep.id));
            let _ = fs::create_dir_all(&to);
            if let Ok(entries) = fs::read_dir(&from) {
                for e in entries.flatten() {
                    let name = e.file_name().to_string_lossy().to_string();
                    if ids.iter().any(|id| name.starts_with(&format!("{id}."))) {
                        let _ = fs::rename(e.path(), to.join(&name));
                    }
                }
            }
            moved_screens += conn.execute("UPDATE task_screens SET task_id=?1 WHERE task_id=?2", params![keep.id, t.id])?;
        }
        for child in list_children(&t.id)? {
            if child.id == keep.id { continue; }
            match set_task_parent(&child.id, Some(keep.id.clone()), actor, harness) {
                Ok(Some(_)) => moved_children += 1,
                _ => skipped_children.push(child.id.clone()),
            }
        }
    }
    let ids: Vec<&str> = merged_tasks.iter().map(|t| t.id.as_str()).collect();
    update_task(&keep.id, TaskPatch { description: Some(description), acceptance: Some(acceptance), notes: Some(notes), ..Default::default() }, actor, harness)?;
    if plan_changed { set_task_plan(&keep.id, &plan, actor, harness)?; }
    log_event(&conn, &keep.id, "merged", Some(&keep.status), Some(&keep.status), actor, harness, &format!("merged {} into this ticket", ids.join(", ")))?;
    for t in &merged_tasks {
        let note = appended(&t.notes, &format!("Merged into {}.", keep.id));
        update_task(&t.id, TaskPatch { status: Some(cancelled.clone()), notes: Some(note), ..Default::default() }, actor, harness)?;
        log_event(&conn, &t.id, "merged", Some(&t.status), Some(&cancelled), actor, harness, &format!("merged into {}", keep.id))?;
    }
    let Some(kept) = get_task(&keep.id)? else { return Ok(None) };
    Ok(Some(MergeResult { kept, merged: ids.iter().map(|s| s.to_string()).collect(), moved_screens, moved_children, skipped_children }))
}

pub fn claim_task(id: &str, actor: &str, harness: &str, session_id: &str, lease_minutes: i64) -> SqlResult<Option<Task>> {
    let Some(existing) = get_task(id)? else { return Ok(None); };
    let lease = (Utc::now() + chrono::Duration::minutes(lease_minutes)).to_rfc3339();
    let conn = open()?;
    let ts = now();
    conn.execute(
        "UPDATE tasks SET claimed_by=?1, lease_expires_at=?2, source_harness=?3, session_id=?4, updated_at=?5 WHERE id=?6",
        params![actor, lease, harness, session_id, ts, id],
    )?;
    log_event(&conn, id, "claimed", Some(&existing.status), Some(&existing.status), actor, harness, &format!("lease={lease_minutes}m"))?;
    Ok(get_task(id)?)
}

/// Next ticket an agent should work on. Epics and tickets with children are never
/// returned (work happens on leaves); `epic` limits the queue to that ticket's descendants.
pub fn next_task(repo: Option<String>, project_id: Option<String>, epic: Option<String>) -> SqlResult<Option<Task>> {
    let conn = open()?;
    let epic = epic.map(|e| e.trim().to_string()).filter(|e| !e.is_empty());
    let pid = match &epic {
        Some(e) => match conn.query_row("SELECT project_id FROM tasks WHERE id=?1", params![e], |r| r.get::<_, String>(0)).optional()? {
            Some(p) => p,
            None => return Err(rule_err(format!("epic {e} not found"))),
        },
        None => resolve_project_id(&conn, project_id.clone())?,
    };
    let statuses = project_statuses(&conn, &pid)?;
    let pick = |tasks: Vec<Task>| -> SqlResult<Option<Task>> {
        for t in tasks {
            // Epics are containers; proposals wait for a person to accept them.
            if t.kind == "epic" || t.kind == PROPOSAL_KIND || t.child_count > 0 { continue; }
            if let Some(e) = &epic {
                if !ancestors(&conn, &t.id)?.contains(e) { continue; }
            }
            return Ok(Some(t));
        }
        Ok(None)
    };
    let preferred = ["ready","backlog","todo"];
    for pref in preferred {
        if statuses.iter().any(|s| s.key==pref) {
            if let Some(t) = pick(list_tasks(Some(pref.into()), repo.clone(), None, Some(pid.clone()))?)? { return Ok(Some(t)); }
        }
    }
    for st in statuses.iter().filter(|s| !s.is_done && !s.is_cancelled) {
        if let Some(t) = pick(list_tasks(Some(st.key.clone()), repo.clone(), None, Some(pid.clone()))?)? { return Ok(Some(t)); }
    }
    Ok(None)
}

fn row_to_deployment(r: &Row<'_>) -> SqlResult<Deployment> {
    Ok(Deployment {
        id: r.get("id")?,
        project_id: r.get("project_id")?,
        repo: r.get("repo")?,
        environment: r.get("environment")?,
        commit_sha: r.get("commit_sha")?,
        deployed_at: r.get("deployed_at")?,
        source: r.get("source")?,
        external_id: r.get("external_id")?,
        actor: r.get("actor")?,
        url: r.get("url")?,
        note: r.get("note")?,
        created_at: r.get("created_at")?,
    })
}

/// Environment names are compared lower-case and trimmed ("Prod " == "prod").
pub fn normalize_environment(raw: &str) -> String {
    let e = raw.trim().to_lowercase();
    if e.is_empty() { "prod".into() } else { e }
}

/// Store a deployment. The commit must be a full or abbreviated hex SHA (resolve
/// refs before calling). Returns None when a synced record with the same
/// (source, externalId) already exists.
pub fn record_deployment(input: DeploymentInput) -> SqlResult<Option<Deployment>> {
    let sha = input.commit_sha.trim().to_lowercase();
    if !(7..=40).contains(&sha.len()) || !sha.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(rule_err(format!("commit must be a 7-40 character hex SHA, got {:?}", input.commit_sha)));
    }
    let repo = input.repo.trim().to_string();
    if repo.is_empty() {
        return Err(rule_err("repo is required".into()));
    }
    let conn = open()?;
    let exists: i64 = conn.query_row("SELECT COUNT(*) FROM projects WHERE id=?1", params![input.project_id], |r| r.get(0))?;
    if exists == 0 {
        return Err(rule_err(format!("project {} not found", input.project_id)));
    }
    let ts = now();
    let id = format!("DEP-{}", &uuid::Uuid::new_v4().simple().to_string()[..8].to_uppercase());
    let n = conn.execute(
        "INSERT OR IGNORE INTO deployments (id,project_id,repo,environment,commit_sha,deployed_at,source,external_id,actor,url,note,created_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
        params![
            id,
            input.project_id,
            repo,
            normalize_environment(input.environment.as_deref().unwrap_or("")),
            sha,
            input.deployed_at.filter(|d| !d.trim().is_empty()).unwrap_or_else(|| ts.clone()),
            input.source.map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty()).unwrap_or_else(|| "manual".into()),
            input.external_id.unwrap_or_default(),
            input.actor.unwrap_or_default(),
            input.url.unwrap_or_default(),
            input.note.unwrap_or_default(),
            ts
        ],
    )?;
    if n == 0 {
        return Ok(None);
    }
    conn.query_row("SELECT * FROM deployments WHERE id=?1", params![id], row_to_deployment).optional()
}

/// Newest first, optionally narrowed to a repo and/or environment.
pub fn list_deployments(project_id: &str, repo: Option<String>, environment: Option<String>, limit: usize) -> SqlResult<Vec<Deployment>> {
    let conn = open()?;
    let mut sql = String::from("SELECT * FROM deployments WHERE project_id=?");
    let mut p: Vec<Box<dyn rusqlite::ToSql>> = vec![Box::new(project_id.to_string())];
    if let Some(r) = repo.filter(|r| !r.trim().is_empty()) { sql.push_str(" AND repo=?"); p.push(Box::new(r)); }
    if let Some(e) = environment.filter(|e| !e.trim().is_empty()) { sql.push_str(" AND environment=?"); p.push(Box::new(normalize_environment(&e))); }
    sql.push_str(" ORDER BY deployed_at DESC, created_at DESC LIMIT ?");
    p.push(Box::new(limit.clamp(1, 10_000) as i64));
    let mut stmt = conn.prepare(&sql)?;
    let refs: Vec<&dyn rusqlite::ToSql> = p.iter().map(|b| b.as_ref()).collect();
    let rows = stmt.query_map(refs.as_slice(), row_to_deployment)?;
    rows.collect()
}

/// The most recent deployment per (repo, environment): what is live now.
pub fn latest_deployments(project_id: &str) -> SqlResult<Vec<Deployment>> {
    let mut out: Vec<Deployment> = vec![];
    for d in list_deployments(project_id, None, None, 10_000)? {
        if !out.iter().any(|x| x.repo == d.repo && x.environment == d.environment) {
            out.push(d);
        }
    }
    Ok(out)
}

pub fn stats(project_id: Option<String>) -> SqlResult<BoardStats> {
    let conn = open()?;
    let mut by_status = std::collections::BTreeMap::new();
    let mut total = 0i64;
    let mut sql = format!("SELECT status, COUNT(*) as c FROM tasks WHERE kind <> '{COLUMN_KIND}'");
    let mut p: Vec<Box<dyn rusqlite::ToSql>> = vec![];
    if let Some(pid) = project_id.filter(|x| !x.is_empty() && x != "all") {
        sql.push_str(" AND project_id=?");
        p.push(Box::new(pid.clone()));
        for st in project_statuses(&conn, &pid)? { by_status.insert(st.key, 0); }
    }
    sql.push_str(" GROUP BY status");
    let mut stmt = conn.prepare(&sql)?;
    let params_refs: Vec<&dyn rusqlite::ToSql> = p.iter().map(|b| b.as_ref()).collect();
    let rows = stmt.query_map(params_refs.as_slice(), |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
    for row in rows {
        let (status, c) = row?;
        total += c;
        by_status.insert(status, c);
    }
    Ok(BoardStats { total, by_status })
}

pub fn list_projects() -> SqlResult<Vec<Project>> {
    let conn = open()?;
    let mut stmt = conn.prepare("SELECT * FROM projects ORDER BY position ASC, created_at ASC, id ASC")?;
    let rows = stmt.query_map([], |r| {
        let prefix = normalize_ticket_prefix(&r.get::<_, String>("ticket_prefix").unwrap_or_else(|_| "JEF".into()));
        let workflow_policy = r.get::<_, String>("workflow_policy").unwrap_or_default();
        let workflow_mode = r.get::<_, String>("workflow_mode").unwrap_or_else(|_| "custom".into());
        let dev_branch = r.get::<_, String>("dev_branch").unwrap_or_else(|_| "dev".into());
        let terminal_preview_lines = r.get::<_, i64>("terminal_preview_lines").unwrap_or(3);
        let disabled_features = parse_features(&r.get::<_, String>("disabled_features").unwrap_or_default());
        let board_preset = r.get::<_, String>("board_preset").unwrap_or_default();
        let hidden = r.get::<_, i64>("hidden").unwrap_or(0) != 0;
        let curiosity = (
            r.get::<_, i64>("curiosity_enabled").unwrap_or(0) != 0,
            r.get::<_, String>("curiosity_topics").unwrap_or_default(),
            r.get::<_, i64>("curiosity_budget").unwrap_or(DEFAULT_CURIOSITY_BUDGET),
        );
        let protected_branches = r.get::<_, String>("protected_branches").unwrap_or_else(|_| "main,master,prod".into());
        Ok((
            r.get::<_, String>("id")?,
            r.get::<_, String>("name")?,
            r.get::<_, String>("description")?,
            prefix,
            workflow_policy,
            workflow_mode,
            (dev_branch, terminal_preview_lines, disabled_features, board_preset, hidden),
            (protected_branches, curiosity),
            r.get::<_, String>("created_at")?,
            r.get::<_, String>("updated_at")?,
            r.get::<_, Option<String>>("last_opened_at")?,
        ))
    })?;
    let mut out = vec![];
    for row in rows {
        let (id,name,description,ticket_prefix,workflow_policy,workflow_mode,(dev_branch,terminal_preview_lines,disabled_features,board_preset,hidden),(protected_branches,(curiosity_enabled,curiosity_topics,curiosity_budget)),created_at,updated_at,last_opened_at) = row?;
        let (primary_path, paths) = project_paths(&conn, &id)?;
        let statuses = project_statuses(&conn, &id)?;
        out.push(Project { id, name, description, ticket_prefix, workflow_policy, workflow_mode, dev_branch, terminal_preview_lines, disabled_features, board_preset, hidden, curiosity_enabled, curiosity_topics, curiosity_budget, protected_branches, created_at, updated_at, last_opened_at, primary_path, paths, statuses });
    }
    Ok(out)
}

/// Ticket kind behind a board column's terminal (one per board and column). Hidden from the board,
/// counts and `next`; it exists so the column terminal gets a folder, a prompt file and history.
pub const COLUMN_KIND: &str = "column";

/// The ticket behind a column's terminal, created the first time the column's panel opens.
pub fn column_ticket(project_id: &str, status_key: &str, actor: &str) -> Result<Task, String> {
    let conn = open().map_err(|e| e.to_string())?;
    let statuses = project_statuses(&conn, project_id).map_err(|e| e.to_string())?;
    let Some(st) = statuses.iter().find(|s| s.key == status_key) else {
        return Err(format!("column {status_key} is not on board {project_id}"));
    };
    let mapped: Option<String> = conn
        .query_row("SELECT task_id FROM column_terminals WHERE project_id=?1 AND status_key=?2", params![project_id, status_key], |r| r.get(0))
        .optional()
        .map_err(|e| e.to_string())?;
    if let Some(id) = mapped {
        if let Some(t) = get_task(&id).map_err(|e| e.to_string())? {
            return Ok(t);
        }
    }
    let task = create_task(
        TaskInput {
            project_id: Some(project_id.to_string()),
            title: format!("Column · {}", st.label),
            description: Some(format!("Terminal for the {} column: review and merge the tickets in it.", st.label)),
            status: Some(status_key.to_string()),
            priority: None,
            kind: Some(COLUMN_KIND.into()),
            repo_path: None,
            branch: None,
            owner: None,
            source_harness: Some("ui".into()),
            preferred_harness: None,
            preferred_model: None,
            session_id: None,
            acceptance: None,
            notes: None,
            parent_id: None,
        },
        actor,
        "ui",
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO column_terminals(project_id, status_key, task_id) VALUES(?1,?2,?3) ON CONFLICT(project_id, status_key) DO UPDATE SET task_id=excluded.task_id",
        params![project_id, status_key, task.id],
    )
    .map_err(|e| e.to_string())?;
    Ok(task)
}

/// A period on the program calendar: from `start_date` to `end_date` (inclusive, YYYY-MM-DD) the
/// person works on these Priority Board goals and these tickets, from any board.
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PlanPeriod {
    pub id: String,
    pub title: String,
    pub start_date: String,
    pub end_date: String,
    pub color: String,
    pub note: String,
    pub goal_ids: Vec<String>,
    pub task_ids: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PeriodInput {
    pub title: String,
    pub start_date: String,
    pub end_date: String,
    pub color: Option<String>,
    pub note: Option<String>,
}

fn clean_period(input: &PeriodInput) -> Result<(String, String, String), String> {
    let title = input.title.trim();
    if title.is_empty() {
        return Err("a period needs a title".into());
    }
    let day = |s: &str| chrono::NaiveDate::parse_from_str(s.trim(), "%Y-%m-%d").map_err(|_| format!("{s:?} is not a date (YYYY-MM-DD)"));
    let (start, end) = (day(&input.start_date)?, day(&input.end_date)?);
    if end < start {
        return Err("a period cannot end before it starts".into());
    }
    Ok((title.chars().take(200).collect(), start.to_string(), end.to_string()))
}

/// Every period, earliest first, with its goal and ticket links.
pub fn list_periods() -> SqlResult<Vec<PlanPeriod>> {
    let conn = open()?;
    let mut stmt = conn.prepare("SELECT id, title, start_date, end_date, color, note, created_at, updated_at FROM plan_periods ORDER BY start_date, end_date, created_at")?;
    let rows = stmt.query_map([], |r| {
        Ok(PlanPeriod {
            id: r.get(0)?, title: r.get(1)?, start_date: r.get(2)?, end_date: r.get(3)?, color: r.get(4)?, note: r.get(5)?,
            goal_ids: vec![], task_ids: vec![], created_at: r.get(6)?, updated_at: r.get(7)?,
        })
    })?;
    let mut out: Vec<PlanPeriod> = rows.collect::<SqlResult<_>>()?;
    let mut goals = conn.prepare("SELECT goal_id FROM plan_period_goals WHERE period_id=?1 ORDER BY goal_id")?;
    let mut tasks = conn.prepare("SELECT task_id FROM plan_period_tasks WHERE period_id=?1 ORDER BY position, task_id")?;
    for p in &mut out {
        p.goal_ids = goals.query_map(params![p.id], |r| r.get(0))?.collect::<SqlResult<_>>()?;
        p.task_ids = tasks.query_map(params![p.id], |r| r.get(0))?.collect::<SqlResult<_>>()?;
    }
    Ok(out)
}

fn period_by_id(id: &str) -> SqlResult<Option<PlanPeriod>> {
    Ok(list_periods()?.into_iter().find(|p| p.id == id))
}

pub fn create_period(input: &PeriodInput) -> Result<PlanPeriod, String> {
    let (title, start, end) = clean_period(input)?;
    let conn = open().map_err(|e| e.to_string())?;
    let id = format!("PER-{}", &uuid::Uuid::new_v4().simple().to_string()[..8].to_uppercase());
    let ts = now();
    conn.execute(
        "INSERT INTO plan_periods(id, title, start_date, end_date, color, note, created_at, updated_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?7)",
        params![id, title, start, end, input.color.clone().unwrap_or_else(|| "#2563EB".into()), input.note.clone().unwrap_or_default().trim(), ts],
    )
    .map_err(|e| e.to_string())?;
    period_by_id(&id).map_err(|e| e.to_string())?.ok_or_else(|| "period vanished".into())
}

pub fn update_period(id: &str, input: &PeriodInput) -> Result<Option<PlanPeriod>, String> {
    let (title, start, end) = clean_period(input)?;
    let conn = open().map_err(|e| e.to_string())?;
    let n = conn
        .execute(
            "UPDATE plan_periods SET title=?1, start_date=?2, end_date=?3, color=COALESCE(?4, color), note=COALESCE(?5, note), updated_at=?6 WHERE id=?7",
            params![title, start, end, input.color, input.note.as_deref().map(str::trim), now(), id],
        )
        .map_err(|e| e.to_string())?;
    if n == 0 {
        return Ok(None);
    }
    period_by_id(id).map_err(|e| e.to_string())
}

/// Deletes a period and its links; its goals and tickets are untouched.
pub fn delete_period(id: &str) -> SqlResult<bool> {
    let conn = open()?;
    conn.execute("DELETE FROM plan_period_goals WHERE period_id=?1", params![id])?;
    conn.execute("DELETE FROM plan_period_tasks WHERE period_id=?1", params![id])?;
    Ok(conn.execute("DELETE FROM plan_periods WHERE id=?1", params![id])? > 0)
}

/// Adds (`on`) or removes a Priority Board goal or a ticket (`kind` "goal" / "task") on a period.
pub fn set_period_link(period_id: &str, kind: &str, item_id: &str, on: bool) -> Result<Option<PlanPeriod>, String> {
    let conn = open().map_err(|e| e.to_string())?;
    let exists: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM plan_periods WHERE id=?1)", params![period_id], |r| r.get(0)).map_err(|e| e.to_string())?;
    if !exists {
        return Ok(None);
    }
    let (table, col, source) = match kind {
        "goal" => ("plan_period_goals", "goal_id", "priority_goals"),
        "task" => ("plan_period_tasks", "task_id", "tasks"),
        other => return Err(format!("unknown link kind {other}: use goal or task")),
    };
    if on {
        let found: bool = conn.query_row(&format!("SELECT EXISTS(SELECT 1 FROM {source} WHERE id=?1)"), params![item_id], |r| r.get(0)).map_err(|e| e.to_string())?;
        if !found {
            return Err(format!("{kind} {item_id} not found"));
        }
        if kind == "task" {
            conn.execute(
                "INSERT OR IGNORE INTO plan_period_tasks(period_id, task_id, position) VALUES(?1, ?2, (SELECT COALESCE(MAX(position)+1, 0) FROM plan_period_tasks WHERE period_id=?1))",
                params![period_id, item_id],
            )
            .map_err(|e| e.to_string())?;
        } else {
            conn.execute("INSERT OR IGNORE INTO plan_period_goals(period_id, goal_id) VALUES(?1, ?2)", params![period_id, item_id]).map_err(|e| e.to_string())?;
        }
    } else {
        conn.execute(&format!("DELETE FROM {table} WHERE period_id=?1 AND {col}=?2"), params![period_id, item_id]).map_err(|e| e.to_string())?;
    }
    conn.execute("UPDATE plan_periods SET updated_at=?1 WHERE id=?2", params![now(), period_id]).map_err(|e| e.to_string())?;
    period_by_id(period_id).map_err(|e| e.to_string())
}

/// Periods that include `day` (YYYY-MM-DD).
pub fn periods_on(day: &str) -> SqlResult<Vec<PlanPeriod>> {
    Ok(list_periods()?.into_iter().filter(|p| p.start_date.as_str() <= day && day <= p.end_date.as_str()).collect())
}

/// A board column and the ticket behind its terminal.
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ColumnTerminal {
    pub status_key: String,
    pub task_id: String,
}

/// Columns of a board that have a terminal ticket (for the factory view's column agents).
pub fn list_column_terminals(project_id: &str) -> SqlResult<Vec<ColumnTerminal>> {
    let conn = open()?;
    let mut stmt = conn.prepare("SELECT status_key, task_id FROM column_terminals WHERE project_id=?1 ORDER BY status_key")?;
    let rows = stmt.query_map(params![project_id], |r| Ok(ColumnTerminal { status_key: r.get(0)?, task_id: r.get(1)? }))?;
    rows.collect()
}

/// Ticket kind of an agent's research proposal until a person accepts it (it then becomes a task).
pub const PROPOSAL_KIND: &str = "proposal";
pub const DEFAULT_CURIOSITY_BUDGET: i64 = 3;
pub const MAX_CURIOSITY_BUDGET: i64 = 20;

/// Turns the board's curiosity switch on or off and sets its topics and daily budget (1..=20).
pub fn set_project_curiosity(id: &str, enabled: bool, topics: &str, budget: i64) -> SqlResult<Option<Project>> {
    let conn = open()?;
    let changed = conn.execute(
        "UPDATE projects SET curiosity_enabled=?1, curiosity_topics=?2, curiosity_budget=?3, updated_at=?4 WHERE id=?5",
        params![enabled as i64, topics.trim(), budget.clamp(1, MAX_CURIOSITY_BUDGET), now(), id],
    )?;
    if changed == 0 {
        return Ok(None);
    }
    Ok(list_projects()?.into_iter().find(|p| p.id == id))
}

/// Proposals agents filed on a board today (local calendar day of the computer), out of its budget.
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CuriosityToday {
    pub enabled: bool,
    pub used: i64,
    pub budget: i64,
}

fn local_day_start_utc() -> String {
    let start = chrono::Local::now().date_naive().and_hms_opt(0, 0, 0).expect("midnight");
    match start.and_local_timezone(chrono::Local) {
        chrono::LocalResult::Single(t) | chrono::LocalResult::Ambiguous(t, _) => t.with_timezone(&chrono::Utc).to_rfc3339(),
        chrono::LocalResult::None => chrono::Utc::now().format("%Y-%m-%dT00:00:00+00:00").to_string(),
    }
}

pub fn curiosity_today(project_id: &str) -> SqlResult<Option<CuriosityToday>> {
    let conn = open()?;
    let Some((enabled, budget)) = conn
        .query_row("SELECT curiosity_enabled, curiosity_budget FROM projects WHERE id=?1", params![project_id], |r| Ok((r.get::<_, i64>(0)? != 0, r.get::<_, i64>(1)?)))
        .optional()?
    else {
        return Ok(None);
    };
    let used: i64 = conn.query_row("SELECT COUNT(*) FROM curiosity_log WHERE project_id=?1 AND created_at >= ?2", params![project_id, local_day_start_utc()], |r| r.get(0))?;
    Ok(Some(CuriosityToday { enabled, used, budget }))
}

/// An agent files a research proposal. Refused unless the board's curiosity switch is on and
/// today's budget is not used up. The proposal is a ticket of kind "proposal": agents never pick
/// it as work (`next_task` skips it) until a person accepts it.
pub fn create_proposal(project_id: &str, title: &str, description: &str, actor: &str, harness: &str) -> Result<Task, String> {
    let title = title.trim();
    if title.is_empty() {
        return Err("a proposal needs a title".into());
    }
    let today = curiosity_today(project_id).map_err(|e| e.to_string())?.ok_or_else(|| format!("board {project_id} not found"))?;
    if !today.enabled {
        return Err("curiosity is off for this board: a person must turn it on in the Research room first".into());
    }
    if today.used >= today.budget {
        return Err(format!("today's budget of {} proposal(s) is used up; try again tomorrow", today.budget));
    }
    let task = create_task(
        TaskInput {
            project_id: Some(project_id.to_string()),
            title: title.chars().take(300).collect(),
            description: Some(description.trim().to_string()),
            status: None,
            priority: None,
            kind: Some(PROPOSAL_KIND.into()),
            repo_path: None,
            branch: None,
            owner: None,
            source_harness: Some(harness.to_string()),
            preferred_harness: None,
            preferred_model: None,
            session_id: None,
            acceptance: None,
            notes: Some(format!("Research proposal filed by {actor} ({harness}) with the curiosity switch on.")),
            parent_id: None,
        },
        actor,
        harness,
    )
    .map_err(|e| e.to_string())?;
    let conn = open().map_err(|e| e.to_string())?;
    conn.execute("INSERT INTO curiosity_log(project_id, task_id, created_at) VALUES(?1,?2,?3)", params![project_id, task.id, now()]).map_err(|e| e.to_string())?;
    Ok(task)
}

/// A person accepts a proposal: it becomes an ordinary task on the board.
pub fn accept_proposal(id: &str, actor: &str) -> SqlResult<Option<Task>> {
    let conn = open()?;
    let Some(status) = conn.query_row("SELECT status FROM tasks WHERE id=?1 AND kind=?2", params![id, PROPOSAL_KIND], |r| r.get::<_, String>(0)).optional()? else {
        return Ok(None);
    };
    conn.execute("UPDATE tasks SET kind='task', updated_at=?1 WHERE id=?2", params![now(), id])?;
    log_event(&conn, id, "updated", Some(&status), Some(&status), actor, "ui", "proposal accepted")?;
    get_task(id)
}

/// Sends a board to the Underground (hidden) or brings it back up. Its tickets are untouched.
pub fn set_project_hidden(id: &str, hidden: bool) -> SqlResult<Option<Project>> {
    let conn = open()?;
    let changed = conn.execute("UPDATE projects SET hidden=?1, updated_at=?2 WHERE id=?3", params![hidden as i64, now(), id])?;
    if changed == 0 {
        return Ok(None);
    }
    Ok(list_projects()?.into_iter().find(|p| p.id == id))
}

pub fn reorder_projects(project_ids: &[String]) -> SqlResult<Vec<Project>> {
    let mut conn = open()?;
    let tx = conn.transaction()?;
    for (i, id) in project_ids.iter().enumerate() {
        tx.execute("UPDATE projects SET position=?1 WHERE id=?2", params![i as i64, id])?;
    }
    tx.commit()?;
    list_projects()
}

/// Save the manual top-to-bottom order of the cards in one board column.
/// `ordered_ids` are that column's tickets; positions are assigned 0..n so the
/// board keeps the order a person dragged them into (see `list_tasks`).
pub fn reorder_tasks(project_id: &str, status: &str, ordered_ids: &[String]) -> SqlResult<()> {
    let mut conn = open()?;
    let tx = conn.transaction()?;
    for (i, id) in ordered_ids.iter().enumerate() {
        tx.execute(
            "UPDATE tasks SET board_position=?1 WHERE id=?2 AND project_id=?3 AND status=?4",
            params![i as i64, id, project_id, status],
        )?;
    }
    tx.commit()?;
    Ok(())
}

pub fn create_project(input: ProjectInput) -> SqlResult<Project> {
    let conn = open()?;
    let ts = now();
    let id = format!("PRJ-{}", &uuid::Uuid::new_v4().simple().to_string()[..8].to_uppercase());
    let prefix = normalize_ticket_prefix(input.ticket_prefix.as_deref().unwrap_or("JEF"));
    conn.execute("INSERT INTO projects(id,name,description,ticket_prefix,created_at,updated_at,last_opened_at) VALUES(?1,?2,?3,?4,?5,?6,?7)", params![id, input.name.trim(), input.description.unwrap_or_default(), prefix, ts, ts, ts])?;
    ensure_default_statuses(&conn, &id)?;
    if let Some(paths) = input.paths {
        let mut first = true;
        for pth in paths {
            let pth = pth.trim();
            if !pth.is_empty() {
                conn.execute("INSERT OR IGNORE INTO project_paths(project_id,path,created_at,is_primary) VALUES(?1,?2,?3,?4)", params![id, pth, ts, if first {1} else {0}])?;
                if first { conn.execute("UPDATE project_paths SET is_primary=CASE WHEN path=?2 THEN 1 ELSE 0 END WHERE project_id=?1", params![id, pth])?; }
                first = false;
            }
        }
    }
    set_state(&conn, "active_project_id", &id)?;
    Ok(list_projects()?.into_iter().find(|p| p.id == id).unwrap())
}

pub fn set_project_statuses(project_id: &str, statuses: Vec<ProjectStatus>) -> SqlResult<Option<Project>> {
    set_project_statuses_with_migration(project_id, statuses, std::collections::HashMap::new(), "user", "ui")
}

pub fn set_project_statuses_with_migration(
    project_id: &str,
    statuses: Vec<ProjectStatus>,
    migrations: std::collections::HashMap<String, String>,
    actor: &str,
    harness: &str,
) -> SqlResult<Option<Project>> {
    let mut conn = open()?;
    let exists: i64 = conn.query_row("SELECT COUNT(*) FROM projects WHERE id=?1", params![project_id], |r| r.get(0)).unwrap_or(0);
    if exists == 0 { return Ok(None); }
    let ts = now();
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM project_statuses WHERE project_id=?1", params![project_id])?;
    for (i, s) in statuses.iter().enumerate() {
        let key = s.key.trim();
        if key.is_empty() { continue; }
        tx.execute(
            "INSERT OR REPLACE INTO project_statuses(project_id,key,label,color,description,position,is_done,is_cancelled,wip_limit) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![project_id, key, s.label.trim(), s.color.trim(), s.description.trim(), i as i64, if s.is_done {1} else {0}, if s.is_cancelled {1} else {0}, if s.wip_limit < 0 { 0 } else { s.wip_limit }],
        )?;
    }
    ensure_default_statuses(&tx, project_id)?;
    let saved_statuses = project_statuses(&tx, project_id)?;
    if !migrations.is_empty() && !saved_statuses.is_empty() {
        let fallback_key = saved_statuses[0].key.clone();
        for (from_key, raw_to_key) in migrations {
            let from_trimmed = from_key.trim();
            if from_trimmed.is_empty() { continue; }
            let target = saved_statuses
                .iter()
                .find(|s| s.key == raw_to_key.trim())
                .map(|s| s.key.clone())
                .unwrap_or_else(|| fallback_key.clone());
            if from_trimmed == target { continue; }
            let target_is_done = saved_statuses.iter().any(|s| s.key == target && s.is_done);
            let task_rows: Vec<(String, Option<String>)> = {
                let mut stmt = tx.prepare("SELECT id, started_at FROM tasks WHERE project_id=?1 AND status=?2")?;
                let mapped = stmt.query_map(params![project_id, from_trimmed], |r| Ok((r.get(0)?, r.get(1)?)))?;
                let mut v = vec![];
                for row in mapped { v.push(row?); }
                v
            };
            for (tid, existing_started) in task_rows {
                let started_at = if target == "in_progress" && existing_started.is_none() {
                    Some(ts.clone())
                } else {
                    existing_started
                };
                let completed_at = if target_is_done { Some(ts.clone()) } else { None };
                tx.execute(
                    "UPDATE tasks SET status=?1, updated_at=?2, started_at=?3, completed_at=?4 WHERE id=?5",
                    params![target, ts, started_at, completed_at, tid],
                )?;
                log_event(
                    &tx,
                    &tid,
                    "status_changed",
                    Some(from_trimmed),
                    Some(&target),
                    actor,
                    harness,
                    "Migrated via board column settings",
                )?;
            }
        }
    }
    tx.commit()?;
    Ok(list_projects()?.into_iter().find(|p| p.id == project_id))
}

pub fn open_project(id: &str) -> SqlResult<Option<Project>> {
    let conn = open()?;
    let exists: i64 = conn.query_row("SELECT COUNT(*) FROM projects WHERE id=?1", params![id], |r| r.get(0)).unwrap_or(0);
    if exists == 0 { return Ok(None); }
    let ts = now();
    conn.execute("UPDATE projects SET last_opened_at=?1 WHERE id=?2", params![ts, id])?;
    set_state(&conn, "active_project_id", id)?;
    Ok(list_projects()?.into_iter().find(|p| p.id == id))
}

pub fn rename_project(id: &str, name: &str) -> SqlResult<Option<Project>> {
    let conn = open()?;
    let exists: i64 = conn.query_row("SELECT COUNT(*) FROM projects WHERE id=?1", params![id], |r| r.get(0)).unwrap_or(0);
    if exists == 0 { return Ok(None); }
    let name = name.trim();
    if name.is_empty() { return Ok(list_projects()?.into_iter().find(|p| p.id == id)); }
    let ts = now();
    conn.execute("UPDATE projects SET name=?1, updated_at=?2 WHERE id=?3", params![name, ts, id])?;
    Ok(list_projects()?.into_iter().find(|p| p.id == id))
}

pub fn set_project_prefix(id: &str, prefix: &str) -> SqlResult<Option<Project>> {
    let conn = open()?;
    let exists: i64 = conn.query_row("SELECT COUNT(*) FROM projects WHERE id=?1", params![id], |r| r.get(0)).unwrap_or(0);
    if exists == 0 { return Ok(None); }
    let clean = normalize_ticket_prefix(prefix);
    let ts = now();
    conn.execute("UPDATE projects SET ticket_prefix=?1, updated_at=?2 WHERE id=?3", params![clean, ts, id])?;
    Ok(list_projects()?.into_iter().find(|p| p.id == id))
}

pub fn add_project_path(project_id: &str, path: &str) -> SqlResult<Option<Project>> {
    let conn = open()?;
    let exists: i64 = conn.query_row("SELECT COUNT(*) FROM projects WHERE id=?1", params![project_id], |r| r.get(0)).unwrap_or(0);
    if exists == 0 { return Ok(None); }
    let ts = now();
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM project_paths WHERE project_id=?1", params![project_id], |r| r.get(0)).unwrap_or(0);
    conn.execute("INSERT OR IGNORE INTO project_paths(project_id,path,created_at,is_primary) VALUES(?1,?2,?3,?4)", params![project_id, path.trim(), ts, if count==0 {1} else {0}])?;
    ensure_primary_path(&conn, project_id)?;
    conn.execute("UPDATE projects SET updated_at=?1 WHERE id=?2", params![ts, project_id])?;
    Ok(list_projects()?.into_iter().find(|p| p.id == project_id))
}

pub fn remove_project_path(project_id: &str, path: &str) -> SqlResult<Option<Project>> {
    let conn = open()?;
    let ts = now();
    conn.execute("DELETE FROM project_paths WHERE project_id=?1 AND path=?2", params![project_id, path.trim()])?;
    ensure_primary_path(&conn, project_id)?;
    conn.execute("UPDATE projects SET updated_at=?1 WHERE id=?2", params![ts, project_id])?;
    Ok(list_projects()?.into_iter().find(|p| p.id == project_id))
}

pub fn set_primary_project_path(project_id: &str, path: &str) -> SqlResult<Option<Project>> {
    let conn = open()?;
    let ts = now();
    let trimmed = path.trim();
    if !trimmed.is_empty() {
        conn.execute("INSERT OR IGNORE INTO project_paths(project_id,path,created_at,is_primary) VALUES(?1,?2,?3,1)", params![project_id, trimmed, ts])?;
        conn.execute("UPDATE project_paths SET is_primary=CASE WHEN path=?2 THEN 1 ELSE 0 END WHERE project_id=?1", params![project_id, trimmed])?;
    }
    ensure_primary_path(&conn, project_id)?;
    conn.execute("UPDATE projects SET updated_at=?1 WHERE id=?2", params![ts, project_id])?;
    Ok(list_projects()?.into_iter().find(|p| p.id == project_id))
}

pub fn update_project_path(project_id: &str, old_path: &str, new_path: &str) -> SqlResult<Option<Project>> {
    let conn = open()?;
    let ts = now();
    let old = old_path.trim();
    let newp = new_path.trim();
    if newp.is_empty() { return Ok(list_projects()?.into_iter().find(|p| p.id == project_id)); }
    let was_primary: i64 = conn.query_row("SELECT COALESCE(is_primary,0) FROM project_paths WHERE project_id=?1 AND path=?2", params![project_id, old], |r| r.get(0)).unwrap_or(0);
    conn.execute("INSERT OR IGNORE INTO project_paths(project_id,path,created_at,is_primary) VALUES(?1,?2,?3,?4)", params![project_id, newp, ts, was_primary])?;
    if old != newp { conn.execute("DELETE FROM project_paths WHERE project_id=?1 AND path=?2", params![project_id, old])?; }
    if was_primary != 0 { conn.execute("UPDATE project_paths SET is_primary=CASE WHEN path=?2 THEN 1 ELSE 0 END WHERE project_id=?1", params![project_id, newp])?; }
    ensure_primary_path(&conn, project_id)?;
    conn.execute("UPDATE projects SET updated_at=?1 WHERE id=?2", params![ts, project_id])?;
    Ok(list_projects()?.into_iter().find(|p| p.id == project_id))
}

pub fn get_active_project_id() -> SqlResult<Option<String>> {
    let conn = open()?;
    let active = get_state(&conn, "active_project_id")?;
    if let Some(ref id) = active {
        let exists: i64 = conn.query_row("SELECT COUNT(*) FROM projects WHERE id=?1", params![id], |r| r.get(0)).unwrap_or(0);
        if exists > 0 { return Ok(active); }
    }
    let def = ensure_default_project(&conn)?;
    Ok(Some(def))
}

pub fn set_active_project(id: &str) -> SqlResult<Option<String>> {
    let conn = open()?;
    if id == "all" {
        set_state(&conn, "active_project_id", "all")?;
        return Ok(Some("all".into()));
    }
    let exists: i64 = conn.query_row("SELECT COUNT(*) FROM projects WHERE id=?1", params![id], |r| r.get(0)).unwrap_or(0);
    if exists == 0 { return Ok(None); }
    let ts = now();
    conn.execute("UPDATE projects SET last_opened_at=?1 WHERE id=?2", params![ts, id])?;
    set_state(&conn, "active_project_id", id)?;
    Ok(Some(id.into()))
}

pub fn list_events(task_id: &str) -> SqlResult<Vec<TaskEvent>> {
    let conn = open()?;
    let mut stmt = conn.prepare("SELECT * FROM task_events WHERE task_id = ?1 ORDER BY id DESC LIMIT 100")?;
    let rows = stmt.query_map(params![task_id], row_to_event)?;
    let mut out = vec![];
    for r in rows { out.push(r?); }
    Ok(out)
}

fn normalize_branch_list(raw: &str) -> String {
    let mut seen = HashSet::new();
    let mut out = vec![];
    for part in raw.split(|c: char| c == ',' || c == ';' || c == '\n') {
        let b = part.trim();
        if !b.is_empty() && seen.insert(b.to_lowercase()) {
            out.push(b.to_string());
        }
    }
    out.join(",")
}

pub fn set_project_workflow_policy(
    id: &str,
    workflow_policy: &str,
    workflow_mode: &str,
    dev_branch: &str,
    protected_branches: &str,
) -> SqlResult<Option<Project>> {
    let conn = open()?;
    let exists: i64 = conn.query_row("SELECT COUNT(*) FROM projects WHERE id=?1", params![id], |r| r.get(0)).unwrap_or(0);
    if exists == 0 { return Ok(None); }
    let ts = now();
    let mode = if workflow_mode.trim().is_empty() { "custom" } else { workflow_mode.trim() };
    let dev_b = dev_branch.trim();
    let prot_b = normalize_branch_list(protected_branches);
    conn.execute(
        "UPDATE projects SET workflow_policy=?1, workflow_mode=?2, dev_branch=?3, protected_branches=?4, updated_at=?5 WHERE id=?6",
        params![workflow_policy.trim(), mode, dev_b, prot_b, ts, id],
    )?;
    Ok(list_projects()?.into_iter().find(|p| p.id == id))
}

/// Tables whose changes the board shows. Harness session links are left out: they change
/// while agents run and do not affect what the board displays.
const STAMP_TABLES: &[&str] = &["tasks", "task_events", "projects", "project_statuses", "project_paths", "task_approvals", "task_plans", "task_plan_comments", "task_plan_versions", "task_steps", "task_screens", "priority_goals", "priority_items", "plan_periods", "plan_period_goals", "plan_period_tasks"];

/// A cheap fingerprint of everything the board displays: row counts, highest row ids and latest
/// `updated_at` per table. It changes whenever anyone writes (UI, local API, CLI, or a direct
/// write to the database), so the UI can reload only when something actually changed.
pub fn data_stamp() -> SqlResult<String> {
    let conn = open()?;
    stamp_of(&conn)
}

fn stamp_of(conn: &Connection) -> SqlResult<String> {
    let mut parts = Vec::with_capacity(STAMP_TABLES.len());
    for table in STAMP_TABLES {
        let exists: i64 = conn.query_row("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?1", params![table], |r| r.get(0))?;
        if exists == 0 {
            parts.push(format!("{table}:-"));
            continue;
        }
        let has_updated: i64 = conn.query_row(
            &format!("SELECT COUNT(*) FROM pragma_table_info('{table}') WHERE name='updated_at'"),
            [],
            |r| r.get(0),
        )?;
        let updated = if has_updated > 0 { "COALESCE(MAX(updated_at),'')" } else { "''" };
        let (count, max_id, last): (i64, i64, String) = conn.query_row(
            &format!("SELECT COUNT(*), COALESCE(MAX(rowid),0), {updated} FROM {table}"),
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        parts.push(format!("{table}:{count}:{max_id}:{last}"));
    }
    Ok(parts.join("|"))
}

/// Board features that a board can switch off (simple boards hide what they do not use).
pub const BOARD_FEATURES: &[&str] = &["epics", "plan", "git", "terminal", "screens", "gates"];

/// Known feature keys from a comma-separated list, deduplicated, in BOARD_FEATURES order.
pub fn parse_features(raw: &str) -> Vec<String> {
    let given: Vec<String> = raw.split(',').map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty()).collect();
    BOARD_FEATURES.iter().filter(|f| given.iter().any(|g| g == *f)).map(|f| f.to_string()).collect()
}

/// Sets which features a board switches off and the preset it was set up from.
pub fn set_project_board(id: &str, preset: &str, disabled_features: &[String]) -> SqlResult<Option<Project>> {
    let conn = open()?;
    let disabled = parse_features(&disabled_features.join(","));
    let changed = conn.execute(
        "UPDATE projects SET disabled_features=?1, board_preset=?2, updated_at=?3 WHERE id=?4",
        params![disabled.join(","), preset.trim(), now(), id],
    )?;
    if changed == 0 {
        return Ok(None);
    }
    Ok(list_projects()?.into_iter().find(|p| p.id == id))
}

/// Largest terminal preview a board's cards can show.
pub const MAX_TERMINAL_PREVIEW_LINES: i64 = 12;

/// Sets how many lines of a running terminal this board's cards show (0 turns it off).
pub fn set_project_terminal_preview(id: &str, lines: i64) -> SqlResult<Option<Project>> {
    let conn = open()?;
    let n = lines.clamp(0, MAX_TERMINAL_PREVIEW_LINES);
    let changed = conn.execute("UPDATE projects SET terminal_preview_lines=?1, updated_at=?2 WHERE id=?3", params![n, now(), id])?;
    if changed == 0 { return Ok(None); }
    Ok(list_projects()?.into_iter().find(|p| p.id == id))
}

pub fn export_project_workflow_md(id: &str) -> Result<String, String> {
    let projects = list_projects().map_err(|e| e.to_string())?;
    let Some(p) = projects.into_iter().find(|x| x.id == id) else {
        return Err("Project not found".into());
    };
    let primary = p.primary_path.trim();
    if primary.is_empty() {
        return Err("Project has no primary working directory set".into());
    }
    let dir = PathBuf::from(primary).join(".jefecito");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create .jefecito dir: {e}"))?;
    let target = dir.join("WORKFLOW.md");
    let prot_yaml = p
        .protected_branches
        .split(',')
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| format!("\"{s}\""))
        .collect::<Vec<_>>()
        .join(", ");
    let policy_body = if p.workflow_policy.trim().is_empty() {
        format!(
            "- Work autonomously on feature branches (`feat/{prefix}-<id>-<slug>`).\n- Integrate verified work into `{dev}`.\n- **HARD STOP**: Request explicit human confirmation in Jefecito (`jefecito gate request <TICKET_ID> --gate merge_prod --branch <branch>`) before merging or pushing to protected branches ([{prot}]).",
            prefix = p.ticket_prefix,
            dev = if p.dev_branch.trim().is_empty() { "dev" } else { p.dev_branch.trim() },
            prot = p.protected_branches
        )
    } else {
        p.workflow_policy.clone()
    };
    let content = format!(
        "---\nproject: \"{}\"\nticket_prefix: \"{}\"\nworkflow_mode: \"{}\"\ndev_branch: \"{}\"\nprotected_branches: [{}]\n---\n\n# {} — Agent Workflow & Autonomy Policy\n\n{}\n\n## Jefecito Approval Gate Commands\n- Request human confirmation before protected merge:\n  `jefecito gate request <TICKET_ID> --gate merge_prod --branch <target_branch> --summary \"summary + verification\"`\n- Check gate status before merging/pushing:\n  `jefecito gate check <TICKET_ID> --branch <target_branch>`\n\n## Plans\n- Save every plan, proposal or design to the ticket's Plan tab (not only chat or a repo file), and update it when it changes:\n  `jefecito plan <TICKET_ID> --file <plan.md>`\n\n## UI Changes: Before/After Screenshots\n- When anything visible changes, capture the screen before and after (same state and size), save PNGs outside the repo, and attach them:\n  `jefecito shot add <TICKET_ID> <before.png> --before --caption \"<screen + state>\"`\n  `jefecito shot add <TICKET_ID> <after.png> --after --caption \"<screen + state>\"`\n- If the UI cannot be run or captured, say why in the ticket note.\n",
        p.name, p.ticket_prefix, p.workflow_mode, p.dev_branch, prot_yaml, p.name, policy_body
    );
    fs::write(&target, content).map_err(|e| format!("Failed to write WORKFLOW.md: {e}"))?;
    Ok(target.to_string_lossy().to_string())
}

fn row_to_approval(row: &Row<'_>) -> SqlResult<TaskApproval> {
    Ok(TaskApproval {
        id: row.get("id")?,
        task_id: row.get("task_id")?,
        project_id: row.get("project_id")?,
        gate_key: row.get("gate_key")?,
        target_branch: row.get("target_branch")?,
        commit_sha: row.get("commit_sha")?,
        status: row.get("status")?,
        summary: row.get("summary")?,
        diff_stat: row.get("diff_stat")?,
        requested_by: row.get("requested_by")?,
        requested_harness: row.get("requested_harness")?,
        decided_by: row.get("decided_by")?,
        decision_note: row.get("decision_note")?,
        created_at: row.get("created_at")?,
        decided_at: row.get("decided_at")?,
    })
}

fn collect_git_snapshot(repo_path: &str, target_branch: &str) -> (String, String) {
    let trimmed = repo_path.trim();
    if trimmed.is_empty() { return (String::new(), String::new()); }
    let pb = PathBuf::from(trimmed);
    if !pb.exists() { return (String::new(), String::new()); }
    let sha = git_cmd(&pb)
        .args(["rev-parse", "--short", "HEAD"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();
    let mut stat = String::new();
    if !target_branch.trim().is_empty() {
        let range = format!("{}..HEAD", target_branch.trim());
        if let Ok(o) = git_cmd(&pb).args(["diff", "--stat", &range]).output() {
            if o.status.success() {
                stat = String::from_utf8_lossy(&o.stdout).trim().to_string();
            }
        }
    }
    if stat.is_empty() {
        if let Ok(o) = git_cmd(&pb).args(["show", "--stat", "--oneline", "-1"]).output() {
            if o.status.success() {
                stat = String::from_utf8_lossy(&o.stdout).trim().to_string();
            }
        }
    }
    if stat.len() > 2000 { stat.truncate(2000); }
    (sha, stat)
}

pub fn request_task_approval(
    task_id: &str,
    gate_key: &str,
    target_branch: &str,
    summary: &str,
    actor: &str,
    harness: &str,
) -> SqlResult<Option<TaskApproval>> {
    let Some(task) = get_task(task_id)? else { return Ok(None); };
    let conn = open()?;
    let id = format!("APR-{}", &uuid::Uuid::new_v4().simple().to_string()[..8].to_uppercase());
    let ts = now();
    let gate = if gate_key.trim().is_empty() { "merge_prod" } else { gate_key.trim() };
    let branch = target_branch.trim();
    let (commit_sha, diff_stat) = collect_git_snapshot(&task.repo_path, branch);
    conn.execute(
        "INSERT INTO task_approvals (id,task_id,project_id,gate_key,target_branch,commit_sha,status,summary,diff_stat,requested_by,requested_harness,decided_by,decision_note,created_at,decided_at)
         VALUES (?1,?2,?3,?4,?5,?6,'pending',?7,?8,?9,?10,'','',?11,NULL)",
        params![id, task.id, task.project_id, gate, branch, commit_sha, summary.trim(), diff_stat, actor, harness, ts],
    )?;
    log_event(
        &conn,
        &task.id,
        "gate_requested",
        Some(&task.status),
        Some(&task.status),
        actor,
        harness,
        &format!("gate={gate} branch={branch} sha={commit_sha} {}", summary.trim()),
    )?;
    conn.query_row("SELECT * FROM task_approvals WHERE id=?1", params![id], row_to_approval).optional()
}

pub fn list_task_approvals(
    task_id: Option<String>,
    project_id: Option<String>,
    status: Option<String>,
) -> SqlResult<Vec<TaskApproval>> {
    let conn = open()?;
    let mut sql = String::from("SELECT * FROM task_approvals WHERE 1=1");
    let mut p: Vec<Box<dyn rusqlite::ToSql>> = vec![];
    if let Some(tid) = task_id.filter(|s| !s.trim().is_empty()) {
        sql.push_str(" AND task_id = ?");
        p.push(Box::new(tid));
    }
    if let Some(pid) = project_id.filter(|s| !s.trim().is_empty() && s != "all") {
        sql.push_str(" AND project_id = ?");
        p.push(Box::new(pid));
    }
    if let Some(st) = status.filter(|s| !s.trim().is_empty() && s != "all") {
        sql.push_str(" AND status = ?");
        p.push(Box::new(st));
    }
    sql.push_str(" ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC LIMIT 200");
    let mut stmt = conn.prepare(&sql)?;
    let refs: Vec<&dyn rusqlite::ToSql> = p.iter().map(|b| b.as_ref()).collect();
    let rows = stmt.query_map(refs.as_slice(), row_to_approval)?;
    let mut out = vec![];
    for r in rows { out.push(r?); }
    Ok(out)
}

pub fn decide_task_approval(
    approval_id: &str,
    decision: &str,
    note: &str,
    actor: &str,
) -> SqlResult<Option<TaskApproval>> {
    let conn = open()?;
    let Some(existing) = conn
        .query_row("SELECT * FROM task_approvals WHERE id=?1", params![approval_id], row_to_approval)
        .optional()?
    else {
        return Ok(None);
    };
    let status = match decision.trim().to_lowercase().as_str() {
        "approve" | "approved" => "approved",
        _ => "rejected",
    };
    let ts = now();
    conn.execute(
        "UPDATE task_approvals SET status=?1, decided_by=?2, decision_note=?3, decided_at=?4 WHERE id=?5",
        params![status, actor, note.trim(), ts, approval_id],
    )?;
    log_event(
        &conn,
        &existing.task_id,
        if status == "approved" { "gate_approved" } else { "gate_rejected" },
        None,
        None,
        actor,
        "ui",
        &format!("gate={} branch={} {}", existing.gate_key, existing.target_branch, note.trim()),
    )?;
    conn.query_row("SELECT * FROM task_approvals WHERE id=?1", params![approval_id], row_to_approval).optional()
}

pub fn check_gate(project_id: Option<String>, task_id: Option<String>, target_branch: &str) -> SqlResult<GateCheckResult> {
    let conn = open()?;
    let branch = target_branch.trim();
    let pid = if let Some(ref tid) = task_id {
        conn.query_row("SELECT project_id FROM tasks WHERE id=?1", params![tid], |r| r.get::<_, String>(0))
            .optional()?
            .unwrap_or_default()
    } else {
        project_id.unwrap_or_default()
    };
    let protected_raw: String = if !pid.is_empty() {
        conn.query_row("SELECT protected_branches FROM projects WHERE id=?1", params![pid], |r| r.get(0))
            .optional()?
            .unwrap_or_else(|| "main,master,prod".into())
    } else {
        "main,master,prod".into()
    };
    let is_protected = protected_raw
        .split(',')
        .map(|s| s.trim().to_lowercase())
        .any(|b| !b.is_empty() && b == branch.to_lowercase());
    if !is_protected {
        return Ok(GateCheckResult {
            allowed: true,
            requires_approval: false,
            target_branch: branch.to_string(),
            reason: format!("Branch '{branch}' is inside the autonomous integration zone."),
            approval_id: None,
        });
    }
    let approved_id: Option<String> = if let Some(ref tid) = task_id {
        conn.query_row(
            "SELECT id FROM task_approvals WHERE task_id=?1 AND status='approved' AND (target_branch='' OR LOWER(target_branch)=LOWER(?2)) ORDER BY decided_at DESC LIMIT 1",
            params![tid, branch],
            |r| r.get(0),
        ).optional()?
    } else if !pid.is_empty() {
        conn.query_row(
            "SELECT id FROM task_approvals WHERE project_id=?1 AND status='approved' AND (target_branch='' OR LOWER(target_branch)=LOWER(?2)) ORDER BY decided_at DESC LIMIT 1",
            params![pid, branch],
            |r| r.get(0),
        ).optional()?
    } else {
        None
    };
    if let Some(aid) = approved_id {
        Ok(GateCheckResult {
            allowed: true,
            requires_approval: true,
            target_branch: branch.to_string(),
            reason: format!("Approved for protected branch '{branch}' (gate {aid})."),
            approval_id: Some(aid),
        })
    } else {
        Ok(GateCheckResult {
            allowed: false,
            requires_approval: true,
            target_branch: branch.to_string(),
            reason: format!("Blocked by Jefecito workflow policy: protected branch '{branch}' requires explicit human confirmation in Jefecito."),
            approval_id: None,
        })
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn board_features_keep_only_known_keys() {
        assert_eq!(parse_features("git, Terminal,unknown,git"), vec!["git", "terminal"]);
        assert_eq!(parse_features("gates,epics"), vec!["epics", "gates"], "stable order");
        assert!(parse_features("").is_empty());
    }

    #[test]
    fn data_stamp_changes_with_any_board_write() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE tasks (id TEXT, updated_at TEXT); CREATE TABLE task_events (id INTEGER PRIMARY KEY, note TEXT);").unwrap();
        let a = stamp_of(&conn).unwrap();
        assert!(a.contains("projects:-"), "missing tables are tolerated: {a}");
        conn.execute("INSERT INTO tasks VALUES ('T1', '2026-12-09T10:00')", []).unwrap();
        let b = stamp_of(&conn).unwrap();
        assert_ne!(a, b, "new ticket");
        conn.execute("UPDATE tasks SET updated_at='2026-12-09T10:01' WHERE id='T1'", []).unwrap();
        let c = stamp_of(&conn).unwrap();
        assert_ne!(b, c, "edited ticket");
        conn.execute("INSERT INTO task_events (note) VALUES ('note')", []).unwrap();
        let d = stamp_of(&conn).unwrap();
        assert_ne!(c, d, "new event");
        assert_eq!(d, stamp_of(&conn).unwrap(), "no write, same stamp");
    }

    use super::*;
    use std::sync::Mutex;

    static ENV_LOCK: Mutex<()> = Mutex::new(());

    fn with_temp_db<F: FnOnce()>(name: &str, f: F) {
        let _guard = ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let db_file = std::env::temp_dir().join(format!(
            "jefecito_test_{}_{}.db",
            name,
            uuid::Uuid::new_v4().simple()
        ));
        let prev = std::env::var("JEFECITO_DB").ok();
        std::env::set_var("JEFECITO_DB", &db_file);
        f();
        match prev {
            Some(v) => std::env::set_var("JEFECITO_DB", v),
            None => std::env::remove_var("JEFECITO_DB"),
        }
        let _ = fs::remove_file(&db_file);
        let _ = fs::remove_file(db_file.with_extension("db-wal"));
        let _ = fs::remove_file(db_file.with_extension("db-shm"));
    }

    fn empty_patch() -> TaskPatch {
        TaskPatch {
            project_id: None,
            title: None,
            description: None,
            status: None,
            priority: None,
            kind: None,
            repo_path: None,
            branch: None,
            owner: None,
            source_harness: None,
            preferred_harness: None,
            preferred_model: None,
            session_id: None,
            acceptance: None,
            notes: None,
            claimed_by: None,
            lease_expires_at: None,
        }
    }

    #[test]
    fn add_task_note_appends_timestamped_entry_and_logs_note_event() {
        with_temp_db("note_event", || {
            let task = create_task(
                TaskInput {
                    project_id: None,
                    title: "Verify note logging".into(),
                    description: None,
                    status: Some("in_progress".into()),
                    priority: Some("P1".into()),
                    kind: None,
                    repo_path: None,
                    branch: None,
                    owner: None,
                    source_harness: None,
                    preferred_harness: None,
                    preferred_model: None,
                    session_id: None,
                    acceptance: None,
                    notes: None,
                    parent_id: None,
                },
                "tester",
                "test",
            )
            .expect("create task");

            let updated = add_task_note(&task.id, "Implemented parser + unit tests", true, "agent", "cli")
                .expect("add note")
                .expect("task exists");
            assert!(updated.notes.contains("Implemented parser + unit tests"));
            assert!(updated.notes.starts_with('['));

            let events = list_events(&task.id).expect("list events");
            let latest = events.first().expect("latest event");
            assert_eq!(latest.event_type, "note");
            assert_eq!(latest.actor, "agent");
            assert_eq!(latest.harness, "cli");
            assert_eq!(latest.note, "Implemented parser + unit tests");
        });
    }

    #[test]
    fn set_task_plan_upserts_logs_event_and_ignores_missing_task() {
        with_temp_db("task_plan", || {
            let task = create_task(
                TaskInput {
                    project_id: None,
                    title: "Plan holder".into(),
                    description: None,
                    status: Some("ready".into()),
                    priority: None,
                    kind: None,
                    repo_path: None,
                    branch: None,
                    owner: None,
                    source_harness: None,
                    preferred_harness: None,
                    preferred_model: None,
                    session_id: None,
                    acceptance: None,
                    notes: None,
                    parent_id: None,
                },
                "user",
                "ui",
            )
            .expect("create task");

            assert!(get_task_plan(&task.id).expect("read empty").is_none());

            let first = set_task_plan(&task.id, "# Plan\n\n- step one", "agent", "cli")
                .expect("set plan")
                .expect("task exists");
            assert_eq!(first.content, "# Plan\n\n- step one");
            assert_eq!(first.updated_by, "agent");

            let second = set_task_plan(&task.id, "# Plan v2", "user", "ui")
                .expect("replace plan")
                .expect("task exists");
            assert_eq!(second.content, "# Plan v2");
            assert_eq!(second.updated_harness, "ui");

            let events = list_events(&task.id).expect("list events");
            let latest = events.first().expect("latest event");
            assert_eq!(latest.event_type, "plan");
            assert_eq!(latest.note, "plan updated, Plan 2 (9 chars)", "a full rewrite is a new version");

            assert!(set_task_plan("NOPE-1", "x", "agent", "cli").expect("missing ok").is_none());
        });
    }

    #[test]
    fn plans_from_before_versions_become_plan_1() {
        with_temp_db("plan_backfill", || {
            let t = new_task("Old plan", "task", "ready", None);
            let conn = open().unwrap();
            conn.execute(
                "INSERT INTO task_plans (task_id, content, updated_by, updated_harness, updated_at) VALUES (?1, '# Old', 'agent', 'cli', '2026-01-01T00:00:00Z')",
                params![t.id],
            ).unwrap();
            init(&conn).unwrap();
            init(&conn).unwrap(); // runs again on every start: must not duplicate
            let list = list_plan_versions(&t.id).unwrap();
            assert_eq!(list.len(), 1);
            assert_eq!((list[0].major, list[0].minor, list[0].author.as_str(), list[0].created_at.as_str()), (1, 0, "agent", "2026-01-01T00:00:00Z"));
        });
    }

    #[test]
    fn plan_saves_are_kept_as_versions_and_amendments() {
        with_temp_db("plan_versions", || {
            let t = new_task("Versioned", "task", "ready", None);
            let v1 = "# Plan\n- a\n- b\n- c\n- d";
            set_task_plan_with(&t.id, v1, "agent", "cli", "first draft", PlanSaveMode::Auto).unwrap();
            // A small correction is an amendment; Auto decides by how much changed.
            set_task_plan_with(&t.id, "# Plan\n- a\n- b\n- c\n- d2", "user", "ui", "fix step d", PlanSaveMode::Auto).unwrap();
            // Saving the same text again adds nothing.
            set_task_plan_with(&t.id, "# Plan\n- a\n- b\n- c\n- d2", "user", "ui", "", PlanSaveMode::Auto).unwrap();
            // A forced amendment of a big change, then a forced new version of a small one.
            set_task_plan_with(&t.id, "# Other\n- x", "agent", "cli", "", PlanSaveMode::Amend).unwrap();
            set_task_plan_with(&t.id, "# Other\n- y", "agent", "cli", "new approach", PlanSaveMode::New).unwrap();
            set_task_plan_with(&t.id, "", "user", "ui", "", PlanSaveMode::Auto).unwrap();

            let list = list_plan_versions(&t.id).unwrap();
            let labels: Vec<String> = list.iter().map(|v| plan_version_label(v.major, v.minor)).collect();
            assert_eq!(labels, vec!["Plan 1", "Amend 1.1", "Amend 1.2", "Plan 2"], "cleared and unchanged saves add none");
            assert_eq!((list[1].reason.as_str(), list[1].author.as_str()), ("fix step d", "user"));
            assert!(list.iter().all(|v| v.content.is_none()), "the list leaves the text out");
            let one = get_plan_version(list[0].id).unwrap().unwrap();
            assert_eq!(one.content.as_deref(), Some(v1));
            assert_eq!(one.chars, v1.chars().count() as i64);
            assert!(list_events(&t.id).unwrap().iter().any(|e| e.note.starts_with("plan updated, Amend 1.1") && e.note.ends_with(": fix step d")));

            assert!(plan_change_share("a\nb", "a\nb") == 0.0);
            assert!(plan_change_share("a\nb", "c\nd") == 1.0);
            assert_eq!(PlanSaveMode::parse("new-version").unwrap(), PlanSaveMode::New);
            assert!(PlanSaveMode::parse("bogus").is_err());
            assert!(delete_task(&t.id).unwrap());
            assert!(list_plan_versions(&t.id).unwrap().is_empty(), "versions go with the ticket");
        });
    }

    #[test]
    fn update_task_logs_field_diff_and_skips_noop_blur() {
        with_temp_db("update_diff", || {
            let task = create_task(
                TaskInput {
                    project_id: None,
                    title: "Initial title".into(),
                    description: None,
                    status: Some("ready".into()),
                    priority: Some("P2".into()),
                    kind: None,
                    repo_path: None,
                    branch: None,
                    owner: None,
                    source_harness: None,
                    preferred_harness: None,
                    preferred_model: None,
                    session_id: None,
                    acceptance: None,
                    notes: None,
                    parent_id: None,
                },
                "user",
                "ui",
            )
            .expect("create task");

            let before_count = list_events(&task.id).expect("events").len();
            // No-op update (same title) should not log a phantom event
            let mut noop = empty_patch();
            noop.title = Some("Initial title".into());
            update_task(&task.id, noop, "user", "ui").expect("noop update");
            assert_eq!(list_events(&task.id).expect("events").len(), before_count);

            // Priority + branch update should log a readable diff summary
            let mut patch = empty_patch();
            patch.priority = Some("P0".into());
            patch.branch = Some("feat/JEF-123-updates".into());
            update_task(&task.id, patch, "user", "ui").expect("real update");

            let events = list_events(&task.id).expect("events");
            assert_eq!(events.len(), before_count + 1);
            assert_eq!(events[0].event_type, "updated");
            assert!(events[0].note.contains("priority: normal -> urgent"));
            assert!(events[0].note.contains("branch: feat/JEF-123-updates"));
        });
    }

    #[test]
    fn reorder_tasks_saves_column_order_and_listing_follows_it() {
        with_temp_db("reorder_tasks", || {
            let mk = |title: &str, status: &str| create_task(
                TaskInput {
                    project_id: None,
                    title: title.into(),
                    description: None,
                    status: Some(status.into()),
                    priority: None,
                    kind: None,
                    repo_path: None,
                    branch: None,
                    owner: None,
                    source_harness: None,
                    preferred_harness: None,
                    preferred_model: None,
                    session_id: None,
                    acceptance: None,
                    notes: None,
                    parent_id: None,
                },
                "user",
                "ui",
            ).expect("create task");
            let a = mk("Alpha", "backlog");
            let b = mk("Bravo", "backlog");
            let c = mk("Charlie", "backlog");
            let pid = a.project_id.clone();

            // Dragged order: Charlie, Alpha, Bravo.
            let order = vec![c.id.clone(), a.id.clone(), b.id.clone()];
            reorder_tasks(&pid, "backlog", &order).expect("reorder");

            let backlog = |pid: &str| -> Vec<String> {
                list_tasks(None, None, None, Some(pid.to_string()))
                    .expect("list")
                    .into_iter()
                    .filter(|t| t.status == "backlog")
                    .map(|t| t.id)
                    .collect()
            };
            assert_eq!(backlog(&pid), order, "board keeps the dragged order");

            // Reordering a different column must not disturb this one.
            reorder_tasks(&pid, "ready", &[]).expect("reorder empty");
            assert_eq!(backlog(&pid), order, "other columns are independent");

            // Moving a reordered ticket to another column resets its stale board_position.
            let moved = update_task(
                &b.id,
                TaskPatch { status: Some("ready".into()), ..Default::default() },
                "user",
                "ui",
            )
            .expect("move")
            .expect("task exists");
            assert_eq!(moved.board_position, 0, "moving to a new column clears the old column index");
        });
    }

    #[test]
    fn server_room_health_counts_the_basement() {
        with_temp_db("health", || {
            let p = create_project(ProjectInput { name: "Secret".into(), description: None, paths: None, ticket_prefix: None }).expect("project");
            set_project_hidden(&p.id, true).expect("hide");
            let t = create_task(
                TaskInput {
                    project_id: Some(p.id.clone()), title: "Gone".into(), description: None, status: None, priority: None,
                    kind: None, repo_path: None, branch: None, owner: None, source_harness: None, preferred_harness: None,
                    preferred_model: None, session_id: None, acceptance: None, notes: None, parent_id: None,
                },
                "user",
                "ui",
            ).expect("task");
            delete_task(&t.id).expect("delete");
            let h = crate::health::check();
            assert!(h.db_ok, "a fresh database passes quick_check");
            assert!(h.db_bytes > 0);
            assert_eq!((h.trash, h.hidden_boards, h.tickets), (1, 1, 0));
        });
    }

    #[test]
    fn boards_go_underground_and_come_back_up() {
        with_temp_db("underground", || {
            let p = create_project(ProjectInput { name: "Secret".into(), description: None, paths: None, ticket_prefix: None }).expect("project");
            assert!(!p.hidden, "new boards are visible");
            assert!(set_project_hidden(&p.id, true).expect("hide").expect("exists").hidden);
            assert!(list_projects().expect("list").iter().find(|x| x.id == p.id).expect("still listed").hidden, "hidden boards stay in the data");
            assert!(!set_project_hidden(&p.id, false).expect("show").expect("exists").hidden);
            assert!(set_project_hidden("PRJ-NOPE", true).expect("missing").is_none());
        });
    }

    #[test]
    fn plan_periods_hold_goals_and_tickets_over_dates() {
        with_temp_db("periods", || {
            let input = |t: &str, a: &str, b: &str| PeriodInput { title: t.into(), start_date: a.into(), end_date: b.into(), color: None, note: Some(" focus ".into()) };
            assert!(create_period(&input("Bad", "2027-01-10", "2027-01-01")).unwrap_err().contains("before"));
            assert!(create_period(&input("Bad", "Jan", "2027-01-01")).unwrap_err().contains("date"));
            assert!(create_period(&input("  ", "2027-01-01", "2027-01-02")).is_err());

            let q1 = create_period(&input("Q1 launch", "2027-01-01", "2027-03-31")).expect("q1");
            let sprint = create_period(&input("Sprint 1", "2027-01-04", "2027-01-15")).expect("sprint");
            assert_eq!((q1.note.as_str(), q1.color.as_str()), ("focus", "#2563EB"));
            let task = new_task("Ship login", "task", "ready", None);
            let goal = add_priority_goal("Launch", None).expect("goal");

            let linked = set_period_link(&q1.id, "task", &task.id, true).unwrap().unwrap();
            assert_eq!(linked.task_ids, vec![task.id.clone()]);
            assert_eq!(set_period_link(&q1.id, "goal", &goal.id, true).unwrap().unwrap().goal_ids, vec![goal.id.clone()]);
            assert_eq!(set_period_link(&q1.id, "task", &task.id, true).unwrap().unwrap().task_ids.len(), 1, "linking twice is a no-op");
            assert!(set_period_link(&q1.id, "task", "NOPE-1", true).is_err());
            assert!(set_period_link(&q1.id, "epic", &task.id, true).is_err());
            assert!(set_period_link("PER-NOPE", "task", &task.id, true).unwrap().is_none());

            let on = periods_on("2027-01-05").unwrap();
            assert_eq!(on.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), vec![q1.id.as_str(), sprint.id.as_str()], "overlapping periods both apply");
            assert_eq!(periods_on("2027-03-31").unwrap().len(), 1, "end date is inclusive");

            let moved = update_period(&sprint.id, &input("Sprint 1b", "2027-01-18", "2027-01-29")).unwrap().unwrap();
            assert_eq!((moved.title.as_str(), moved.start_date.as_str()), ("Sprint 1b", "2027-01-18"));
            assert!(set_period_link(&q1.id, "task", &task.id, false).unwrap().unwrap().task_ids.is_empty());
            assert!(delete_period(&q1.id).unwrap());
            assert!(get_task(&task.id).unwrap().is_some(), "deleting a period keeps its tickets");
            assert_eq!(list_periods().unwrap().len(), 1);
        });
    }

    #[test]
    fn column_tickets_back_the_column_terminal_and_stay_off_the_board() {
        with_temp_db("column_ticket", || {
            let p = create_project(ProjectInput { name: "Cols".into(), description: None, paths: None, ticket_prefix: None }).expect("project");
            let col = project_statuses(&open().unwrap(), &p.id).unwrap()[0].clone();
            let t = column_ticket(&p.id, &col.key, "user").expect("column ticket");
            assert_eq!(t.kind, COLUMN_KIND);
            assert!(t.title.contains(&col.label));
            assert_eq!(column_ticket(&p.id, &col.key, "user").expect("again").id, t.id, "one ticket per column");
            assert!(column_ticket(&p.id, "no_such_column", "user").is_err());

            assert!(list_tasks(None, None, None, Some(p.id.clone())).unwrap().iter().all(|x| x.id != t.id), "not a card");
            assert_eq!(stats(Some(p.id.clone())).unwrap().total, 0, "not counted");
            assert!(next_task(None, Some(p.id.clone()), None).unwrap().is_none(), "never handed out as work");
            assert!(get_task(&t.id).unwrap().is_some(), "the terminal can still open it");
            let listed = list_column_terminals(&p.id).unwrap();
            assert_eq!((listed.len(), listed[0].status_key.as_str(), listed[0].task_id.as_str()), (1, col.key.as_str(), t.id.as_str()));
        });
    }

    #[test]
    fn curiosity_is_off_by_default_budgeted_and_proposals_wait_for_a_person() {
        with_temp_db("curiosity", || {
            let p = create_project(ProjectInput { name: "Lab".into(), description: None, paths: None, ticket_prefix: None }).expect("project");
            assert!(!p.curiosity_enabled, "curiosity starts off");
            let err = create_proposal(&p.id, "Try a faster index", "", "agent", "claude").unwrap_err();
            assert!(err.contains("off"), "{err}");

            let on = set_project_curiosity(&p.id, true, "perf\nsecurity", 2).expect("set").expect("exists");
            assert!(on.curiosity_enabled && on.curiosity_budget == 2 && on.curiosity_topics == "perf\nsecurity");
            let a = create_proposal(&p.id, "Try a faster index", "Benchmarks first", "agent", "claude").expect("first");
            assert_eq!(a.kind, PROPOSAL_KIND);
            create_proposal(&p.id, "Audit deps", "", "agent", "claude").expect("second");
            assert!(create_proposal(&p.id, "Third", "", "agent", "claude").unwrap_err().contains("budget"));
            let today = curiosity_today(&p.id).expect("today").expect("exists");
            assert_eq!((today.used, today.budget), (2, 2));

            // Agents never pick a proposal as work until a person accepts it.
            assert!(next_task(None, Some(p.id.clone()), None).expect("next").is_none());
            let accepted = accept_proposal(&a.id, "user").expect("accept").expect("exists");
            assert_eq!(accepted.kind, "task");
            assert!(accept_proposal(&a.id, "user").expect("again").is_none(), "only proposals can be accepted");
            assert_eq!(next_task(None, Some(p.id.clone()), None).expect("next").expect("accepted is work").id, a.id);

            assert_eq!(set_project_curiosity(&p.id, false, "", 99).expect("off").expect("exists").curiosity_budget, MAX_CURIOSITY_BUDGET);
        });
    }

    #[test]
    fn delete_moves_to_trash_and_restore_brings_everything_back() {
        with_temp_db("trash_roundtrip", || {
            let mk = |title: &str, parent: Option<String>| create_task(
                TaskInput {
                    project_id: None, title: title.into(), description: None, status: Some("ready".into()),
                    priority: None, kind: None, repo_path: None, branch: None, owner: None, source_harness: None,
                    preferred_harness: None, preferred_model: None, session_id: None, acceptance: None, notes: None,
                    parent_id: parent,
                },
                "user",
                "ui",
            ).expect("create task");
            let parent = mk("Parent", None);
            let child = mk("Child", Some(parent.id.clone()));
            add_task_step(&parent.id, "First step", "", "agent", "cli").expect("step").expect("task exists");
            set_task_plan(&parent.id, "# Plan", "agent", "cli").expect("plan");

            assert!(delete_task(&parent.id).expect("delete"));
            assert!(get_task(&parent.id).expect("get").is_none(), "gone from the board");
            assert!(get_task(&child.id).expect("get").expect("child kept").parent_id.is_none(), "child becomes top-level");
            let trash = list_trash(None).expect("list");
            assert_eq!(trash.len(), 1);
            assert_eq!(trash[0].task_id, parent.id);
            assert_eq!(trash[0].title, "Parent");

            let back = restore_from_trash(&parent.id, "user", "ui").expect("restore").expect("was in trash");
            assert_eq!(back.title, "Parent");
            assert_eq!(back.status, "ready");
            assert_eq!(list_task_steps(&parent.id).expect("steps").len(), 1, "steps come back");
            assert_eq!(get_task_plan(&parent.id).expect("plan").map(|p| p.content), Some("# Plan".into()));
            assert_eq!(get_task(&child.id).expect("get").expect("child").parent_id, Some(parent.id.clone()), "child re-parented");
            assert!(list_trash(None).expect("list").is_empty(), "restore empties the trash entry");
            assert!(restore_from_trash(&parent.id, "user", "ui").expect("second restore").is_none());

            assert!(delete_task(&child.id).expect("delete child"));
            assert_eq!(purge_trash(None, None).expect("purge"), 1);
            assert!(list_trash(None).expect("list").is_empty());
            assert!(restore_from_trash(&child.id, "user", "ui").expect("restore purged").is_none(), "purged is gone for good");
        });
    }

    #[test]
    fn archive_is_manual_keeps_tickets_and_restores() {
        with_temp_db("archive_manual", || {
            let mk = |title: &str, status: &str| create_task(
                TaskInput {
                    project_id: None,
                    title: title.into(),
                    description: None,
                    status: Some(status.into()),
                    priority: None,
                    kind: None,
                    repo_path: None,
                    branch: None,
                    owner: None,
                    source_harness: None,
                    preferred_harness: None,
                    preferred_model: None,
                    session_id: None,
                    acceptance: None,
                    notes: None,
                    parent_id: None,
                },
                "user",
                "ui",
            ).expect("create task");
            let done = mk("Finished", "done");
            let open_task = mk("Still open", "ready");
            assert!(done.archived_at.is_none(), "finishing a ticket never archives it");

            // Only finished tickets are archived; open ones are skipped.
            let n = set_tasks_archived(&[done.id.clone(), open_task.id.clone()], true, "user", "ui").expect("archive");
            assert_eq!(n, 1);
            let archived = get_task(&done.id).expect("get").expect("still exists");
            assert!(archived.archived_at.is_some());
            assert_eq!(archived.status, "done");
            assert!(get_task(&open_task.id).expect("get").expect("exists").archived_at.is_none());
            assert_eq!(list_events(&done.id).expect("events")[0].event_type, "archived");
            // Archiving again is a no-op.
            assert_eq!(set_tasks_archived(&[done.id.clone()], true, "user", "ui").expect("again"), 0);

            // Restore puts it back on the board, still done.
            assert_eq!(set_tasks_archived(&[done.id.clone()], false, "user", "ui").expect("restore"), 1);
            let restored = get_task(&done.id).expect("get").expect("exists");
            assert!(restored.archived_at.is_none());
            assert_eq!(restored.status, "done");
            assert_eq!(list_events(&done.id).expect("events")[0].event_type, "unarchived");

            // Reopening an archived ticket brings it back to the board.
            set_tasks_archived(&[done.id.clone()], true, "user", "ui").expect("archive");
            let mut patch = empty_patch();
            patch.status = Some("ready".into());
            update_task(&done.id, patch, "user", "ui").expect("reopen");
            let reopened = get_task(&done.id).expect("get").expect("exists");
            assert!(reopened.archived_at.is_none());
        });
    }

    #[test]
    fn migrate_project_statuses_moves_tickets_and_logs_events() {
        with_temp_db("migrate_statuses", || {
            let proj = create_project(ProjectInput {
                name: "Migration Project".into(),
                description: None,
                paths: None,
                ticket_prefix: Some("MIG".into()),
            })
            .expect("create project");

            let t1 = create_task(
                TaskInput {
                    project_id: Some(proj.id.clone()),
                    title: "Move from blocked".into(),
                    description: None,
                    status: Some("blocked".into()),
                    priority: Some("P1".into()),
                    kind: None,
                    repo_path: None,
                    branch: None,
                    owner: None,
                    source_harness: None,
                    preferred_harness: None,
                    preferred_model: None,
                    session_id: None,
                    acceptance: None,
                    notes: None,
                    parent_id: None,
                },
                "user",
                "ui",
            )
            .expect("create task 1");

            let new_statuses = vec![
                ProjectStatus { key: "todo".into(), label: "To Do".into(), color: "#2F5DA9".into(), description: "".into(), position: 0, is_done: false, is_cancelled: false, wip_limit: 0 },
                ProjectStatus { key: "doing".into(), label: "Doing".into(), color: "#C2410C".into(), description: "".into(), position: 1, is_done: false, is_cancelled: false, wip_limit: 0 },
                ProjectStatus { key: "done".into(), label: "Done".into(), color: "#2F7A4F".into(), description: "".into(), position: 2, is_done: true, is_cancelled: false, wip_limit: 0 },
            ];
            let mut migrations = std::collections::HashMap::new();
            migrations.insert("blocked".to_string(), "doing".to_string());

            let updated_proj = set_project_statuses_with_migration(&proj.id, new_statuses, migrations, "user", "ui")
                .expect("migrate")
                .expect("project exists");
            assert_eq!(updated_proj.statuses.len(), 3);

            let reloaded = get_task(&t1.id).expect("get task").expect("exists");
            assert_eq!(reloaded.status, "doing");

            let events = list_events(&t1.id).expect("events");
            assert_eq!(events[0].event_type, "status_changed");
            assert_eq!(events[0].from_status.as_deref(), Some("blocked"));
            assert_eq!(events[0].to_status.as_deref(), Some("doing"));
            assert!(events[0].note.contains("Migrated via board column settings"));
        });
    }

    #[test]
    fn create_tasks_bulk_inserts_atomically_and_logs_audit_note() {
        with_temp_db("bulk_create", || {
            let proj = create_project(ProjectInput {
                name: "Bulk Project".into(),
                description: None,
                paths: None,
                ticket_prefix: Some("BLK".into()),
            })
            .expect("create project");

            let created = create_tasks_bulk(
                vec![
                    TaskInput {
                        project_id: Some(proj.id.clone()),
                        title: "First bulk ticket".into(),
                        description: Some("Details 1".into()),
                        status: Some("ready".into()),
                        priority: Some("P1".into()),
                        kind: None,
                        repo_path: None,
                        branch: None,
                        owner: None,
                        source_harness: None,
                        preferred_harness: None,
                        preferred_model: None,
                        session_id: None,
                        acceptance: None,
                        notes: None,
                        parent_id: None,
                    },
                    TaskInput {
                        project_id: Some(proj.id.clone()),
                        title: "   ".into(), // blank should be skipped safely
                        description: None,
                        status: Some("ready".into()),
                        priority: None,
                        kind: None,
                        repo_path: None,
                        branch: None,
                        owner: None,
                        source_harness: None,
                        preferred_harness: None,
                        preferred_model: None,
                        session_id: None,
                        acceptance: None,
                        notes: None,
                        parent_id: None,
                    },
                    TaskInput {
                        project_id: Some(proj.id.clone()),
                        title: "Second bulk ticket".into(),
                        description: None,
                        status: Some("done".into()),
                        priority: Some("P2".into()),
                        kind: None,
                        repo_path: None,
                        branch: None,
                        owner: None,
                        source_harness: None,
                        preferred_harness: None,
                        preferred_model: None,
                        session_id: None,
                        acceptance: None,
                        notes: None,
                        parent_id: None,
                    },
                ],
                "user",
                "ui",
            )
            .expect("bulk create");

            assert_eq!(created.len(), 2);
            assert!(created[0].id.starts_with("BLK-"));
            assert_eq!(created[0].priority, "high");
            assert_eq!(created[1].status, "done");
            assert!(created[1].completed_at.is_some());

            let events = list_events(&created[0].id).expect("events");
            assert_eq!(events[0].event_type, "created");
            assert!(events[0].note.contains("Bulk import (batch of 2)"));
        });
    }

    fn new_task(title: &str, kind: &str, status: &str, parent: Option<&str>) -> Task {
        create_task(
            TaskInput {
                project_id: None,
                title: title.into(),
                description: None,
                status: Some(status.into()),
                priority: Some("P1".into()),
                kind: Some(kind.into()),
                repo_path: None,
                branch: None,
                owner: None,
                source_harness: None,
                preferred_harness: None,
                preferred_model: None,
                session_id: None,
                acceptance: None,
                notes: None,
                parent_id: parent.map(str::to_string),
            },
            "tester",
            "test",
        )
        .expect("create task")
    }

    #[test]
    fn epic_children_progress_order_and_detach_on_delete() {
        with_temp_db("epic_progress", || {
            let epic = new_task("Checkout redesign", "epic", "backlog", None);
            let a = new_task("API endpoints", "task", "ready", Some(&epic.id));
            let b = new_task("Data migration", "task", "done", Some(&epic.id));
            let c = new_task("Dropped idea", "task", "cancelled", Some(&epic.id));
            assert_eq!(a.parent_id.as_deref(), Some(epic.id.as_str()));
            let kids: Vec<String> = list_children(&epic.id).unwrap().into_iter().map(|t| t.id).collect();
            assert_eq!(kids, vec![a.id.clone(), b.id.clone(), c.id.clone()], "children keep creation order");
            let e = get_task(&epic.id).unwrap().unwrap();
            assert_eq!((e.child_done, e.child_count), (1, 2), "cancelled children do not count");
            assert!(list_tasks(None, None, None, None).unwrap().iter().any(|t| t.id == epic.id && t.child_count == 2));
            assert!(delete_task(&epic.id).unwrap());
            assert_eq!(get_task(&a.id).unwrap().unwrap().parent_id, None, "children survive as top-level tickets");
        });
    }

    #[test]
    fn set_parent_rejects_cycles_depth_and_other_projects() {
        with_temp_db("epic_rules", || {
            let epic = new_task("Epic", "epic", "backlog", None);
            let story = new_task("Story", "task", "backlog", Some(&epic.id));
            let sub = new_task("Subtask", "task", "backlog", Some(&story.id));
            let err = |r: SqlResult<Option<Task>>| r.err().map(|e| e.to_string()).unwrap_or_default();
            assert!(err(set_task_parent(&epic.id, Some(sub.id.clone()), "t", "test")).contains("cycle"));
            assert!(err(set_task_parent(&epic.id, Some(epic.id.clone()), "t", "test")).contains("cycle"));
            let loose = new_task("Loose", "task", "backlog", None);
            assert!(err(set_task_parent(&loose.id, Some(sub.id.clone()), "t", "test")).contains("too deep"));
            assert!(create_task(
                TaskInput { project_id: None, title: "Too deep".into(), description: None, status: None, priority: None, kind: None,
                    repo_path: None, branch: None, owner: None, source_harness: None, preferred_harness: None, preferred_model: None, session_id: None, acceptance: None, notes: None,
                    parent_id: Some(sub.id.clone()) },
                "t", "test").is_err());
            let other = create_project(ProjectInput { name: "Other".into(), description: None, paths: None, ticket_prefix: None }).unwrap();
            let foreign = create_task(
                TaskInput { project_id: Some(other.id.clone()), title: "Foreign".into(), description: None, status: None, priority: None, kind: None,
                    repo_path: None, branch: None, owner: None, source_harness: None, preferred_harness: None, preferred_model: None, session_id: None, acceptance: None, notes: None, parent_id: None },
                "t", "test").unwrap();
            assert!(err(set_task_parent(&foreign.id, Some(epic.id.clone()), "t", "test")).contains("another project"));
            let moved = set_task_parent(&loose.id, Some(story.id.clone()), "t", "test").unwrap().unwrap();
            assert_eq!(moved.parent_id.as_deref(), Some(story.id.as_str()));
            assert_eq!(moved.position, 1, "appended after existing sibling");
            let cleared = set_task_parent(&loose.id, Some(" ".into()), "t", "test").unwrap().unwrap();
            assert_eq!(cleared.parent_id, None);
            assert!(list_events(&loose.id).unwrap().iter().any(|e| e.note == "parent cleared"));
        });
    }

    #[test]
    fn ticket_steps_add_update_reorder_and_count_on_the_card() {
        with_temp_db("task_steps", || {
            let t = new_task("Ship login", "task", "ready", None);
            let a = add_task_step(&t.id, "Write the API", "", "user", "ui").unwrap().unwrap();
            let b = add_task_step(&t.id, " Build the form ", "claude", "user", "ui").unwrap().unwrap();
            let c = add_task_step(&t.id, "Old idea", "", "user", "ui").unwrap().unwrap();
            assert!(add_task_step(&t.id, "   ", "", "user", "ui").unwrap().is_none(), "blank title");
            assert!(add_task_step("JEF-NOPE", "x", "", "user", "ui").unwrap().is_none(), "missing ticket");
            assert_eq!((a.position, b.position, b.title.as_str(), b.harness.as_str()), (0, 1, "Build the form", "claude"));

            let done = update_task_step(&a.id, StepPatch { status: Some("complete".into()), ..Default::default() }, "agent", "cli").unwrap().unwrap();
            assert_eq!(done.status, "done");
            assert!(done.done_at.is_some());
            update_task_step(&c.id, StepPatch { status: Some("skip".into()), ..Default::default() }, "user", "ui").unwrap();
            assert!(update_task_step(&b.id, StepPatch { status: Some("bogus".into()), ..Default::default() }, "u", "ui").is_err());
            let reopened = update_task_step(&a.id, StepPatch { status: Some("todo".into()), note: Some("redo".into()), ..Default::default() }, "u", "ui").unwrap().unwrap();
            assert_eq!((reopened.done_at, reopened.note.as_str()), (None, "redo"));
            update_task_step(&a.id, StepPatch { status: Some("done".into()), ..Default::default() }, "u", "ui").unwrap();

            let card = get_task(&t.id).unwrap().unwrap();
            assert_eq!((card.step_done, card.step_count), (1, 2), "skipped steps do not count");
            assert!(list_events(&t.id).unwrap().iter().any(|e| e.note == "step done: Write the API"));

            let order: Vec<String> = reorder_task_steps(&t.id, &[c.id.clone(), "ST-NOPE".into(), a.id.clone()]).unwrap().into_iter().map(|s| s.id).collect();
            assert_eq!(order, vec![c.id.clone(), a.id.clone(), b.id.clone()], "unlisted steps keep their place after");

            assert!(delete_task_step(&b.id).unwrap());
            assert!(!delete_task_step(&b.id).unwrap());
            assert!(delete_task(&t.id).unwrap());
            assert!(list_task_steps(&t.id).unwrap().is_empty(), "steps go with the ticket");
        });
    }

    #[test]
    fn moving_an_epic_to_another_project_brings_its_subtree() {
        with_temp_db("epic_move", || {
            let epic = new_task("Checkout", "epic", "in_progress", None);
            let story = new_task("API", "task", "ready", Some(&epic.id));
            let sub = new_task("Endpoint", "task", "done", Some(&story.id));
            let stays = new_task("Docs", "task", "ready", Some(&epic.id));
            let bystander = new_task("Unrelated", "task", "ready", None);
            let other = create_project(ProjectInput { name: "Other".into(), description: None, paths: None, ticket_prefix: None }).unwrap();
            let other2 = create_project(ProjectInput { name: "Other 2".into(), description: None, paths: None, ticket_prefix: None }).unwrap();
            let move_to = |id: &str, pid: &str| {
                let mut patch = empty_patch();
                patch.project_id = Some(pid.to_string());
                update_task(id, patch, "user", "ui").unwrap().unwrap()
            };

            // A story moved alone leaves its epic; its subtask goes with it.
            let moved = move_to(&story.id, &other2.id);
            assert_eq!(moved.parent_id, None, "leaves its parent in the old project");
            let u = get_task(&sub.id).unwrap().unwrap();
            assert_eq!((u.project_id.as_str(), u.parent_id.as_deref()), (other2.id.as_str(), Some(story.id.as_str())));
            assert_eq!(get_task(&epic.id).unwrap().unwrap().child_count, 1, "epic keeps only Docs");
            assert!(list_events(&sub.id).unwrap().iter().any(|e| e.note == format!("moved project with {}", story.id)));

            // Moving the epic brings every remaining child, links intact.
            let e = move_to(&epic.id, &other.id);
            assert_eq!(e.project_id, other.id);
            let d = get_task(&stays.id).unwrap().unwrap();
            assert_eq!((d.project_id.as_str(), d.parent_id.as_deref()), (other.id.as_str(), Some(epic.id.as_str())));
            assert_eq!(get_task(&epic.id).unwrap().unwrap().child_count, 1);
            assert_eq!(get_task(&sub.id).unwrap().unwrap().project_id, other2.id, "already-moved subtree untouched");
            assert_ne!(get_task(&bystander.id).unwrap().unwrap().project_id, other.id, "unrelated tickets stay");
        });
    }

    #[test]
    fn next_skips_epics_and_parents_and_can_scope_to_an_epic() {
        with_temp_db("epic_next", || {
            let epic = new_task("Epic", "epic", "ready", None);
            let parent = new_task("Parent", "task", "ready", None);
            let _child_of_parent = new_task("Leaf of parent", "task", "backlog", Some(&parent.id));
            let other = new_task("Unrelated", "task", "ready", None);
            let leaf = new_task("Epic leaf", "task", "backlog", Some(&epic.id));
            let n = next_task(None, None, None).unwrap().unwrap();
            assert_eq!(n.id, other.id, "epic and parent are ready but not claimable");
            let scoped = next_task(None, None, Some(epic.id.clone())).unwrap().unwrap();
            assert_eq!(scoped.id, leaf.id);
            assert!(next_task(None, None, Some("PLA-NOPE".into())).is_err());
        });
    }


    #[test]
    fn deployments_dedupe_synced_records_and_report_latest_per_env() {
        with_temp_db("deploys", || {
            let pid = list_projects().unwrap()[0].id.clone();
            let input = |sha: &str, env: &str, at: &str, ext: &str| DeploymentInput {
                project_id: pid.clone(), repo: "api".into(), environment: Some(env.into()), commit_sha: sha.into(),
                deployed_at: Some(at.into()), source: Some(if ext.is_empty() { "manual" } else { "github" }.into()),
                external_id: Some(ext.into()), actor: None, url: None, note: None,
            };
            let first = record_deployment(input("aaaaaaa1", "Prod", "2026-12-01T10:00:00Z", "gh-1")).unwrap().unwrap();
            assert_eq!(first.environment, "prod", "environment is normalized");
            assert!(record_deployment(input("aaaaaaa1", "prod", "2026-12-01T10:00:00Z", "gh-1")).unwrap().is_none(), "same GitHub deployment is ignored");
            record_deployment(input("bbbbbbb2", "prod", "2026-12-05T10:00:00Z", "")).unwrap().unwrap();
            record_deployment(input("bbbbbbb2", "prod", "2026-12-05T10:00:00Z", "")).unwrap().unwrap();
            record_deployment(input("ccccccc3", "staging", "2026-12-06T10:00:00Z", "")).unwrap().unwrap();
            assert_eq!(list_deployments(&pid, None, Some("PROD".into()), 50).unwrap().len(), 3, "manual records are never deduped");
            let latest = latest_deployments(&pid).unwrap();
            let prod = latest.iter().find(|d| d.environment == "prod").unwrap();
            assert_eq!(prod.commit_sha, "bbbbbbb2");
            assert_eq!(latest.len(), 2);
            assert!(record_deployment(input("HEAD", "prod", "", "")).is_err(), "refs must be resolved to a SHA first");
            let mut bad = input("ddddddd4", "prod", "", "");
            bad.project_id = "PRJ-NOPE".into();
            assert!(record_deployment(bad).is_err());
        });
    }

    #[test]
    fn priority_aliases_map_to_word_keys() {
        assert_eq!(normalize_priority("P0"), Some("urgent"));
        assert_eq!(normalize_priority(" Critical "), Some("urgent"));
        assert_eq!(normalize_priority("p1"), Some("high"));
        assert_eq!(normalize_priority("medium"), Some("normal"));
        assert_eq!(normalize_priority("P3"), Some("low"));
        assert_eq!(normalize_priority("whenever"), None);
    }

    #[test]
    fn tasks_store_words_reject_unknown_and_sort_urgent_first() {
        with_temp_db("priority_words", || {
            let a = new_task("A", "task", "ready", None); // created with "P1"
            assert_eq!(a.priority, "high");
            let mut bad = empty_patch();
            bad.priority = Some("whenever".into());
            assert!(update_task(&a.id, bad, "user", "ui").is_err(), "unknown priority must be rejected");
            let b = new_task("B", "task", "ready", None);
            let mut up = empty_patch();
            up.priority = Some("urgent".into());
            update_task(&b.id, up, "user", "ui").expect("update");
            let ids: Vec<String> = list_tasks(Some("ready".into()), None, None, None).unwrap().into_iter().map(|t| t.id).collect();
            assert_eq!(ids, vec![b.id.clone(), a.id.clone()]);
        });
    }

    const PNG_1PX: &[u8] = &[
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
        0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89,
    ];

    #[test]
    fn screens_sniff_images_and_normalize_kinds() {
        use crate::screens::{normalize_kind, sniff_image};
        assert_eq!(sniff_image(PNG_1PX), Some(("png", "image/png")));
        assert_eq!(sniff_image(&[0xFF, 0xD8, 0xFF, 0xE0]), Some(("jpg", "image/jpeg")));
        assert_eq!(sniff_image(b"GIF89a..."), Some(("gif", "image/gif")));
        assert_eq!(sniff_image(b"RIFF\0\0\0\0WEBPVP8 "), Some(("webp", "image/webp")));
        assert_eq!(sniff_image(b"[core]\nsecret=1"), None);
        assert_eq!(normalize_kind("Before"), "before");
        assert_eq!(normalize_kind("misc"), "other");
        assert_eq!(normalize_kind("anything"), "after");
    }

    #[test]
    fn task_carries_latest_agent_plan_screen_and_update_events() {
        with_temp_db("activity_ids", || {
            let t = new_task("Chips", "task", "ready", None);
            let fresh = get_task(&t.id).unwrap().unwrap();
            assert_eq!((fresh.plan_event_id, fresh.screen_event_id, fresh.update_event_id), (0, 0, 0));

            // Changes made in the app itself (harness ui*) never raise a chip.
            set_task_plan(&t.id, "# mine", "user", "ui").unwrap();
            add_task_note(&t.id, "my note", true, "user", "ui").unwrap();
            crate::screens::add_screen(&t.id, PNG_1PX, "before", "", "user", "ui-paste").unwrap();
            let own = get_task(&t.id).unwrap().unwrap();
            assert_eq!((own.plan_event_id, own.screen_event_id, own.update_event_id), (0, 0, 0));

            set_task_plan(&t.id, "# agent plan", "agent", "cli").unwrap();
            add_task_note(&t.id, "progress", true, "agent", "cli").unwrap();
            crate::screens::add_screen(&t.id, PNG_1PX, "after", "", "agent", "cli").unwrap();
            let got = list_tasks(None, None, None, None).unwrap().into_iter().find(|x| x.id == t.id).unwrap();
            let ev = list_events(&t.id).unwrap();
            let last = |ty: &str| ev.iter().filter(|e| e.event_type == ty && e.harness == "cli").map(|e| e.id).max().unwrap();
            assert_eq!(got.plan_event_id, last("plan"));
            assert_eq!(got.screen_event_id, last("screen"));
            assert_eq!(got.update_event_id, last("note"));
        });
    }

    #[test]
    fn screens_store_files_beside_the_db_and_clean_up() {
        use crate::screens::*;
        with_temp_db("screens", || {
            let t = new_task("UI change", "task", "ready", None);
            let before = add_screen(&t.id, PNG_1PX, "before", " old header ", "agent", "cli").unwrap().unwrap();
            assert_eq!((before.kind.as_str(), before.caption.as_str(), before.mime.as_str()), ("before", "old header", "image/png"));
            let file = task_dir(&t.id).join(&before.file_name);
            assert!(file.is_file(), "image saved under attachments/<ticket>/");
            assert!(screen_data_url(&before.id).unwrap().unwrap().starts_with("data:image/png;base64,iVBOR"));

            // Not an image, and an unknown ticket
            assert!(add_screen(&t.id, b"hello", "after", "", "a", "h").is_err());
            assert!(add_screen("JEF-NOPE", PNG_1PX, "after", "", "a", "h").unwrap().is_none());

            // base64 with a data URL prefix, then a kind/caption change
            let b64 = format!("data:image/png;base64,{}", base64::Engine::encode(&base64::engine::general_purpose::STANDARD, PNG_1PX));
            let after = add_screen_base64(&t.id, &b64, "after", "", "user", "ui").unwrap().unwrap();
            let moved = update_screen(&after.id, "other", "spare").unwrap().unwrap();
            assert_eq!((moved.kind.as_str(), moved.caption.as_str()), ("other", "spare"));
            assert_eq!(list_screens(&t.id).unwrap().len(), 2);
            assert!(list_events(&t.id).unwrap().iter().any(|e| e.event_type == "screen" && e.note.contains("before screenshot added: old header")));

            assert!(delete_screen(&before.id, "user", "ui").unwrap());
            assert!(!file.exists(), "file removed with its row");
            assert!(delete_task(&t.id).unwrap());
            assert!(!task_dir(&t.id).exists(), "ticket folder removed with the ticket");
            assert!(list_screens(&t.id).unwrap().is_empty());
        });
    }

    #[test]
    fn cards_get_their_screenshot_and_a_thumbnail_can_be_saved() {
        use crate::screens::*;
        with_temp_db("screen_thumbs", || {
            let t = new_task("UI change", "task", "ready", None);
            assert_eq!(get_task(&t.id).unwrap().unwrap().card_screen_id, None);
            let before = add_screen(&t.id, PNG_1PX, "before", "", "agent", "cli").unwrap().unwrap();
            let got = get_task(&t.id).unwrap().unwrap();
            assert_eq!((got.card_screen_id.as_deref(), got.before_screen_id.as_deref()), (Some(before.id.as_str()), Some(before.id.as_str())), "only a before: it is the card's picture");
            let other = add_screen(&t.id, PNG_1PX, "other", "", "agent", "cli").unwrap().unwrap();
            assert_eq!(get_task(&t.id).unwrap().unwrap().card_screen_id.as_deref(), Some(other.id.as_str()));
            let after = add_screen(&t.id, PNG_1PX, "after", "", "agent", "cli").unwrap().unwrap();
            let got = get_task(&t.id).unwrap().unwrap();
            assert_eq!((got.card_screen_id.as_deref(), got.before_screen_id.as_deref()), (Some(after.id.as_str()), Some(before.id.as_str())), "after wins; before kept for the fade");

            assert_eq!(thumb_data_url(&after.id).unwrap(), None, "no thumbnail until the window makes one");
            assert!(save_thumb(&after.id, "aGVsbG8=").is_err(), "not an image");
            let b64 = format!("data:image/png;base64,{}", base64::Engine::encode(&base64::engine::general_purpose::STANDARD, PNG_1PX));
            assert!(save_thumb(&after.id, &b64).unwrap());
            assert!(!save_thumb("SCR-NOPE", &b64).unwrap());
            assert!(thumb_data_url(&after.id).unwrap().unwrap().starts_with("data:image/png;base64,iVBOR"));
            let thumb = task_dir(&t.id).join(format!("{}.thumb.png", after.id));
            assert!(thumb.is_file());
            assert!(delete_screen(&after.id, "user", "ui").unwrap());
            assert!(!thumb.exists(), "thumbnail removed with its screenshot");
            assert!(delete_task(&t.id).unwrap());
        });
    }

    #[test]
    fn merging_keeps_one_ticket_and_cancels_the_others() {
        use crate::screens::*;
        with_temp_db("merge", || {
            let keep = new_task("Login page", "task", "ready", None);
            let dup = new_task("Login screen", "task", "in_progress", None);
            let child = new_task("Copy", "subtask", "ready", Some(&dup.id));
            update_task(&dup.id, TaskPatch { description: Some("Use the new logo".into()), acceptance: Some("Logo shows".into()), notes: Some("WIP".into()), ..Default::default() }, "u", "ui").unwrap();
            set_task_plan(&dup.id, "1. swap logo", "u", "ui").unwrap();
            let shot = add_screen(&dup.id, PNG_1PX, "after", "", "a", "cli").unwrap().unwrap();

            let r = merge_tasks(&keep.id, &[dup.id.clone(), keep.id.clone()], "user", "ui").unwrap().unwrap();
            assert_eq!(r.merged, vec![dup.id.clone()], "the kept ticket is never merged into itself");
            assert_eq!((r.moved_screens, r.moved_children), (1, 1));
            assert!(r.kept.description.contains(&format!("Merged from {}: Login screen", dup.id)) && r.kept.description.contains("Use the new logo"));
            assert!(r.kept.acceptance.contains("Logo shows") && r.kept.notes.contains("WIP"));
            assert!(get_task_plan(&keep.id).unwrap().unwrap().content.contains("1. swap logo"));
            assert_eq!(list_screens(&keep.id).unwrap().len(), 1);
            assert!(task_dir(&keep.id).join(&shot.file_name).is_file(), "screenshot file moved too");
            assert_eq!(get_task(&child.id).unwrap().unwrap().parent_id.as_deref(), Some(keep.id.as_str()));
            let gone = get_task(&dup.id).unwrap().unwrap();
            assert_eq!(gone.status, "cancelled");
            assert!(gone.notes.contains(&format!("Merged into {}", keep.id)));
            assert!(list_events(&keep.id).unwrap().iter().any(|e| e.event_type == "merged"));

            assert!(merge_tasks(&keep.id, &[], "u", "ui").is_err(), "nothing to merge");
            assert!(merge_tasks("JEF-NOPE", &[dup.id.clone()], "u", "ui").unwrap().is_none());
            for id in [&keep.id, &dup.id, &child.id] { delete_task(id).unwrap(); }
        });
    }

    #[test]
    fn tasks_know_their_column_age_and_the_board_feed_skips_app_clicks() {
        with_temp_db("activity", || {
            let t = new_task("Feed", "task", "ready", None);
            let got = get_task(&t.id).unwrap().unwrap();
            assert!(got.status_since.is_some() && got.last_activity_at.is_some());
            let since = got.status_since.clone().unwrap();
            update_task(&t.id, TaskPatch { status: Some("in_progress".into()), ..Default::default() }, "agent", "cli").unwrap();
            update_task(&t.id, TaskPatch { notes: Some("n".into()), ..Default::default() }, "user", "ui").unwrap();
            let got = get_task(&t.id).unwrap().unwrap();
            assert!(got.status_since.unwrap() >= since);
            let conn = open().unwrap();
            log_event(&conn, &t.id, "note", None, None, "agent", "claude-code", "did a thing").unwrap();
            log_event(&conn, &t.id, "note", None, None, "user", "ui", "my own click").unwrap();
            let feed = board_activity(&t.project_id, 50).unwrap();
            assert!(feed.iter().any(|a| a.event.note == "did a thing" && a.task_title == "Feed"));
            assert!(!feed.iter().any(|a| a.event.harness.starts_with("ui")), "the person's own changes are not news");
            assert!(feed.windows(2).all(|w| w[0].event.id > w[1].event.id), "newest first");
            delete_task(&t.id).unwrap();
        });
    }

    #[test]
    fn migration_rewrites_old_codes_and_unknown_values() {
        with_temp_db("priority_migration", || {
            let a = new_task("A", "task", "ready", None);
            let b = new_task("B", "task", "ready", None);
            let conn = open().unwrap();
            conn.execute("UPDATE tasks SET priority='P0' WHERE id=?1", params![a.id]).unwrap();
            conn.execute("UPDATE tasks SET priority='someday' WHERE id=?1", params![b.id]).unwrap();
            migrate_priorities(&conn).unwrap();
            let stored = |id: &str| conn.query_row("SELECT priority FROM tasks WHERE id=?1", params![id], |r| r.get::<_, String>(0)).unwrap();
            assert_eq!(stored(&a.id), "urgent");
            assert_eq!(stored(&b.id), "normal");
        });
    }

    #[test]
    fn screens_dir_ignores_path_tricks_in_ids() {
        let d = crate::screens::task_dir("../../etc");
        assert!(d.ends_with("attachments/etc"), "{}", d.display());
    }

    #[test]
    fn a_limit_is_recorded_once_per_episode() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE tasks (id TEXT PRIMARY KEY);
             CREATE TABLE task_events (id INTEGER PRIMARY KEY, task_id TEXT, event_type TEXT, from_status TEXT, to_status TEXT, actor TEXT, harness TEXT, note TEXT, created_at TEXT);
             INSERT INTO tasks VALUES ('T-1');",
        )
        .unwrap();
        assert!(record_limit_in(&conn, "T-1", "Antigravity").unwrap());
        assert!(!record_limit_in(&conn, "T-1", "Antigravity").unwrap(), "same episode");
        log_event(&conn, "T-1", "note", None, None, "user", "", "retry").unwrap();
        assert!(record_limit_in(&conn, "T-1", "Claude").unwrap(), "a new episode after other activity");
        assert!(!record_limit_in(&conn, "NOPE", "Claude").unwrap(), "unknown tickets are ignored");
        let n: i64 = conn.query_row("SELECT COUNT(*) FROM task_events WHERE event_type='limit_reached'", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 2);
    }

    #[test]
    fn git_history_scopes_to_ticket_branch_and_skips_unrelated_history() {
        let dir = std::env::temp_dir().join(format!("jefecito-githist-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let run = |args: &[&str]| {
            let out = git_cmd(&dir)
                .env("GIT_AUTHOR_NAME", "Tester")
                .env("GIT_AUTHOR_EMAIL", "t@example.com")
                .env("GIT_COMMITTER_NAME", "Tester")
                .env("GIT_COMMITTER_EMAIL", "t@example.com")
                .args(args)
                .output()
                .expect("git runs");
            assert!(out.status.success(), "git {:?} failed: {}", args, String::from_utf8_lossy(&out.stderr));
        };
        run(&["init", "-b", "main"]);
        fs::write(dir.join("a.txt"), "1").unwrap();
        run(&["add", "."]);
        run(&["commit", "-m", "chore: unrelated older commit"]);
        fs::write(dir.join("a.txt"), "2").unwrap();
        run(&["add", "."]);
        run(&["commit", "-m", "chore: latest main commit"]);

        // 1. Untouched ticket (no branch, no commits mentioning its id): empty!
        let empty = git_history_for_repo(&dir, "JEF-AAAA1111", "", Some("main"));
        assert!(empty.is_empty(), "expected no commits for untouched ticket, got {:?}", empty);

        // 2. Newly created branch with 0 commits yet: only the 1 branch-base commit.
        run(&["checkout", "-b", "feat/JEF-AAAA1111-clean"]);
        let fresh_branch = git_history_for_repo(&dir, "JEF-AAAA1111", "feat/JEF-AAAA1111-clean", Some("main"));
        assert_eq!(fresh_branch.len(), 1);
        assert!(fresh_branch[0].is_base);
        assert_eq!(fresh_branch[0].subject, "chore: latest main commit");

        // 3. Branch with a ticket commit: shows the ticket commit + 1 base anchor, never older main commits.
        fs::write(dir.join("b.txt"), "3").unwrap();
        run(&["add", "."]);
        run(&["commit", "-m", "feat(ui): [JEF-AAAA1111] add clean view"]);
        let active = git_history_for_repo(&dir, "JEF-AAAA1111", "feat/JEF-AAAA1111-clean", Some("main"));
        assert_eq!(active.len(), 2);
        assert!(!active[0].is_base);
        assert_eq!(active[0].subject, "feat(ui): [JEF-AAAA1111] add clean view");
        assert!(active[1].is_base);
        assert_eq!(active[1].subject, "chore: latest main commit");
        assert!(!active.iter().any(|c| c.subject.contains("unrelated older")));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn plan_comments_crud_resolve_and_resolve_all() {
        with_temp_db("plan_comments", || {
            let t = new_task("Plan review", "task", "ready", None);
            assert!(list_plan_comments(&t.id).unwrap().is_empty());
            assert!(add_plan_comment("NOPE-1", "q", "", "", "", "body", "user", "ui").unwrap().is_none());

            let c1 = add_plan_comment(&t.id, "Phase 1", "in ", " we build", "Roadmap", "Split into two milestones", "user", "ui")
                .unwrap()
                .expect("comment created");
            let c2 = add_plan_comment(&t.id, "SQLite", "stored in ", " table", "Storage", "Add index on task_id", "user", "ui")
                .unwrap()
                .expect("second comment created");
            assert_eq!(c1.status, "open");
            assert_eq!(list_plan_comments(&t.id).unwrap().len(), 2);

            let resolved = set_plan_comment_status(&c1.id, "resolved", "agent", "cli").unwrap().unwrap();
            assert_eq!(resolved.status, "resolved");
            assert!(resolved.resolved_at.is_some());

            let count = resolve_all_plan_comments(&t.id, "agent", "cli").unwrap();
            assert_eq!(count, 1, "only the remaining open comment was resolved");
            assert!(list_plan_comments(&t.id).unwrap().iter().all(|c| c.status == "resolved"));

            let reopened = set_plan_comment_status(&c2.id, "open", "user", "ui").unwrap().unwrap();
            assert_eq!(reopened.status, "open");
            assert!(reopened.resolved_at.is_none());

            assert!(delete_plan_comment(&c1.id).unwrap());
            assert!(!delete_plan_comment("PC-MISSING").unwrap());
            assert_eq!(list_plan_comments(&t.id).unwrap().len(), 1);
        });
    }

    #[test]
    fn priority_board_crud_dedup_and_reorder() {
        with_temp_db("priority_board", || {
            let t = new_task("Ship Priority Board", "task", "in_progress", None);

            let g = add_priority_goal("Ship Q1 Product", Some("#0EA5E9")).unwrap();
            let life = add_priority_item("freeform", None, "Gym & call doctor", Some("Before noon"), Some(&g.id), false).unwrap();
            let pinned = add_priority_item("ticket", Some(&t.id), "", None, Some(&g.id), false).unwrap();
            assert_eq!(pinned.kind, "ticket");
            assert_eq!(pinned.title, "Ship Priority Board");

            // Re-pinning the same ticket with to_top=true deduplicates and moves it to #1.
            let pinned_again = add_priority_item("ticket", Some(&t.id), "", None, None, true).unwrap();
            assert_eq!(pinned_again.id, pinned.id);

            let board = get_priority_board().unwrap();
            assert_eq!(board.goals.len(), 1);
            assert_eq!(board.items.len(), 2);
            assert_eq!(board.items[0].id, pinned.id);

            let reordered = reorder_priority_items(&[life.id.clone(), pinned.id.clone()]).unwrap();
            assert_eq!(reordered[0].id, life.id);
            assert_eq!(reordered[1].id, pinned.id);

            // Clearing goal_id via empty string sentinel resets goal_id to None while keeping title/note.
            let unaligned = update_priority_item(&pinned.id, None, None, Some(""), None).unwrap().unwrap();
            assert!(unaligned.goal_id.is_none());

            let done = update_priority_item(&life.id, None, None, None, Some(true)).unwrap().unwrap();
            assert!(done.completed);
            assert_eq!(clear_completed_priority_items().unwrap(), 1);
            assert_eq!(get_priority_board().unwrap().items.len(), 1);

            assert!(delete_priority_goal(&g.id).unwrap());
            assert!(delete_priority_item(&pinned.id).unwrap());
        });
    }
}
