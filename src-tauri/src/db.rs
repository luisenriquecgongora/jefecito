use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension, Result as SqlResult, Row};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProjectStatus {
    pub key: String,
    pub label: String,
    pub color: String,
    pub position: i64,
    pub is_done: bool,
    pub is_cancelled: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub description: String,
    pub created_at: String,
    pub updated_at: String,
    pub last_opened_at: Option<String>,
    pub primary_path: String,
    pub paths: Vec<String>,
    pub statuses: Vec<ProjectStatus>,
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
    pub session_id: String,
    pub acceptance: String,
    pub notes: String,
    pub claimed_by: String,
    pub lease_expires_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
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
    pub session_id: Option<String>,
    pub acceptance: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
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
}

pub fn git_history(task_id: &str) -> SqlResult<Vec<GitCommit>> {
    let Some(task) = get_task(task_id)? else { return Ok(vec![]); };
    let repo = task.repo_path.trim().to_string();
    if repo.is_empty() { return Ok(vec![]); }
    let repo_path = PathBuf::from(&repo);
    if !repo_path.exists() { return Ok(vec![]); }
    // collect branches relevant to task: task.branch, event notes mentioning branch, all local branches
    let mut branches: Vec<String> = vec![];
    if !task.branch.trim().is_empty() { branches.push(task.branch.trim().to_string()); }
    if let Ok(events) = list_events(task_id) {
        for ev in events {
            for field in [&ev.note, &ev.actor] {
                for token in field.split_whitespace() {
                    let t = token.trim_matches(|c:char| ",.;:()[]{}\"'".contains(c));
                    if t.contains('/') || t.starts_with("feat") || t.starts_with("fix") || t.starts_with("release") || t.starts_with("dev") || t=="main" || t=="master" {
                        if t.len() > 2 && t.len() < 120 && !branches.contains(&t.to_string()) { branches.push(t.to_string()); }
                    }
                }
            }
        }
    }
    // fallback: current HEAD + main/master/dev
    for b in ["HEAD","main","master","dev","develop"] { if !branches.iter().any(|x|x==b) { branches.push(b.to_string()); } }
    let mut seen = std::collections::HashSet::new();
    let mut out = vec![];
    for b in branches {
        let fmt = "%H|%h|%an|%aI|%s|%D";
        let mut cmd = std::process::Command::new("git");
        cmd.arg("-C").arg(&repo_path).arg("log").arg("--date=iso-strict").arg("--max-count=40").arg(format!("--pretty=format:{fmt}"));
        // try branch as rev; skip if unknown
        cmd.arg(&b);
        let res = cmd.output();
        let Ok(o) = res else { continue; };
        if !o.status.success() { continue; }
        let txt = String::from_utf8_lossy(&o.stdout);
        for line in txt.lines() {
            let parts: Vec<&str> = line.splitn(6,'|').collect();
            if parts.len() < 6 { continue; }
            let hash = parts[0].to_string();
            if !seen.insert(hash.clone()) { continue; }
            out.push(GitCommit {
                hash: hash.clone(), short_hash: parts[1].to_string(), author: parts[2].to_string(),
                date: parts[3].to_string(), subject: parts[4].to_string(), refs: parts[5].to_string(), branch: b.clone(),
            });
        }
    }
    out.sort_by(|a,b| b.date.cmp(&a.date));
    out.truncate(120);
    Ok(out)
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
    let conn = Connection::open(path)?;
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         PRAGMA synchronous=NORMAL;
         PRAGMA foreign_keys=ON;
         PRAGMA busy_timeout=5000;",
    )?;
    init(&conn)?;
    Ok(conn)
}

fn init(conn: &Connection) -> SqlResult<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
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
            priority TEXT NOT NULL DEFAULT 'P2',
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
        CREATE INDEX IF NOT EXISTS idx_events_task ON task_events(task_id, id DESC);",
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
    conn.execute("CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id)", [])?;
    conn.execute("CREATE INDEX IF NOT EXISTS idx_project_paths_primary ON project_paths(project_id, is_primary)", [])?;
    ensure_default_project(conn)?;
    conn.execute("UPDATE project_paths SET is_primary=1 WHERE rowid IN (SELECT MIN(rowid) FROM project_paths GROUP BY project_id HAVING SUM(is_primary)=0)", [])?;
    ensure_default_statuses_all(&conn)?;
    Ok(())
}

fn default_statuses() -> Vec<ProjectStatus> {
    vec![
        ProjectStatus{key:"backlog".into(),label:"Backlog".into(),color:"#9AA3AD".into(),position:0,is_done:false,is_cancelled:false},
        ProjectStatus{key:"ready".into(),label:"Ready".into(),color:"#2F5DA9".into(),position:1,is_done:false,is_cancelled:false},
        ProjectStatus{key:"in_progress".into(),label:"In Progress".into(),color:"#C2410C".into(),position:2,is_done:false,is_cancelled:false},
        ProjectStatus{key:"blocked".into(),label:"Blocked".into(),color:"#B42318".into(),position:3,is_done:false,is_cancelled:false},
        ProjectStatus{key:"review".into(),label:"Review".into(),color:"#805AD5".into(),position:4,is_done:false,is_cancelled:false},
        ProjectStatus{key:"done".into(),label:"Done".into(),color:"#2F7A4F".into(),position:5,is_done:true,is_cancelled:false},
        ProjectStatus{key:"cancelled".into(),label:"Cancelled".into(),color:"#8B949E".into(),position:6,is_done:false,is_cancelled:true},
    ]
}

fn ensure_default_statuses(conn: &Connection, project_id: &str) -> SqlResult<()> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM project_statuses WHERE project_id=?1", params![project_id], |r| r.get(0)).unwrap_or(0);
    if count > 0 { return Ok(()); }
    for s in default_statuses() {
        conn.execute("INSERT OR IGNORE INTO project_statuses(project_id,key,label,color,position,is_done,is_cancelled) VALUES(?1,?2,?3,?4,?5,?6,?7)",
            params![project_id,s.key,s.label,s.color,s.position, if s.is_done{1}else{0}, if s.is_cancelled{1}else{0}])?;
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
    let mut stmt = conn.prepare("SELECT key,label,color,position,is_done,is_cancelled FROM project_statuses WHERE project_id=?1 ORDER BY position, key")?;
    let rows = stmt.query_map(params![project_id], |r| Ok(ProjectStatus{
        key:r.get(0)?, label:r.get(1)?, color:r.get(2)?, position:r.get(3)?,
        is_done:r.get::<_,i64>(4)?!=0, is_cancelled:r.get::<_,i64>(5)?!=0,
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
        priority: row.get("priority")?,
        kind: row.get("kind")?,
        repo_path: row.get("repo_path")?,
        branch: row.get("branch")?,
        owner: row.get("owner")?,
        source_harness: row.get("source_harness")?,
        session_id: row.get("session_id")?,
        acceptance: row.get("acceptance")?,
        notes: row.get("notes")?,
        claimed_by: row.get("claimed_by")?,
        lease_expires_at: row.get("lease_expires_at")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        started_at: row.get("started_at")?,
        completed_at: row.get("completed_at")?,
    })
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

fn now() -> String {
    Utc::now().to_rfc3339()
}


fn log_event(conn: &Connection, task_id: &str, event_type: &str, from: Option<&str>, to: Option<&str>, actor: &str, harness: &str, note: &str) -> SqlResult<()> {
    conn.execute(
        "INSERT INTO task_events (task_id, event_type, from_status, to_status, actor, harness, note, created_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
        params![task_id, event_type, from, to, actor, harness, note, now()],
    )?;
    Ok(())
}

pub fn list_tasks(status: Option<String>, repo: Option<String>, q: Option<String>, project_id: Option<String>) -> SqlResult<Vec<Task>> {
    let conn = open()?;
    let mut sql = String::from("SELECT * FROM tasks WHERE 1=1");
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
    sql.push_str(" ORDER BY CASE status WHEN 'in_progress' THEN 0 WHEN 'ready' THEN 1 WHEN 'review' THEN 2 WHEN 'blocked' THEN 3 WHEN 'backlog' THEN 4 WHEN 'done' THEN 5 ELSE 6 END, CASE priority WHEN 'P0' THEN 0 WHEN 'P1' THEN 1 WHEN 'P2' THEN 2 ELSE 3 END, updated_at DESC");
    let mut stmt = conn.prepare(&sql)?;
    let params_refs: Vec<&dyn rusqlite::ToSql> = p.iter().map(|b| b.as_ref()).collect();
    let rows = stmt.query_map(params_refs.as_slice(), row_to_task)?;
    let mut out = vec![];
    for r in rows { out.push(r?); }
    Ok(out)
}

pub fn get_task(id: &str) -> SqlResult<Option<Task>> {
    let conn = open()?;
    conn.query_row("SELECT * FROM tasks WHERE id = ?1", params![id], row_to_task).optional()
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

pub fn create_task(input: TaskInput, actor: &str, harness: &str) -> SqlResult<Task> {
    let conn = open()?;
    let id = format!("JEF-{}", &uuid::Uuid::new_v4().simple().to_string()[..8].to_uppercase());
    let ts = now();
    let project_id = resolve_project_id(&conn, input.project_id)?;
    let status = normalize_status_for_project(&conn, &project_id, &input.status.unwrap_or_else(|| "backlog".into()))?;
    let started_at = if status == "in_progress" { Some(ts.clone()) } else { None };
    let completed_at = if project_statuses(&conn,&project_id)?.iter().any(|x|x.key==status && x.is_done) { Some(ts.clone()) } else { None };
    let repo_path = input.repo_path.unwrap_or_default();
    if !repo_path.trim().is_empty() {
        conn.execute("INSERT OR IGNORE INTO project_paths(project_id,path,created_at) VALUES(?1,?2,?3)", params![project_id, repo_path, ts])?;
    }
    conn.execute(
        "INSERT INTO tasks (id,project_id,title,description,status,priority,kind,repo_path,branch,owner,source_harness,session_id,acceptance,notes,claimed_by,lease_expires_at,created_at,updated_at,started_at,completed_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,'',NULL,?15,?16,?17,?18)",
        params![
            id, project_id,
            input.title.trim(),
            input.description.unwrap_or_default(),
            status,
            input.priority.unwrap_or_else(|| "P2".into()),
            input.kind.unwrap_or_else(|| "task".into()),
            repo_path,
            input.branch.unwrap_or_default(),
            input.owner.unwrap_or_default(),
            input.source_harness.unwrap_or_else(|| harness.into()),
            input.session_id.unwrap_or_default(),
            input.acceptance.unwrap_or_default(),
            input.notes.unwrap_or_default(),
            ts, ts, started_at, completed_at
        ],
    )?;
    log_event(&conn, &id, "created", None, Some(&status), actor, harness, "")?;
    Ok(get_task(&id)?.unwrap())
}

pub fn update_task(id: &str, patch: TaskPatch, actor: &str, harness: &str) -> SqlResult<Option<Task>> {
    let Some(existing) = get_task(id)? else { return Ok(None); };
    let conn = open()?;
    let ts = now();
    let project_id = patch.project_id.filter(|s| !s.trim().is_empty()).unwrap_or(existing.project_id.clone());
    let status = normalize_status_for_project(&conn, &project_id, &patch.status.unwrap_or_else(|| existing.status.clone()))?;
    let from_status = existing.status.clone();
    let started_at = if status == "in_progress" && existing.started_at.is_none() { Some(ts.clone()) } else { existing.started_at.clone() };
    let is_done = project_statuses(&conn,&project_id)?.iter().any(|x|x.key==status && x.is_done);
    let completed_at = if is_done { Some(ts.clone()) } else { None };
    let claimed_by = patch.claimed_by.unwrap_or_else(|| existing.claimed_by.clone());
    let lease_expires_at = match patch.lease_expires_at {
        Some(v) => v,
        None => existing.lease_expires_at.clone(),
    };
    let repo_path = patch.repo_path.unwrap_or(existing.repo_path.clone());
    if !repo_path.trim().is_empty() {
        conn.execute("INSERT OR IGNORE INTO project_paths(project_id,path,created_at) VALUES(?1,?2,?3)", params![project_id, repo_path, ts])?;
    }
    conn.execute(
        "UPDATE tasks SET project_id=?1,title=?2,description=?3,status=?4,priority=?5,kind=?6,repo_path=?7,branch=?8,owner=?9,source_harness=?10,session_id=?11,acceptance=?12,notes=?13,claimed_by=?14,lease_expires_at=?15,updated_at=?16,started_at=?17,completed_at=?18 WHERE id=?19",
        params![
            project_id,
            patch.title.unwrap_or(existing.title),
            patch.description.unwrap_or(existing.description),
            status,
            patch.priority.unwrap_or(existing.priority),
            patch.kind.unwrap_or(existing.kind),
            repo_path,
            patch.branch.unwrap_or(existing.branch),
            patch.owner.unwrap_or(existing.owner),
            patch.source_harness.unwrap_or(existing.source_harness),
            patch.session_id.unwrap_or(existing.session_id),
            patch.acceptance.unwrap_or(existing.acceptance),
            patch.notes.unwrap_or(existing.notes),
            claimed_by,
            lease_expires_at,
            ts,
            started_at,
            completed_at,
            id
        ],
    )?;
    if from_status != status {
        log_event(&conn, id, "status_changed", Some(&from_status), Some(&status), actor, harness, "")?;
    } else {
        log_event(&conn, id, "updated", Some(&from_status), Some(&status), actor, harness, "")?;
    }
    Ok(get_task(id)?)
}

pub fn delete_task(id: &str) -> SqlResult<bool> {
    let conn = open()?;
    let n = conn.execute("DELETE FROM tasks WHERE id = ?1", params![id])?;
    Ok(n > 0)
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

pub fn next_task(repo: Option<String>, project_id: Option<String>) -> SqlResult<Option<Task>> {
    let conn = open()?;
    let pid = resolve_project_id(&conn, project_id.clone())?;
    let statuses = project_statuses(&conn, &pid)?;
    let preferred = ["ready","backlog","todo"];
    for pref in preferred {
        if statuses.iter().any(|s| s.key==pref) {
            let tasks = list_tasks(Some(pref.into()), repo.clone(), None, Some(pid.clone()))?;
            if let Some(t) = tasks.into_iter().next() { return Ok(Some(t)); }
        }
    }
    for st in statuses.iter().filter(|s| !s.is_done && !s.is_cancelled) {
        let tasks = list_tasks(Some(st.key.clone()), repo.clone(), None, Some(pid.clone()))?;
        if let Some(t) = tasks.into_iter().next() { return Ok(Some(t)); }
    }
    Ok(None)
}

pub fn stats(project_id: Option<String>) -> SqlResult<BoardStats> {
    let conn = open()?;
    let mut by_status = std::collections::BTreeMap::new();
    let mut total = 0i64;
    let mut sql = String::from("SELECT status, COUNT(*) as c FROM tasks");
    let mut p: Vec<Box<dyn rusqlite::ToSql>> = vec![];
    if let Some(pid) = project_id.filter(|x| !x.is_empty() && x != "all") {
        sql.push_str(" WHERE project_id=?");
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
    let mut stmt = conn.prepare("SELECT * FROM projects ORDER BY COALESCE(last_opened_at, updated_at) DESC, name ASC")?;
    let rows = stmt.query_map([], |r| {
        Ok((r.get::<_, String>("id")?, r.get::<_, String>("name")?, r.get::<_, String>("description")?, r.get::<_, String>("created_at")?, r.get::<_, String>("updated_at")?, r.get::<_, Option<String>>("last_opened_at")?))
    })?;
    let mut out = vec![];
    for row in rows {
        let (id,name,description,created_at,updated_at,last_opened_at) = row?;
        let (primary_path, paths) = project_paths(&conn, &id)?;
        let statuses = project_statuses(&conn, &id)?;
        out.push(Project { id, name, description, created_at, updated_at, last_opened_at, primary_path, paths, statuses });
    }
    Ok(out)
}

pub fn create_project(input: ProjectInput) -> SqlResult<Project> {
    let conn = open()?;
    let ts = now();
    let id = format!("PRJ-{}", &uuid::Uuid::new_v4().simple().to_string()[..8].to_uppercase());
    conn.execute("INSERT INTO projects(id,name,description,created_at,updated_at,last_opened_at) VALUES(?1,?2,?3,?4,?5,?6)", params![id, input.name.trim(), input.description.unwrap_or_default(), ts, ts, ts])?;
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
    let conn = open()?;
    let exists: i64 = conn.query_row("SELECT COUNT(*) FROM projects WHERE id=?1", params![project_id], |r| r.get(0)).unwrap_or(0);
    if exists == 0 { return Ok(None); }
    conn.execute("DELETE FROM project_statuses WHERE project_id=?1", params![project_id])?;
    for (i, s) in statuses.iter().enumerate() {
        let key = s.key.trim();
        if key.is_empty() { continue; }
        conn.execute("INSERT OR REPLACE INTO project_statuses(project_id,key,label,color,position,is_done,is_cancelled) VALUES(?1,?2,?3,?4,?5,?6,?7)",
            params![project_id, key, s.label.trim(), s.color.trim(), i as i64, if s.is_done {1} else {0}, if s.is_cancelled {1} else {0}])?;
    }
    ensure_default_statuses(&conn, project_id)?;
    Ok(list_projects()?.into_iter().find(|p| p.id == project_id))
}

pub fn open_project(id: &str) -> SqlResult<Option<Project>> {
    let conn = open()?;
    let exists: i64 = conn.query_row("SELECT COUNT(*) FROM projects WHERE id=?1", params![id], |r| r.get(0)).unwrap_or(0);
    if exists == 0 { return Ok(None); }
    let ts = now();
    conn.execute("UPDATE projects SET last_opened_at=?1, updated_at=?1 WHERE id=?2", params![ts, id])?;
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
    conn.execute("UPDATE project_paths SET is_primary=CASE WHEN path=?2 THEN 1 ELSE 0 END WHERE project_id=?1", params![project_id, path.trim()])?;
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
    conn.execute("UPDATE projects SET last_opened_at=?1, updated_at=?1 WHERE id=?2", params![ts, id])?;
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
