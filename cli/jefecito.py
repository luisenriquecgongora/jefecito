#!/usr/bin/env python3
"""Jefecito CLI - harness-agnostic task command board interface."""
import argparse, json, os, sqlite3, subprocess, sys, uuid, urllib.request, urllib.error
from datetime import datetime, timedelta, timezone
from pathlib import Path

DEFAULT_STATUSES = [
    ("backlog","Backlog","#9AA3AD",0,0,0),
    ("ready","To Do","#2F5DA9",1,0,0),
    ("in_progress","In Progress","#C2410C",2,0,0),
    ("blocked","Blocked","#B42318",3,0,0),
    ("review","Review","#805AD5",4,0,0),
    ("done","Done","#2F7A4F",5,1,0),
    ("cancelled","Cancelled","#8B949E",6,0,1),
]

def db_path():
    p = os.environ.get("JEFECITO_DB")
    if p: return Path(p)
    return Path.home() / ".jefecito" / "jefecito.db"

def api_info():
    url = os.environ.get("JEFECITO_API_URL")
    token = os.environ.get("JEFECITO_API_TOKEN")
    info_path = db_path().parent / "api.json"
    if info_path.exists():
        try:
            info = json.loads(info_path.read_text(encoding="utf-8"))
            url = url or info.get("base_url")
            token = token or info.get("token")
        except Exception:
            pass
    if url and token:
        return url.rstrip("/"), token
    return None, None

def api_request(method, path, body=None, timeout=3):
    url, token = api_info()
    if not url: return None
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url + path, data=data, method=method)
    req.add_header("Authorization", f"Bearer {token}")
    req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read().decode("utf-8")
            return json.loads(raw) if raw else None
    except Exception:
        return None

def connect():
    path = db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=5)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA busy_timeout=5000")
    init(conn)
    return conn

def init(conn):
    conn.executescript("""
    CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        ticket_prefix TEXT NOT NULL DEFAULT 'JEF',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_opened_at TEXT
    );
    CREATE TABLE IF NOT EXISTS project_paths (
        project_id TEXT NOT NULL, path TEXT NOT NULL, created_at TEXT NOT NULL, is_primary INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(project_id, path)
    );
    CREATE TABLE IF NOT EXISTS project_statuses (
        project_id TEXT NOT NULL, key TEXT NOT NULL, label TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#7A7F87',
        description TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL DEFAULT 0, is_done INTEGER NOT NULL DEFAULT 0, is_cancelled INTEGER NOT NULL DEFAULT 0, wip_limit INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(project_id, key)
    );
    CREATE TABLE IF NOT EXISTS app_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL DEFAULT '', title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'backlog', priority TEXT NOT NULL DEFAULT 'normal',
        kind TEXT NOT NULL DEFAULT 'task', repo_path TEXT NOT NULL DEFAULT '',
        branch TEXT NOT NULL DEFAULT '', owner TEXT NOT NULL DEFAULT '',
        source_harness TEXT NOT NULL DEFAULT 'cli', session_id TEXT NOT NULL DEFAULT '',
        acceptance TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
        claimed_by TEXT NOT NULL DEFAULT '', lease_expires_at TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, started_at TEXT, completed_at TEXT
    );
    CREATE TABLE IF NOT EXISTS task_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, event_type TEXT NOT NULL,
        from_status TEXT, to_status TEXT, actor TEXT NOT NULL DEFAULT 'agent',
        harness TEXT NOT NULL DEFAULT 'cli', note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
        FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
    CREATE INDEX IF NOT EXISTS idx_tasks_repo ON tasks(repo_path);
    """)
    cols=[r[1] for r in conn.execute("PRAGMA table_info(tasks)").fetchall()]
    if "project_id" not in cols:
        conn.execute("ALTER TABLE tasks ADD COLUMN project_id TEXT NOT NULL DEFAULT ''")
    pcols=[r[1] for r in conn.execute("PRAGMA table_info(project_paths)").fetchall()]
    if "is_primary" not in pcols:
        conn.execute("ALTER TABLE project_paths ADD COLUMN is_primary INTEGER NOT NULL DEFAULT 0")
    projcols=[r[1] for r in conn.execute("PRAGMA table_info(projects)").fetchall()]
    if "ticket_prefix" not in projcols:
        conn.execute("ALTER TABLE projects ADD COLUMN ticket_prefix TEXT NOT NULL DEFAULT 'JEF'")
    if "workflow_policy" not in projcols:
        conn.execute("ALTER TABLE projects ADD COLUMN workflow_policy TEXT NOT NULL DEFAULT ''")
    if "workflow_mode" not in projcols:
        conn.execute("ALTER TABLE projects ADD COLUMN workflow_mode TEXT NOT NULL DEFAULT 'custom'")
    if "dev_branch" not in projcols:
        conn.execute("ALTER TABLE projects ADD COLUMN dev_branch TEXT NOT NULL DEFAULT 'dev'")
    if "protected_branches" not in projcols:
        conn.execute("ALTER TABLE projects ADD COLUMN protected_branches TEXT NOT NULL DEFAULT 'main,master,prod'")
    conn.executescript("""
    CREATE TABLE IF NOT EXISTS task_approvals (
        id TEXT PRIMARY KEY, task_id TEXT NOT NULL, project_id TEXT NOT NULL,
        gate_key TEXT NOT NULL DEFAULT 'merge_prod', target_branch TEXT NOT NULL DEFAULT '',
        commit_sha TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending',
        summary TEXT NOT NULL DEFAULT '', diff_stat TEXT NOT NULL DEFAULT '',
        requested_by TEXT NOT NULL DEFAULT 'agent', requested_harness TEXT NOT NULL DEFAULT 'cli',
        decided_by TEXT NOT NULL DEFAULT '', decision_note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL, decided_at TEXT,
        FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_approvals_task ON task_approvals(task_id, status);
    CREATE TABLE IF NOT EXISTS task_plans (
        task_id TEXT PRIMARY KEY, content TEXT NOT NULL DEFAULT '',
        updated_by TEXT NOT NULL DEFAULT '', updated_harness TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL,
        FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS task_plan_versions (
        id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL,
        major INTEGER NOT NULL, minor INTEGER NOT NULL DEFAULT 0, content TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '', author TEXT NOT NULL DEFAULT '', harness TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_plan_versions_task ON task_plan_versions(task_id, major, minor);
    INSERT INTO task_plan_versions (task_id, major, minor, content, reason, author, harness, created_at)
        SELECT p.task_id, 1, 0, p.content, 'Plan written before versions were kept', p.updated_by, p.updated_harness, p.updated_at
        FROM task_plans p
        WHERE trim(p.content) <> '' AND NOT EXISTS (SELECT 1 FROM task_plan_versions v WHERE v.task_id = p.task_id);
    CREATE TABLE IF NOT EXISTS task_plan_comments (
        id TEXT PRIMARY KEY, task_id TEXT NOT NULL, quote TEXT NOT NULL,
        prefix TEXT NOT NULL DEFAULT '', suffix TEXT NOT NULL DEFAULT '',
        section TEXT NOT NULL DEFAULT '', body TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open', author TEXT NOT NULL DEFAULT 'user',
        created_at TEXT NOT NULL, resolved_at TEXT,
        FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_plan_comments_task ON task_plan_comments(task_id, status, created_at);
    CREATE TABLE IF NOT EXISTS task_steps (
        id TEXT PRIMARY KEY, task_id TEXT NOT NULL, title TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'todo', position INTEGER NOT NULL DEFAULT 0,
        harness TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, done_at TEXT,
        FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_steps_task ON task_steps(task_id, position);
    CREATE TABLE IF NOT EXISTS task_screens (
        id TEXT PRIMARY KEY, task_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'after',
        caption TEXT NOT NULL DEFAULT '', file_name TEXT NOT NULL, mime TEXT NOT NULL,
        bytes INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL DEFAULT '', harness TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_screens_task ON task_screens(task_id, created_at);
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id)")
    tcols=[r[1] for r in conn.execute("PRAGMA table_info(tasks)").fetchall()]
    if "parent_id" not in tcols:
        conn.execute("ALTER TABLE tasks ADD COLUMN parent_id TEXT")
    if "position" not in tcols:
        conn.execute("ALTER TABLE tasks ADD COLUMN position INTEGER NOT NULL DEFAULT 0")
    if "preferred_harness" not in tcols:
        conn.execute("ALTER TABLE tasks ADD COLUMN preferred_harness TEXT NOT NULL DEFAULT ''")
    if "preferred_model" not in tcols:
        conn.execute("ALTER TABLE tasks ADD COLUMN preferred_model TEXT NOT NULL DEFAULT ''")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_id)")
    conn.executescript("""
    CREATE TABLE IF NOT EXISTS deployments (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL, repo TEXT NOT NULL, environment TEXT NOT NULL,
        commit_sha TEXT NOT NULL, deployed_at TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'manual',
        external_id TEXT NOT NULL DEFAULT '', actor TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_deploy_lookup ON deployments(project_id, repo, environment, deployed_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_deploy_external ON deployments(source, external_id) WHERE external_id <> '';
    """)
    ensure_default_project(conn)
    ensure_default_statuses_all(conn)
    conn.commit()

def ensure_default_statuses(conn, project_id):
    n=conn.execute("SELECT COUNT(*) FROM project_statuses WHERE project_id=?", (project_id,)).fetchone()[0]
    if n: return
    for key,label,color,pos,is_done,is_cancelled in DEFAULT_STATUSES:
        conn.execute("INSERT OR IGNORE INTO project_statuses(project_id,key,label,color,position,is_done,is_cancelled) VALUES(?,?,?,?,?,?,?)", (project_id,key,label,color,pos,is_done,is_cancelled))

def ensure_default_statuses_all(conn):
    for r in conn.execute("SELECT id FROM projects").fetchall():
        ensure_default_statuses(conn, r["id"])

def project_statuses(conn, project_id):
    ensure_default_statuses(conn, project_id)
    return [dict(r) for r in conn.execute("SELECT key,label,color,position,is_done,is_cancelled FROM project_statuses WHERE project_id=? ORDER BY position,key", (project_id,)).fetchall()]

def ensure_default_project(conn):
    r=conn.execute("SELECT value FROM app_state WHERE key='default_project_id'").fetchone()
    if r:
        pid=r["value"]
        ex=conn.execute("SELECT 1 FROM projects WHERE id=?", (pid,)).fetchone()
        if ex: ensure_default_statuses(conn,pid); return pid
    ts=now(); pid="PRJ-"+uuid.uuid4().hex[:8].upper()
    conn.execute("INSERT INTO projects(id,name,description,created_at,updated_at,last_opened_at) VALUES(?,?,?,?,?,?)", (pid,"Inbox","",ts,ts,ts))
    conn.execute("INSERT OR REPLACE INTO app_state(key,value) VALUES('default_project_id',?)", (pid,))
    conn.execute("INSERT OR REPLACE INTO app_state(key,value) VALUES('active_project_id',?)", (pid,))
    conn.execute("UPDATE tasks SET project_id=? WHERE project_id='' OR project_id IS NULL", (pid,))
    for rr in conn.execute("SELECT DISTINCT repo_path FROM tasks WHERE repo_path<>''").fetchall():
        conn.execute("INSERT OR IGNORE INTO project_paths(project_id,path,created_at,is_primary) VALUES(?,?,?,0)", (pid, rr["repo_path"], ts))
    ensure_default_statuses(conn,pid)
    conn.commit(); return pid

def get_active_project(conn):
    r=conn.execute("SELECT value FROM app_state WHERE key='active_project_id'").fetchone()
    if r and r["value"]:
        v=r["value"]
        if v=="all": return "all"
        ex=conn.execute("SELECT 1 FROM projects WHERE id=?", (v,)).fetchone()
        if ex: return v
    return ensure_default_project(conn)

def set_active_project(conn, pid):
    if pid=="all":
        conn.execute("INSERT OR REPLACE INTO app_state(key,value) VALUES('active_project_id','all')"); conn.commit(); return "all"
    ex=conn.execute("SELECT 1 FROM projects WHERE id=?", (pid,)).fetchone()
    if not ex: return None
    ts=now(); conn.execute("UPDATE projects SET last_opened_at=?, updated_at=? WHERE id=?", (ts,ts,pid))
    conn.execute("INSERT OR REPLACE INTO app_state(key,value) VALUES('active_project_id',?)", (pid,))
    conn.commit(); return pid

def now(): return datetime.now(timezone.utc).isoformat()
def norm_status(conn, project_id, s):
    statuses=project_statuses(conn, project_id)
    keys=[x["key"] for x in statuses]
    if not s: return keys[0] if keys else "backlog"
    s=s.replace("-","_")
    if s in keys: return s
    alias={"todo":"ready","complete":"done","inprogress":"in_progress"}.get(s,s)
    if alias in keys: return alias
    return keys[0] if keys else "backlog"

def row(d): return {k: d[k] for k in d.keys()}

def log_event(conn, task_id, etype, from_s, to_s, actor, harness, note=""):
    conn.execute("""INSERT INTO task_events(task_id,event_type,from_status,to_status,actor,harness,note,created_at)
                 VALUES(?,?,?,?,?,?,?,?)""", (task_id,etype,from_s,to_s,actor,harness,note,now()))

MAX_TASK_DEPTH = 3  # epic > task > subtask; same rule as db.rs

def ancestors(conn, tid):
    out, cur = [], tid
    while len(out) < 64:
        r = conn.execute("SELECT parent_id FROM tasks WHERE id=?", (cur,)).fetchone()
        p = r["parent_id"] if r else None
        if not p or p in out or p == tid: break
        out.append(p); cur = p
    return out

def subtree_height(conn, tid):
    level, height, seen = [tid], 0, set()
    while level and height < 64:
        height += 1
        nxt = []
        for n in level:
            for r in conn.execute("SELECT id FROM tasks WHERE parent_id=?", (n,)).fetchall():
                if r["id"] not in seen: seen.add(r["id"]); nxt.append(r["id"])
        level = nxt
    return height

def check_parent(conn, child, child_project, parent):
    """Same rules as db.rs check_parent; returns an error message or None."""
    r = conn.execute("SELECT project_id FROM tasks WHERE id=?", (parent,)).fetchone()
    if not r: return f"parent {parent} not found"
    if r["project_id"] != child_project: return f"parent {parent} is in another project"
    chain = ancestors(conn, parent)
    if child and (child == parent or child in chain): return f"{child} cannot be under {parent}: that would make a cycle"
    if len(chain) + 1 + (subtree_height(conn, child) if child else 1) > MAX_TASK_DEPTH:
        return f"too deep: at most {MAX_TASK_DEPTH} levels (epic > task > subtask)"
    return None

def next_child_position(conn, parent):
    return conn.execute("SELECT COALESCE(MAX(position)+1,0) FROM tasks WHERE parent_id=?", (parent,)).fetchone()[0]

def child_progress(conn, tid):
    """(done, total) over children, cancelled excluded."""
    total = done = 0
    for r in conn.execute("SELECT c.status, c.project_id, COALESCE(s.is_done,0) d, COALESCE(s.is_cancelled,0) x FROM tasks c LEFT JOIN project_statuses s ON s.project_id=c.project_id AND s.key=c.status WHERE c.parent_id=?", (tid,)).fetchall():
        if r["x"]: continue
        total += 1; done += 1 if r["d"] else 0
    return done, total

def resolve_project(conn, arg):
    if arg and arg != "all":
        r=conn.execute("SELECT id FROM projects WHERE id=? OR LOWER(name)=LOWER(?)", (arg,arg)).fetchone()
        if r: return r["id"]
    ap=get_active_project(conn)
    return None if ap=="all" else ap

def normalize_prefix(raw):
    clean = "".join(c for c in (raw or "").strip().upper() if c.isascii() and c.isalnum())[:8]
    return clean or "JEF"

def project_prefix(conn, pid):
    r = conn.execute("SELECT ticket_prefix FROM projects WHERE id=?", (pid,)).fetchone()
    return normalize_prefix(r["ticket_prefix"] if r else "JEF")

PRIORITIES = ("urgent", "high", "normal", "low")
_PRIORITY_ALIASES = {
    "urgent": ("urgent", "p0", "0", "critical", "blocker", "sev0", "sev1", "highest"),
    "high": ("high", "p1", "1", "important", "major"),
    "normal": ("normal", "p2", "2", "medium", "med", "default", "moderate", ""),
    "low": ("low", "p3", "3", "minor", "trivial", "lowest"),
}
# Sorts most urgent first; also ranks P0-P3 for a database the app has not migrated yet.
PRIORITY_ORDER_SQL = ("CASE WHEN priority IN ('urgent','P0') THEN 0 WHEN priority IN ('high','P1') THEN 1 "
                      "WHEN priority IN ('normal','P2') THEN 2 ELSE 3 END")


def normalize_priority(raw):
    """Stored priority key for raw input (P0-P3 and synonyms accepted), or None if unknown."""
    s = (raw or "").strip().lower()
    for key, names in _PRIORITY_ALIASES.items():
        if s in names:
            return key
    return None


def cmd_add(args):
    conn = connect()
    ts = now()
    pid = resolve_project(conn, getattr(args,"project",None))
    if not pid: pid = ensure_default_project(conn)
    parent = (getattr(args,"parent",None) or "").strip().upper() or None
    if parent:
        r = conn.execute("SELECT project_id FROM tasks WHERE id=?", (parent,)).fetchone()
        if r and not getattr(args,"project",None): pid = r["project_id"]
        err = check_parent(conn, None, pid, parent)
        if err: print(json.dumps({"error": err}), file=sys.stderr); sys.exit(2)
    prefix = project_prefix(conn, pid)
    tid = f"{prefix}-" + uuid.uuid4().hex[:8].upper()
    status = norm_status(conn,pid,args.status)
    priority = normalize_priority(args.priority)
    if not priority:
        print(json.dumps({"error": f"unknown priority {args.priority!r}: use urgent, high, normal or low (P0-P3 also work)"}), file=sys.stderr); sys.exit(2)
    repo = args.repo or ""
    if repo:
        conn.execute("INSERT OR IGNORE INTO project_paths(project_id,path,created_at) VALUES(?,?,?)", (pid, repo, ts))
    assign_h = (getattr(args, "assign_harness", None) or "").strip()
    assign_m = (getattr(args, "assign_model", None) or "").strip()
    conn.execute("""INSERT INTO tasks(id,project_id,title,description,status,priority,kind,repo_path,branch,owner,source_harness,preferred_harness,preferred_model,session_id,acceptance,notes,claimed_by,lease_expires_at,created_at,updated_at,started_at,completed_at)
                 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'',NULL,?,?,?,?)""",
                 (tid,pid,args.title,args.description or "",status,priority,args.kind,repo,args.branch or "",args.owner or "",args.harness,assign_h,assign_m,args.session or "",args.acceptance or "",args.notes or "",ts,ts, ts if status=="in_progress" else None, ts if any(x["key"]==status and x["is_done"] for x in project_statuses(conn,pid)) else None))
    if parent:
        conn.execute("UPDATE tasks SET parent_id=?, position=? WHERE id=?", (parent, next_child_position(conn, parent), tid))
    log_event(conn, tid, "created", None, status, args.actor, args.harness, f"parent: {parent}" if parent else "")
    conn.commit()
    t = conn.execute("SELECT * FROM tasks WHERE id=?", (tid,)).fetchone()
    print(json.dumps(row(t), ensure_ascii=False))

def cmd_list(args):
    if getattr(args,"parent",None):
        conn = connect()
        rows = [row(r) for r in conn.execute("SELECT * FROM tasks WHERE parent_id=? ORDER BY position, created_at", (args.parent.strip().upper(),)).fetchall()]
        if args.format == "json": print(json.dumps(rows, ensure_ascii=False))
        else:
            for r in rows: print(f"{r['id']}	{r['status']:<11}	{r['priority']}	{r.get('project_id','')}	{r['title']}")
        return
    q = {"status":args.status,"repo":args.repo,"q":args.q,"project_id":getattr(args,"project",None)}
    qs = "&".join([f"{k}={urllib.request.quote(str(v))}" for k,v in q.items() if v])
    api = api_request("GET", "/api/tasks?" + qs)
    if api is not None:
        rows = api
        if args.format == "json": print(json.dumps(rows, ensure_ascii=False))
        else:
            for r in rows: print(f"{r['id']}	{r['status']:<11}	{r['priority']}	{r.get('projectId',r.get('project_id',''))}	{r['title']}")
        return
    conn = connect()
    sql = "SELECT * FROM tasks WHERE kind<>'column'"; p=[]  # column tickets only back a column's terminal
    proj = getattr(args,"project",None)
    if proj != "all":
        pid = resolve_project(conn, proj)
        if pid: sql += " AND project_id=?"; p.append(pid)
    if args.status and args.status != "all":
        pid=resolve_project(conn,getattr(args,"project",None)) or ensure_default_project(conn); sql += " AND status=?"; p.append(norm_status(conn,pid,args.status))
    if args.repo: sql += " AND repo_path=?"; p.append(args.repo)
    if args.q: sql += " AND (LOWER(title) LIKE ? OR LOWER(id) LIKE ? OR LOWER(repo_path) LIKE ?)"; like=f"%{args.q.lower()}%"; p += [like,like,like]
    sql += " ORDER BY CASE status WHEN 'in_progress' THEN 0 WHEN 'ready' THEN 1 WHEN 'review' THEN 2 WHEN 'blocked' THEN 3 WHEN 'backlog' THEN 4 WHEN 'done' THEN 5 ELSE 6 END, " + PRIORITY_ORDER_SQL + ", updated_at DESC"
    rows = [row(r) for r in conn.execute(sql,p).fetchall()]
    if args.format == "json": print(json.dumps(rows, ensure_ascii=False))
    else:
        for r in rows: print(f"{r['id']}	{r['status']:<11}	{r['priority']}	{r.get('project_id','')}	{r['title']}")

def cmd_next(args):
    """Next leaf ticket: epics and tickets with children are skipped; --epic scopes to one epic."""
    conn = connect()
    proj = getattr(args,"project",None)
    epic = (getattr(args,"epic",None) or "").strip().upper() or None
    if epic:
        er = conn.execute("SELECT project_id FROM tasks WHERE id=?", (epic,)).fetchone()
        if not er: print(json.dumps({"error": f"epic {epic} not found"}), file=sys.stderr); sys.exit(2)
        proj = er["project_id"]
    for st in ("ready","backlog"):
        sql = "SELECT * FROM tasks t WHERE status=? AND kind NOT IN ('epic','proposal','column') AND NOT EXISTS (SELECT 1 FROM tasks c WHERE c.parent_id=t.id)"; p=[st]
        if proj != "all":
            pid = resolve_project(conn, proj)
            if pid: sql += " AND project_id=?"; p.append(pid)
        if args.repo: sql += " AND repo_path=?"; p.append(args.repo)
        sql += " ORDER BY " + PRIORITY_ORDER_SQL + ", updated_at ASC"
        r = next((x for x in conn.execute(sql,p).fetchall() if not epic or epic in ancestors(conn, x["id"])), None)
        if r:
            if args.format == "json": print(json.dumps(row(r), ensure_ascii=False))
            else: print(f"{r['id']}\t{r['status']}\t{r['priority']}\t{r['title']}")
            return
    if args.format == "json": print("null")
    else: print("NO_TASK")

def ticket_has_plan(args):
    """True when the ticket's Plan tab holds text (API first, then the DB)."""
    if not getattr(args,"direct_db",False):
        api = api_request("GET", f"/api/tasks/{urllib.request.quote(args.id)}/plan")
        if api is not None: return bool((api or {}).get("content","").strip())
    r = connect().execute("SELECT content FROM task_plans WHERE task_id=?", (args.id,)).fetchone()
    return bool(r and (r["content"] or "").strip())

def plan_reminder(args, status):
    """Agents often write a plan in chat or a repo doc and forget the ticket: nudge on review/done (stderr only)."""
    if (status == "done" or status.startswith("review")) and not ticket_has_plan(args):
        print(f"jefecito: {args.id} has no plan in its Plan tab. If you wrote a plan, proposal or design, store it: jefecito plan {args.id} --file <plan.md>", file=sys.stderr)

def cmd_set_status(args, status, strict=False):
    _set_status(args, status, strict)
    plan_reminder(args, status)

def intermediate_review_statuses(statuses):
    """Ordered review/release columns strictly between in_progress and done."""
    in_prog_pos = next((s["position"] for s in statuses if s["key"] == "in_progress"), -1)
    done_pos = next((s["position"] for s in statuses if s.get("is_done") or s["key"] == "done"), 10**9)
    return [
        s for s in statuses
        if s["position"] > in_prog_pos
        and s["position"] < done_pos
        and not s.get("is_done")
        and not s.get("is_cancelled")
        and s["key"] != "blocked"
    ]

def resolve_status_arg(statuses, raw):
    if not raw: return None
    norm = raw.strip().lower().replace("-", "_").replace(" ", "_")
    for s in statuses:
        if s["key"].lower() == norm: return s
    raw_low = raw.strip().lower()
    for s in statuses:
        if s["label"].strip().lower() == raw_low: return s
    return None

def _set_status(args, status, strict=False):
    conn = connect()
    existing = conn.execute("SELECT * FROM tasks WHERE id=?", (args.id,)).fetchone()
    target_status = status
    if existing:
        statuses = project_statuses(conn, existing["project_id"])
        keys = [s["key"] for s in statuses]
        if target_status == "review" and "review" not in keys:
            review_cols = intermediate_review_statuses(statuses)
            if review_cols:
                target_status = review_cols[0]["key"]
        resolved = resolve_status_arg(statuses, target_status)
        if strict and not resolved:
            print(json.dumps({
                "error": "invalid_status",
                "status": status,
                "validStatuses": [{"key": s["key"], "label": s["label"]} for s in statuses],
            }, ensure_ascii=False))
            raise SystemExit(2)
        if resolved:
            target_status = resolved["key"]
        is_target_done = bool(resolved and resolved.get("is_done")) or target_status == "done"
        if is_target_done and not getattr(args, "force", False):
            review_cols = intermediate_review_statuses(statuses)
            if len(review_cols) >= 2:
                last_stage = review_cols[-1]["key"]
                if existing["status"] not in (last_stage, target_status):
                    suggested = review_cols[0]["key"]
                    print(json.dumps({
                        "error": "skipped_review_stages",
                        "currentStatus": existing["status"],
                        "targetStatus": target_status,
                        "requiredPriorStage": last_stage,
                        "pipeline": [s["key"] for s in review_cols],
                        "hint": (
                            f"This project has multi-stage review columns ({' -> '.join(s['key'] for s in review_cols)}). "
                            f"Move the ticket with `jefecito status {args.id} {suggested} --note \"...\"` "
                            f"(or the appropriate review column) instead of jumping straight to `{target_status}`, "
                            f"or pass --force only after verifying in production."
                        ),
                    }, ensure_ascii=False))
                    raise SystemExit(2)
    if not getattr(args,"direct_db",False):
        api=api_request("PATCH", f"/api/tasks/{urllib.request.quote(args.id)}", {"status":target_status})
        if api is not None:
            # note in event log via note endpoint? patch does not log note; do separate note if provided
            if args.note:
                api_request("POST", f"/api/tasks/{urllib.request.quote(args.id)}/note", {"note":args.note,"append":True,"actor":args.actor,"harness":args.harness})
                api=api_request("GET", f"/api/tasks/{urllib.request.quote(args.id)}") or api
            print(json.dumps(api, ensure_ascii=False)); return
    r = existing
    if not r: print(json.dumps({"error":"not_found"})); return
    ts = now(); old=r["status"]
    started = r["started_at"] or (ts if target_status=="in_progress" else None)
    done = ts if target_status=="done" else None
    conn.execute("UPDATE tasks SET status=?, updated_at=?, started_at=?, completed_at=? WHERE id=?", (target_status,ts,started,done,args.id))
    log_event(conn, args.id, "status_changed", old, target_status, args.actor, args.harness, args.note or "")
    conn.commit()
    r2 = conn.execute("SELECT * FROM tasks WHERE id=?", (args.id,)).fetchone()
    print(json.dumps(row(r2), ensure_ascii=False))

def cmd_statuses(args):
    conn = connect()
    pid = resolve_project(conn, getattr(args, "project", None)) or ensure_default_project(conn)
    statuses = project_statuses(conn, pid)
    if getattr(args, "format", "text") == "json":
        print(json.dumps(statuses, ensure_ascii=False)); return
    for s in statuses:
        flags = []
        if s.get("is_done"): flags.append("done")
        if s.get("is_cancelled"): flags.append("cancelled")
        suffix = f"  [{','.join(flags)}]" if flags else ""
        print(f"{s['position']}: {s['key']:<28} {s['label']}{suffix}")

def cmd_claim(args):
    if not getattr(args,"direct_db",False):
        api=api_request("POST", f"/api/tasks/{urllib.request.quote(args.id)}/claim", {"actor":args.actor,"harness":args.harness,"session_id":args.session or "","lease_minutes":args.lease})
        if api is not None: print(json.dumps(api, ensure_ascii=False)); return
    conn = connect()
    r = conn.execute("SELECT * FROM tasks WHERE id=?", (args.id,)).fetchone()
    if not r: print(json.dumps({"error":"not_found"})); return
    lease = (datetime.now(timezone.utc) + timedelta(minutes=args.lease)).isoformat()
    ts = now()
    conn.execute("UPDATE tasks SET claimed_by=?, lease_expires_at=?, source_harness=?, session_id=?, updated_at=? WHERE id=?",
                 (args.actor, lease, args.harness, args.session or "", ts, args.id))
    log_event(conn, args.id, "claimed", r["status"], r["status"], args.actor, args.harness, f"lease={args.lease}m")
    conn.commit()
    r2 = conn.execute("SELECT * FROM tasks WHERE id=?", (args.id,)).fetchone()
    print(json.dumps(row(r2), ensure_ascii=False))

def cmd_show(args):
    api = api_request("GET", f"/api/tasks/{urllib.request.quote(args.id)}")
    if api is not None:
        if api is None or api == "null": print("null"); return
        ev = api_request("GET", f"/api/events/{urllib.request.quote(args.id)}") or []
        print(json.dumps({"task":api, "events":ev}, ensure_ascii=False))
        return
    conn = connect()
    r = conn.execute("SELECT * FROM tasks WHERE id=?", (args.id,)).fetchone()
    if not r: print("null"); return
    task = row(r)
    ev = [row(x) for x in conn.execute("SELECT * FROM task_events WHERE task_id=? ORDER BY id DESC LIMIT 50", (args.id,)).fetchall()]
    print(json.dumps({"task":task, "events":ev}, ensure_ascii=False))

def cmd_note(args):
    if not getattr(args,"direct_db",False):
        api=api_request("POST", f"/api/tasks/{urllib.request.quote(args.id)}/note", {"note":args.note,"append":bool(args.append),"actor":args.actor,"harness":args.harness})
        if api is not None: print(json.dumps(api, ensure_ascii=False)); return
    conn = connect()
    r = conn.execute("SELECT * FROM tasks WHERE id=?", (args.id,)).fetchone()
    if not r: print(json.dumps({"error":"not_found"})); return
    ts = now()
    note = (args.note or "").strip()
    existing = r["notes"] or ""
    new_notes = (existing + ("\n" if existing and note else "") + note) if args.append else note
    conn.execute("UPDATE tasks SET notes=?, updated_at=? WHERE id=?", (new_notes, ts, args.id))
    log_event(conn, args.id, "note", r["status"], r["status"], args.actor, args.harness, note[:500])
    conn.commit()
    r2 = conn.execute("SELECT * FROM tasks WHERE id=?", (args.id,)).fetchone()
    print(json.dumps(row(r2), ensure_ascii=False))

def plan_row(r):
    return {"taskId": r["task_id"], "content": r["content"], "updatedBy": r["updated_by"],
            "updatedHarness": r["updated_harness"], "updatedAt": r["updated_at"]}

NEW_VERSION_SHARE = 0.5

def plan_change_share(old, new):
    """Share of non-blank lines that differ (0 = same, 1 = nothing in common); same rule as db.rs."""
    pool = {}
    for l in (x.strip() for x in old.splitlines()):
        if l: pool[l] = pool.get(l, 0) + 1
    old_n = sum(pool.values()); kept = 0; new_n = 0
    for l in (x.strip() for x in new.splitlines()):
        if not l: continue
        new_n += 1
        if pool.get(l, 0) > 0:
            pool[l] -= 1; kept += 1
    total = old_n + new_n
    return 0.0 if total == 0 else (total - 2 * kept) / total

def plan_version_label(major, minor):
    return f"Plan {major}" if minor == 0 else f"Amend {major}.{minor}"

def plan_version_row(r, with_content=False):
    d = {"id": r["id"], "taskId": r["task_id"], "major": r["major"], "minor": r["minor"], "reason": r["reason"],
         "author": r["author"], "harness": r["harness"], "createdAt": r["created_at"], "chars": r["chars"]}
    if with_content: d["content"] = r["content"]
    return d

def next_plan_version(latest, content, mode):
    """(major, minor) for a save, or None when it adds no version (cleared or unchanged)."""
    if not content.strip(): return None
    if latest is None: return (1, 0)
    if latest["content"] == content: return None
    new = mode == "new" or (mode == "auto" and plan_change_share(latest["content"], content) > NEW_VERSION_SHARE)
    return (latest["major"] + 1, 0) if new else (latest["major"], latest["minor"] + 1)

def print_plan_versions(rows, fmt):
    if fmt == "json":
        print(json.dumps(rows, ensure_ascii=False)); return
    if not rows:
        print("No plan versions yet."); return
    for v in rows:
        why = f" - {v['reason']}" if v["reason"] else ""
        print(f"{plan_version_label(v['major'], v['minor']):<11} {v['createdAt'][:16]}  {v['author']}/{v['harness']}  {v['chars']} chars{why}")

def read_plan_input(args):
    """Return the new plan text from --file (use '-' for stdin) or --set, or None to just read."""
    if args.file is not None:
        if args.file == "-":
            import sys
            return sys.stdin.read()
        return Path(args.file).read_text(encoding="utf-8-sig")
    if args.set is not None:
        return args.set
    if args.clear:
        return ""
    return None

def cmd_plan(args):
    qid = urllib.request.quote(args.id)
    if getattr(args, "versions", False):
        api = api_request("GET", f"/api/tasks/{qid}/plan/versions")
        if api is None:
            conn = connect()
            api = [plan_version_row(r) for r in conn.execute(
                "SELECT id, task_id, major, minor, reason, author, harness, created_at, length(content) AS chars FROM task_plan_versions WHERE task_id=? ORDER BY major, minor, id", (args.id,))]
        print_plan_versions(api, getattr(args, "format", "text")); return
    content = read_plan_input(args)
    mode = getattr(args, "mode", None) or "auto"
    reason = (getattr(args, "reason", None) or "").strip()[:500]
    if content is None:
        api = api_request("GET", f"/api/tasks/{qid}/plan")
        if api is not None:
            print(api["content"] if args.raw else json.dumps(api, ensure_ascii=False)); return
        conn = connect()
        r = conn.execute("SELECT * FROM task_plans WHERE task_id=?", (args.id,)).fetchone()
        if not r: print("" if args.raw else "null"); return
        print(r["content"] if args.raw else json.dumps(plan_row(r), ensure_ascii=False)); return
    api = api_request("POST", f"/api/tasks/{qid}/plan", {"content": content, "actor": args.actor, "harness": args.harness, "reason": reason, "mode": mode})
    if api is not None: print(json.dumps(api, ensure_ascii=False)); return
    conn = connect()
    t = conn.execute("SELECT * FROM tasks WHERE id=?", (args.id,)).fetchone()
    if not t: print(json.dumps({"error":"not_found"})); return
    ts = now()
    latest = conn.execute("SELECT major, minor, content FROM task_plan_versions WHERE task_id=? ORDER BY major DESC, minor DESC, id DESC LIMIT 1", (args.id,)).fetchone()
    version = next_plan_version(latest, content, mode)
    if version:
        conn.execute("INSERT INTO task_plan_versions (task_id, major, minor, content, reason, author, harness, created_at) VALUES (?,?,?,?,?,?,?,?)",
                     (args.id, version[0], version[1], content, reason, args.actor, args.harness, ts))
    conn.execute("""INSERT INTO task_plans(task_id,content,updated_by,updated_harness,updated_at) VALUES(?,?,?,?,?)
                 ON CONFLICT(task_id) DO UPDATE SET content=excluded.content, updated_by=excluded.updated_by,
                 updated_harness=excluded.updated_harness, updated_at=excluded.updated_at""",
                 (args.id, content, args.actor, args.harness, ts))
    conn.execute("UPDATE tasks SET updated_at=? WHERE id=?", (ts, args.id))
    if not content.strip(): note = "plan cleared"
    elif version: note = f"plan updated, {plan_version_label(*version)} ({len(content)} chars)" + (f": {reason}" if reason else "")
    else: note = f"plan updated ({len(content)} chars)"
    log_event(conn, args.id, "plan", t["status"], t["status"], args.actor, args.harness, note)
    conn.commit()
    r = conn.execute("SELECT * FROM task_plans WHERE task_id=?", (args.id,)).fetchone()
    print(json.dumps(plan_row(r), ensure_ascii=False))

def plan_comment_row(r):
    return {
        "id": r["id"], "taskId": r["task_id"], "quote": r["quote"],
        "prefix": r["prefix"], "suffix": r["suffix"], "section": r["section"],
        "body": r["body"], "status": r["status"], "author": r["author"],
        "createdAt": r["created_at"], "resolvedAt": r["resolved_at"],
    }

def cmd_plan_comments(args):
    qid = urllib.request.quote(args.id)
    if args.resolve_all:
        api = api_request("POST", f"/api/tasks/{qid}/plan-comments/resolve-all", {"actor": args.actor, "harness": args.harness})
        if api is not None: print(json.dumps(api, ensure_ascii=False)); return
        conn = connect(); ts = now()
        cur = conn.execute("UPDATE task_plan_comments SET status='resolved', resolved_at=? WHERE task_id=? AND status='open'", (ts, args.id))
        if cur.rowcount:
            conn.execute("UPDATE tasks SET updated_at=? WHERE id=?", (ts, args.id))
            log_event(conn, args.id, "note", None, None, args.actor, args.harness, f"resolved {cur.rowcount} plan comment(s)")
        conn.commit()
        print(json.dumps({"resolved": cur.rowcount})); return
    if args.resolve or args.reopen:
        cid = args.resolve or args.reopen
        status = "resolved" if args.resolve else "open"
        qcid = urllib.request.quote(cid)
        api = api_request("PATCH", f"/api/plan-comments/{qcid}", {"status": status, "actor": args.actor, "harness": args.harness})
        if api is not None: print(json.dumps(api, ensure_ascii=False)); return
        conn = connect(); ts = now()
        r = conn.execute("SELECT * FROM task_plan_comments WHERE id=?", (cid,)).fetchone()
        if not r: print(json.dumps({"error": "not_found"})); return
        conn.execute("UPDATE task_plan_comments SET status=?, resolved_at=? WHERE id=?", (status, ts if status == "resolved" else None, cid))
        conn.execute("UPDATE tasks SET updated_at=? WHERE id=?", (ts, r["task_id"]))
        conn.commit()
        r = conn.execute("SELECT * FROM task_plan_comments WHERE id=?", (cid,)).fetchone()
        print(json.dumps(plan_comment_row(r), ensure_ascii=False)); return
    if args.delete:
        qcid = urllib.request.quote(args.delete)
        api = api_request("DELETE", f"/api/plan-comments/{qcid}")
        if api is not None: print(json.dumps(api, ensure_ascii=False)); return
        conn = connect()
        cur = conn.execute("DELETE FROM task_plan_comments WHERE id=?", (args.delete,))
        conn.commit()
        print(json.dumps({"deleted": cur.rowcount > 0})); return
    if args.add:
        if not args.quote or not args.body:
            print(json.dumps({"error": "--quote and --body are required with --add"})); return
        payload = {"quote": args.quote, "body": args.body, "section": args.section or "", "actor": args.actor, "harness": args.harness}
        api = api_request("POST", f"/api/tasks/{qid}/plan-comments", payload)
        if api is not None: print(json.dumps(api, ensure_ascii=False)); return
        conn = connect()
        t = conn.execute("SELECT * FROM tasks WHERE id=?", (args.id,)).fetchone()
        if not t: print(json.dumps({"error": "not_found"})); return
        ts = now(); cid = f"PC-{uuid.uuid4().hex[:8].upper()}"
        conn.execute("INSERT INTO task_plan_comments(id,task_id,quote,prefix,suffix,section,body,status,author,created_at,resolved_at) VALUES(?,?,?,?,?,?,?,'open',?,?,NULL)",
                     (cid, args.id, args.quote.strip(), "", "", (args.section or "").strip(), args.body.strip(), args.actor, ts))
        conn.execute("UPDATE tasks SET updated_at=? WHERE id=?", (ts, args.id))
        conn.commit()
        r = conn.execute("SELECT * FROM task_plan_comments WHERE id=?", (cid,)).fetchone()
        print(json.dumps(plan_comment_row(r), ensure_ascii=False)); return
    items = api_request("GET", f"/api/tasks/{qid}/plan-comments")
    if items is None:
        conn = connect()
        rows = conn.execute("SELECT * FROM task_plan_comments WHERE task_id=? ORDER BY CASE WHEN status='open' THEN 0 ELSE 1 END, created_at ASC", (args.id,)).fetchall()
        items = [plan_comment_row(r) for r in rows]
    if not args.all:
        items = [c for c in items if c.get("status") == "open"]
    if args.format == "json":
        print(json.dumps(items, ensure_ascii=False, indent=2)); return
    if not items:
        print(f"No {'plan' if args.all else 'open plan'} comments on {args.id}.")
        return
    for i, c in enumerate(items, 1):
        sec = f" [{c['section']}]" if c.get("section") else ""
        st = f" ({c['status']})" if args.all else ""
        print(f"{i}. {c['id']}{sec}{st}")
        print(f"   > \"{c['quote']}\"")
        print(f"   Comment: {c['body']}")

STEP_ACTION_STATUS = {"start": "doing", "done": "done", "skip": "skipped", "reopen": "todo"}
STEP_MARK = {"todo": "[ ]", "doing": "[>]", "done": "[x]", "skipped": "[-]"}

def step_row(r):
    return {"id": r["id"], "taskId": r["task_id"], "title": r["title"], "status": r["status"], "position": r["position"],
            "harness": r["harness"], "note": r["note"], "createdAt": r["created_at"], "updatedAt": r["updated_at"], "doneAt": r["done_at"]}

def cmd_step(args):
    """Steps (nodes) on a ticket: list ID, add ID TITLE, start|done|skip|reopen STEP_ID, rm STEP_ID. Same rules as db.rs."""
    act = args.action
    if act == "list":
        qid = urllib.request.quote(args.id)
        items = api_request("GET", f"/api/tasks/{qid}/steps")
        if items is None:
            conn = connect()
            items = [step_row(r) for r in conn.execute("SELECT * FROM task_steps WHERE task_id=? ORDER BY position, created_at", (args.id,)).fetchall()]
        if args.format == "json":
            print(json.dumps(items, ensure_ascii=False, indent=2)); return
        if not items:
            print(f"No steps on {args.id}. Add one: jefecito step add {args.id} \"<what to do>\""); return
        counted = [x for x in items if x["status"] != "skipped"]
        print(f"{args.id}: {sum(1 for x in counted if x['status'] == 'done')}/{len(counted)} steps done")
        for i, x in enumerate(items, 1):
            who = f" ({x['harness']})" if x.get("harness") else ""
            print(f"{i}. {STEP_MARK.get(x['status'], '[ ]')} {x['title']}{who}  {x['id']}")
            if x.get("note"): print(f"     {x['note']}")
        return
    if act == "add":
        title = (args.title or "").strip()
        if not title: print(json.dumps({"error": "a step title is required: jefecito step add ID \"title\""})); return
        qid = urllib.request.quote(args.id)
        api = api_request("POST", f"/api/tasks/{qid}/steps", {"title": title, "stepHarness": args.agent or "", "actor": args.actor, "harness": args.harness})
        if api is not None: print(json.dumps(api, ensure_ascii=False)); return
        conn = connect()
        t = conn.execute("SELECT * FROM tasks WHERE id=?", (args.id,)).fetchone()
        if not t: print(json.dumps({"error": "not_found"})); return
        ts = now(); sid = f"ST-{uuid.uuid4().hex[:8].upper()}"
        pos = conn.execute("SELECT COALESCE(MAX(position)+1,0) FROM task_steps WHERE task_id=?", (args.id,)).fetchone()[0]
        conn.execute("INSERT INTO task_steps(id,task_id,title,status,position,harness,note,created_at,updated_at,done_at) VALUES(?,?,?,'todo',?,?,'',?,?,NULL)",
                     (sid, args.id, title[:300], pos, (args.agent or "").strip(), ts, ts))
        conn.execute("UPDATE tasks SET updated_at=? WHERE id=?", (ts, args.id))
        log_event(conn, args.id, "updated", t["status"], t["status"], args.actor, args.harness, f"step added: {title[:80]}")
        conn.commit()
        print(json.dumps(step_row(conn.execute("SELECT * FROM task_steps WHERE id=?", (sid,)).fetchone()), ensure_ascii=False)); return
    if act == "rm":
        qsid = urllib.request.quote(args.id)
        api = api_request("DELETE", f"/api/steps/{qsid}")
        if api is not None: print(json.dumps(api, ensure_ascii=False)); return
        conn = connect()
        r = conn.execute("SELECT task_id FROM task_steps WHERE id=?", (args.id,)).fetchone()
        if not r: print(json.dumps({"error": "not_found"})); return
        conn.execute("DELETE FROM task_steps WHERE id=?", (args.id,))
        conn.execute("UPDATE tasks SET updated_at=? WHERE id=?", (now(), r["task_id"]))
        conn.commit()
        print(json.dumps({"deleted": True})); return
    status = STEP_ACTION_STATUS[act]
    body = {"status": status, "actor": args.actor, "harness": args.harness}
    if args.note is not None: body["note"] = args.note
    api = api_request("PATCH", f"/api/steps/{urllib.request.quote(args.id)}", body)
    if api is not None: print(json.dumps(api, ensure_ascii=False)); return
    conn = connect()
    r = conn.execute("SELECT * FROM task_steps WHERE id=?", (args.id,)).fetchone()
    if not r: print(json.dumps({"error": "not_found"})); return
    ts = now()
    done_at = (r["done_at"] or ts) if status == "done" else None
    note = args.note if args.note is not None else r["note"]
    conn.execute("UPDATE task_steps SET status=?, note=?, updated_at=?, done_at=? WHERE id=?", (status, note, ts, done_at, args.id))
    conn.execute("UPDATE tasks SET updated_at=? WHERE id=?", (ts, r["task_id"]))
    if status != r["status"]:
        log_event(conn, r["task_id"], "updated", None, None, args.actor, args.harness, f"step {status}: {r['title'][:80]}")
    conn.commit()
    print(json.dumps(step_row(conn.execute("SELECT * FROM task_steps WHERE id=?", (args.id,)).fetchone()), ensure_ascii=False))

SCREEN_MAX_BYTES = 20 * 1024 * 1024

def sniff_image(data):
    """(extension, mime) of a PNG/JPEG/GIF/WebP image from its first bytes, else None."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"): return ("png", "image/png")
    if data.startswith(b"\xff\xd8\xff"): return ("jpg", "image/jpeg")
    if data.startswith(b"GIF87a") or data.startswith(b"GIF89a"): return ("gif", "image/gif")
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP": return ("webp", "image/webp")
    return None

def screen_kind(raw):
    s = (raw or "").strip().lower()
    if s in ("before", "old", "current"): return "before"
    if s in ("other", "misc", "reference"): return "other"
    return "after"

def screens_dir(task_id):
    safe = "".join(c for c in task_id if c.isalnum() or c in "-_")
    return db_path().parent / "attachments" / safe

def screen_row(r):
    return {"id": r["id"], "taskId": r["task_id"], "kind": r["kind"], "caption": r["caption"], "fileName": r["file_name"],
            "mime": r["mime"], "bytes": r["bytes"], "createdBy": r["created_by"], "harness": r["harness"], "createdAt": r["created_at"],
            "path": str(screens_dir(r["task_id"]) / r["file_name"])}

def cmd_shot(args):
    """Screenshots on a ticket (Screens tab): add, list, rm."""
    if args.action == "list":
        api = api_request("GET", f"/api/tasks/{urllib.request.quote(args.id)}/screens")
        if api is not None: print(json.dumps(api, ensure_ascii=False)); return
        conn = connect()
        rows = conn.execute("SELECT * FROM task_screens WHERE task_id=? ORDER BY created_at, id", (args.id,)).fetchall()
        print(json.dumps([screen_row(r) for r in rows], ensure_ascii=False)); return
    if args.action == "rm":
        api = api_request("DELETE", f"/api/screens/{urllib.request.quote(args.id)}")
        if api is not None: print(json.dumps(api)); return
        conn = connect()
        r = conn.execute("SELECT * FROM task_screens WHERE id=?", (args.id,)).fetchone()
        if not r: print(json.dumps({"error": "not_found"})); sys.exit(1)
        conn.execute("DELETE FROM task_screens WHERE id=?", (args.id,))
        try: (screens_dir(r["task_id"]) / r["file_name"]).unlink()
        except OSError: pass
        t = conn.execute("SELECT status FROM tasks WHERE id=?", (r["task_id"],)).fetchone()
        if t: log_event(conn, r["task_id"], "screen", t["status"], t["status"], args.actor, args.harness, f"{r['kind']} screenshot removed")
        conn.commit(); print(json.dumps({"deleted": True})); return
    # add
    if not args.file:
        print(json.dumps({"error": "shot add needs an image file"}), file=sys.stderr); sys.exit(2)
    src = Path(args.file).expanduser().resolve()
    kind = "before" if args.before else "other" if args.other else "after"
    api = api_request("POST", f"/api/tasks/{urllib.request.quote(args.id)}/screens",
                      {"path": str(src), "kind": kind, "caption": args.caption or "", "actor": args.actor, "harness": args.harness}, timeout=30)
    if api is not None: print(json.dumps(api, ensure_ascii=False)); return
    try: data = src.read_bytes()
    except OSError as e: print(json.dumps({"error": f"cannot read {src}: {e}"}), file=sys.stderr); sys.exit(2)
    if len(data) > SCREEN_MAX_BYTES: print(json.dumps({"error": "image larger than 20 MB"}), file=sys.stderr); sys.exit(2)
    sniff = sniff_image(data)
    if not sniff: print(json.dumps({"error": "not an image: PNG, JPEG, GIF or WebP expected"}), file=sys.stderr); sys.exit(2)
    conn = connect()
    t = conn.execute("SELECT * FROM tasks WHERE id=?", (args.id,)).fetchone()
    if not t: print(json.dumps({"error": "not_found"})); sys.exit(1)
    sid = "SCR-" + uuid.uuid4().hex[:10].upper()
    fname = f"{sid}.{sniff[0]}"
    d = screens_dir(args.id); d.mkdir(parents=True, exist_ok=True)
    (d / fname).write_bytes(data)
    ts = now(); caption = (args.caption or "").strip()
    conn.execute("INSERT INTO task_screens(id,task_id,kind,caption,file_name,mime,bytes,created_by,harness,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
                 (sid, args.id, kind, caption, fname, sniff[1], len(data), args.actor, args.harness, ts))
    conn.execute("UPDATE tasks SET updated_at=? WHERE id=?", (ts, args.id))
    log_event(conn, args.id, "screen", t["status"], t["status"], args.actor, args.harness, f"{kind} screenshot added" + (f": {caption}" if caption else ""))
    conn.commit()
    print(json.dumps(screen_row(conn.execute("SELECT * FROM task_screens WHERE id=?", (sid,)).fetchone()), ensure_ascii=False))

def cmd_stats(args):
    conn = connect()
    proj=getattr(args,"project",None)
    sql="SELECT status, COUNT(*) c FROM tasks"; p=[]
    pid = None
    if proj != "all":
        pid = resolve_project(conn, proj)
        if pid: sql += " WHERE project_id=?"; p.append(pid)
    sql += " GROUP BY status"
    rows = conn.execute(sql,p).fetchall()
    keys = [s["key"] for s in project_statuses(conn, pid)] if pid else [s[0] for s in DEFAULT_STATUSES]
    out = {s:0 for s in keys}; total=0
    for r in rows: out[r["status"]] = r["c"]; total += r["c"]
    out["total"] = total
    print(json.dumps(out, ensure_ascii=False))

NEEDS_APP = {"error": "needs_running_app", "hint": "repo tracing runs in the Jefecito app; start it, then retry"}

def cmd_trace(args):
    """Where a ticket's work lives across the project's repos, and which stages it reached."""
    res = api_request("GET", f"/api/tasks/{urllib.request.quote(args.id)}/trace", timeout=60)
    if res is None: print(json.dumps(NEEDS_APP)); return
    if args.format == "json": print(json.dumps(res, ensure_ascii=False)); return
    print(f"{res.get('taskId')}: found in {len(res.get('repos', []))} of {res.get('scannedRepos', 0)} repos")
    for w in res.get("warnings", []): print(f"  warning: {w}")
    for r in res.get("repos", []):
        stages = "  ".join(f"{s['stage']}:{s['commitCount'] if s['present'] else '-'}" if s.get("gitRef") else f"{s['stage']}:n/a" for s in r.get("stages", [])) or "no stages"
        print(f"  {r['repo']:<20} {stages:<28} commits:{len(r.get('commits', []))}  branches: {', '.join(r.get('branches', [])) or '-'}")

def cmd_trash(args):
    """Deleted tickets: list them, or restore one with its steps, plan, screens and history. Emptying the Trash is only in the app."""
    if args.action == "list":
        q = f"?projectId={urllib.request.quote(args.project)}" if args.project else ""
        items = api_request("GET", f"/api/trash{q}")
        if items is None:
            conn = connect()
            has = conn.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='task_trash'").fetchone()[0]
            rows = conn.execute("SELECT task_id, project_id, title, status, deleted_at, deleted_by FROM task_trash WHERE (? IS NULL OR project_id=?) ORDER BY deleted_at DESC", (args.project, args.project)).fetchall() if has else []
            items = [{"taskId": r[0], "projectId": r[1], "title": r[2], "status": r[3], "deletedAt": r[4], "deletedBy": r[5]} for r in rows]
        if args.format == "json": print(json.dumps(items, ensure_ascii=False, indent=2)); return
        if not items: print("The Trash is empty."); return
        for t in items: print(f"{t['taskId']}\t{t['status']:<11}\t{t['deletedAt'][:16]}\t{t['title']}")
        return
    if not args.id: print(json.dumps({"error": "a ticket id is required: jefecito trash restore ID"})); return
    res = api_request("POST", f"/api/trash/{urllib.request.quote(args.id)}/restore", {"actor": args.actor, "harness": args.harness})
    if res is None: print(json.dumps({"error": "needs_running_app", "hint": "restoring runs in the Jefecito app (or the ticket is not in the Trash); start it, then retry"})); return
    print(json.dumps(res, ensure_ascii=False))

def cmd_period(args):
    """Program calendar: periods (from, to) with the goals and tickets planned for them. list = all, current = today's."""
    from datetime import date as _date
    day = _date.today().isoformat()
    q = f"?on={day}" if args.period_cmd == "current" else ""
    rows = api_request("GET", f"/api/periods{q}")
    if rows is None:
        conn = connect()
        has = conn.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='plan_periods'").fetchone()[0]
        rows = []
        if has:
            sql = "SELECT * FROM plan_periods" + (" WHERE start_date<=? AND end_date>=?" if args.period_cmd == "current" else "") + " ORDER BY start_date, end_date, created_at"
            for r in conn.execute(sql, (day, day) if args.period_cmd == "current" else ()).fetchall():
                rows.append({"id": r["id"], "title": r["title"], "startDate": r["start_date"], "endDate": r["end_date"], "color": r["color"], "note": r["note"],
                             "goalIds": [x[0] for x in conn.execute("SELECT goal_id FROM plan_period_goals WHERE period_id=? ORDER BY goal_id", (r["id"],))],
                             "taskIds": [x[0] for x in conn.execute("SELECT task_id FROM plan_period_tasks WHERE period_id=? ORDER BY position, task_id", (r["id"],))]})
    if args.format == "json": print(json.dumps(rows, ensure_ascii=False)); return
    if not rows: print("No periods today." if args.period_cmd == "current" else "No periods yet: plan them in the app's Calendar."); return
    for p in rows:
        print(f"{p['id']}\t{p['startDate']} -> {p['endDate']}\t{p['title']}\tgoals:{len(p['goalIds'])} tickets:{len(p['taskIds'])}")
        if args.period_cmd == "current" and p["taskIds"]: print("  tickets: " + " ".join(p["taskIds"]))

def cmd_propose(args):
    """File a research proposal (Research room). Only when a person turned the board's curiosity switch on,
    within its daily budget; the proposal waits for a person to accept it. Needs the app running, so the
    switch and budget are checked in one place."""
    conn = connect()
    pid = resolve_project(conn, getattr(args, "project", None)) or ensure_default_project(conn)
    if args.title is None:
        res = api_request("GET", f"/api/projects/{urllib.request.quote(pid)}/curiosity")
        if res is None:
            row = conn.execute("SELECT * FROM projects WHERE id=?", (pid,)).fetchone()
            on = bool(row["curiosity_enabled"]) if row is not None and "curiosity_enabled" in row.keys() else False
            res = {"enabled": on, "used": None, "budget": row["curiosity_budget"] if on else None}
        print(json.dumps(res)); return
    url, token = api_info()
    if not url:
        print(json.dumps({"error": "needs_running_app", "hint": "proposals are filed through the Jefecito app (it checks the curiosity switch and budget); start it, then retry"})); sys.exit(2)
    body = json.dumps({"title": args.title, "description": args.description or "", "actor": args.actor, "harness": args.harness}).encode("utf-8")
    req = urllib.request.Request(f"{url}/api/projects/{urllib.request.quote(pid)}/proposals", data=body, method="POST")
    req.add_header("Authorization", f"Bearer {token}"); req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=5) as r: print(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        # A refusal (switch off, budget used up) carries its reason: show it and stop.
        print(e.read().decode("utf-8", "replace")); sys.exit(1)
    except Exception:
        print(json.dumps({"error": "needs_running_app", "hint": "the Jefecito app did not answer; start it, then retry"})); sys.exit(2)

def cmd_project_repos(args):
    """Repos that make up a project (manifest first, then git project paths)."""
    res = api_request("GET", f"/api/projects/{urllib.request.quote(args.id)}/repos", timeout=60)
    if res is None: print(json.dumps(NEEDS_APP)); return
    if args.format == "json": print(json.dumps(res, ensure_ascii=False)); return
    src = os.path.basename(res["manifestPath"]) if res.get("manifestPath") else "project paths"
    print(f"{res.get('projectId')}: {len(res.get('repos', []))} repos from {src}")
    for w in res.get("warnings", []): print(f"  warning: {w}")
    for r in res.get("repos", []):
        state = "" if r.get("present") else "  (not cloned)"
        stale = f"  stale: {', '.join(r['staleBranches'])}" if r.get("staleBranches") else ""
        print(f"  {r['name']:<20} {' -> '.join(r.get('stages', [])) or '-':<16} worktrees:{len(r.get('worktrees', []))}{stale}{state}")

def repo_dir(conn, pid, repo):
    """Folder of a project repo by name: a project path with that name, or a sibling of one (manifest layout)."""
    for r in conn.execute("SELECT path FROM project_paths WHERE project_id=?", (pid,)).fetchall():
        p = Path(r["path"])
        for cand in (p, p.parent / repo):
            if cand.name == repo and (cand / ".git").exists(): return cand
    return None

def cmd_deploy(args):
    """Deployments: mark (manual/script), list, sync (GitHub, needs the app)."""
    pid_arg = urllib.request.quote(args.project)
    if args.deploy_cmd == "sync":
        res = api_request("POST", f"/api/projects/{pid_arg}/deployments/sync", {}, timeout=120)
        if res is None: print(json.dumps(NEEDS_APP)); return
        print(json.dumps(res, ensure_ascii=False)); return
    if args.deploy_cmd == "list":
        qs = f"limit={args.limit}" + (f"&repo={urllib.request.quote(args.repo)}" if args.repo else "") + (f"&env={urllib.request.quote(args.env)}" if args.env else "")
        res = api_request("GET", f"/api/projects/{pid_arg}/deployments?{qs}")
        if res is None:
            conn = connect(); pid = resolve_project(conn, args.project)
            sql = "SELECT * FROM deployments WHERE project_id=?"; p = [pid]
            if args.repo: sql += " AND repo=?"; p.append(args.repo)
            if args.env: sql += " AND environment=?"; p.append(args.env.strip().lower())
            res = [{"repo": r["repo"], "environment": r["environment"], "commitSha": r["commit_sha"], "deployedAt": r["deployed_at"], "source": r["source"], "note": r["note"]}
                   for r in conn.execute(sql + " ORDER BY deployed_at DESC LIMIT ?", p + [args.limit]).fetchall()]
        if args.format == "json": print(json.dumps(res, ensure_ascii=False)); return
        for d in res: print(f"{d['deployedAt'][:16]}  {d['environment']:<8} {d['repo']:<20} {d['commitSha'][:8]}  {d['source']:<7} {d.get('note','')}")
        return
    # mark
    body = {"repo": args.repo, "environment": args.env, "rev": args.rev, "note": args.note or "", "actor": args.actor, "source": args.source}
    res = api_request("POST", f"/api/projects/{pid_arg}/deployments", body, timeout=30)
    if res is not None:
        print(json.dumps(res, ensure_ascii=False)); return
    conn = connect()
    pid = resolve_project(conn, args.project)
    if not pid: print(json.dumps({"error": f"project {args.project} not found"}), file=sys.stderr); sys.exit(2)
    d = repo_dir(conn, pid, args.repo)
    if not d: print(json.dumps({"error": f"repo {args.repo} not found among project paths"}), file=sys.stderr); sys.exit(2)
    sha = None
    for cand in (args.rev, f"origin/{args.rev}"):
        out = subprocess.run(["git", "-C", str(d), "rev-parse", "-q", "--verify", f"{cand}^{{commit}}"], capture_output=True, text=True)
        if out.returncode == 0: sha = out.stdout.strip(); break
    if not sha: print(json.dumps({"error": f"{args.rev} is not a commit in {args.repo}"}), file=sys.stderr); sys.exit(2)
    did = "DEP-" + uuid.uuid4().hex[:8].upper(); ts = now()
    conn.execute("INSERT INTO deployments(id,project_id,repo,environment,commit_sha,deployed_at,source,external_id,actor,url,note,created_at) VALUES(?,?,?,?,?,?,?,'',?,'',?,?)",
                 (did, pid, args.repo, (args.env or "prod").strip().lower(), sha, ts, args.source, args.actor, args.note or "", ts))
    conn.commit()
    print(json.dumps({"id": did, "projectId": pid, "repo": args.repo, "environment": (args.env or "prod").strip().lower(), "commitSha": sha, "deployedAt": ts, "source": args.source}, ensure_ascii=False))

def cmd_project_graph(args):
    """One repo's history (stage + ticket branches) with ticket IDs per commit."""
    qs = f"limit={args.limit}" + (f"&repo={urllib.request.quote(args.repo)}" if args.repo else "") + ("&all=1" if args.all else "")
    res = api_request("GET", f"/api/projects/{urllib.request.quote(args.id)}/graph?{qs}", timeout=60)
    if res is None: print(json.dumps(NEEDS_APP)); return
    if args.format == "json": print(json.dumps(res, ensure_ascii=False)); return
    stages = ", ".join(f"{s['stage']}={s['gitRef']}" for s in res.get("stages", []))
    print(f"{res.get('repo')}: {len(res.get('commits', []))}{'+' if res.get('truncated') else ''} commits, {res.get('refsWalked', 0)} branches ({stages}); repos: {', '.join(res.get('repos', []))}")
    for w in res.get("warnings", []): print(f"  warning: {w}")
    for c in res.get("commits", []):
        mark = "M" if len(c.get("parents", [])) > 1 else "*"
        refs = f" ({', '.join(c['refs'])})" if c.get("refs") else ""
        tickets = f" [{' '.join(c['tickets'])}]" if c.get("tickets") else ""
        print(f"  {mark} {c['shortHash']}{refs}{tickets} {c['subject']}")

def cmd_move(args):
    """Set (--parent ID) or clear (--parent none) a ticket's parent."""
    tid = args.id.strip().upper()
    parent = "" if args.parent.strip().lower() in ("", "none", "-") else args.parent.strip().upper()
    if not getattr(args,"direct_db",False):
        res = api_request("POST", f"/api/tasks/{urllib.request.quote(tid)}/parent", {"parentId": parent, "actor": args.actor, "harness": args.harness})
        if res is not None:
            print(json.dumps(res, ensure_ascii=False)); return
    conn = connect()
    t = conn.execute("SELECT * FROM tasks WHERE id=?", (tid,)).fetchone()
    if not t: print(json.dumps({"error": f"task {tid} not found"}), file=sys.stderr); sys.exit(2)
    if parent:
        err = check_parent(conn, tid, t["project_id"], parent)
        if err: print(json.dumps({"error": err}), file=sys.stderr); sys.exit(2)
    conn.execute("UPDATE tasks SET parent_id=?, position=?, updated_at=? WHERE id=?", (parent or None, next_child_position(conn, parent) if parent else 0, now(), tid))
    log_event(conn, tid, "updated", t["status"], t["status"], args.actor, args.harness, f"parent: {parent}" if parent else "parent cleared")
    conn.commit()
    print(json.dumps(row(conn.execute("SELECT * FROM tasks WHERE id=?", (tid,)).fetchone()), ensure_ascii=False))

def cmd_tree(args):
    """A ticket and its descendants, with progress for each parent."""
    conn = connect()
    root = conn.execute("SELECT * FROM tasks WHERE id=?", (args.id.strip().upper(),)).fetchone()
    if not root: print(json.dumps({"error": f"task {args.id} not found"}), file=sys.stderr); sys.exit(2)
    def build(r, depth):
        kids = conn.execute("SELECT * FROM tasks WHERE parent_id=? ORDER BY position, created_at", (r["id"],)).fetchall() if depth < 64 else []
        done, total = child_progress(conn, r["id"])
        return {**row(r), "childDone": done, "childCount": total, "children": [build(k, depth+1) for k in kids]}
    tree = build(root, 0)
    if args.format == "json": print(json.dumps(tree, ensure_ascii=False)); return
    def show(n, indent):
        prog = f"  [{n['childDone']}/{n['childCount']}]" if n["children"] else ""
        print(f"{'  '*indent}{n['id']}  {n['status']:<11} {n['kind']:<6} {n['title']}{prog}")
        for k in n["children"]: show(k, indent+1)
    show(tree, 0)

def matrix_mark(cell):
    """Full/partial/none glyph for one stage cell: all expected repos, some, or none."""
    have, want = len(cell.get("presentIn", [])), len(cell.get("expectedIn", []))
    if want == 0: return "."
    return "*" if have >= want else ("~" if have else "o")

def cmd_project_matrix(args):
    """Ticket x stage across the project's repos (* all repos, ~ some, o none, . stage n/a)."""
    res = api_request("GET", f"/api/projects/{urllib.request.quote(args.id)}/matrix", timeout=60)
    if res is None: print(json.dumps(NEEDS_APP)); return
    if args.format == "json": print(json.dumps(res, ensure_ascii=False)); return
    stages = res.get("stages", [])
    print(f"{res.get('projectId')}: {len(res.get('rows', []))} tickets in {res.get('scannedRepos', 0)} repos")
    for w in res.get("warnings", []): print(f"  warning: {w}")
    print(f"  {'ticket':<14} {'branch':<7}" + "".join(f"{s:<8}" for s in stages))
    for r in res.get("rows", [])[: args.limit]:
        marks = "".join(f"{matrix_mark(c):<8}" for c in r.get("cells", []))
        print(f"  {r['taskId']:<14} {('*' if r.get('branchIn') else '.'):<7}{marks}")

def cmd_project(args):
    conn=connect()
    if args.project_cmd=="list":
        active=get_active_project(conn)
        rows=conn.execute("SELECT * FROM projects ORDER BY COALESCE(last_opened_at,updated_at) DESC, name ASC").fetchall()
        out=[]
        for r in rows:
            paths=[x["path"] for x in conn.execute("SELECT path FROM project_paths WHERE project_id=? ORDER BY path", (r["id"],)).fetchall()]
            d=row(r); d["paths"]=paths; d["active"]=(active==r["id"]); out.append(d)
        print(json.dumps(out, ensure_ascii=False))
    elif args.project_cmd=="add":
        ts=now(); pid="PRJ-"+uuid.uuid4().hex[:8].upper()
        prefix=normalize_prefix(getattr(args,"prefix",None) or "JEF")
        conn.execute("INSERT INTO projects(id,name,description,ticket_prefix,created_at,updated_at,last_opened_at) VALUES(?,?,?,?,?,?,?)",(pid,args.name,args.description or "",prefix,ts,ts,ts))
        for pth in (args.path or []):
            if pth.strip(): conn.execute("INSERT OR IGNORE INTO project_paths(project_id,path,created_at) VALUES(?,?,?)",(pid,pth.strip(),ts))
        conn.commit(); set_active_project(conn,pid)
        cmd_project(argparse.Namespace(project_cmd="list"))
    elif args.project_cmd=="prefix":
        r=conn.execute("SELECT id FROM projects WHERE id=? OR LOWER(name)=LOWER(?)",(args.id,args.id)).fetchone()
        if not r: print(json.dumps({"error":"not_found"})); return
        clean=normalize_prefix(args.prefix)
        ts=now(); conn.execute("UPDATE projects SET ticket_prefix=?, updated_at=? WHERE id=?",(clean,ts,r["id"])); conn.commit()
        print(json.dumps({"ok":True,"project_id":r["id"],"ticket_prefix":clean}))
    elif args.project_cmd=="open":
        r=conn.execute("SELECT id FROM projects WHERE id=? OR LOWER(name)=LOWER(?)",(args.id,args.id)).fetchone()
        if not r: print(json.dumps({"error":"not_found"})); return
        set_active_project(conn,r["id"]); print(json.dumps({"active_project_id":r["id"]}))
    elif args.project_cmd=="current":
        print(json.dumps({"active_project_id":get_active_project(conn)}))
    elif args.project_cmd=="path-add":
        r=conn.execute("SELECT id FROM projects WHERE id=? OR LOWER(name)=LOWER(?)",(args.id,args.id)).fetchone()
        if not r: print(json.dumps({"error":"not_found"})); return
        ts=now(); conn.execute("INSERT OR IGNORE INTO project_paths(project_id,path,created_at) VALUES(?,?,?)",(r["id"],args.path,ts)); conn.commit()
        print(json.dumps({"ok":True,"project_id":r["id"],"path":args.path}))
    elif args.project_cmd in ("hide","unhide"):
        # Underground: a hidden board leaves the app's tabs, switcher and HQ tower until shown. Tickets are untouched.
        r=conn.execute("SELECT id FROM projects WHERE id=? OR LOWER(name)=LOWER(?)",(args.id,args.id)).fetchone()
        if not r: print(json.dumps({"error":"not_found"})); return
        hidden = args.project_cmd=="hide"
        api=api_request("POST", f"/api/projects/{urllib.request.quote(r['id'])}/hidden", {"hidden": hidden})
        if api is None:
            if not any(c[1]=="hidden" for c in conn.execute("PRAGMA table_info(projects)").fetchall()):
                conn.execute("ALTER TABLE projects ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0")
            conn.execute("UPDATE projects SET hidden=?, updated_at=? WHERE id=?",(int(hidden),now(),r["id"])); conn.commit()
        print(json.dumps({"ok":True,"project_id":r["id"],"hidden":hidden}))

def ensure_priority_tables(conn):
    conn.executescript("""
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
    CREATE INDEX IF NOT EXISTS idx_priority_items_order ON priority_items(completed, position, created_at);
    """)

def cmd_priority(args):
    conn = connect()
    ensure_priority_tables(conn)
    ts = now()
    if args.priority_cmd == "list":
        goals = [row(r) for r in conn.execute("SELECT * FROM priority_goals ORDER BY position ASC, created_at ASC").fetchall()]
        items = [row(r) for r in conn.execute("SELECT * FROM priority_items ORDER BY completed ASC, position ASC, created_at ASC").fetchall()]
        if args.format == "json":
            print(json.dumps({"goals": goals, "items": items}, ensure_ascii=False)); return
        if goals:
            print("Goals: " + " | ".join(f"[{g['id']}] {g['title']}" for g in goals))
        goal_map = {g["id"]: g["title"] for g in goals}
        active = [it for it in items if not it["completed"]]
        done = [it for it in items if it["completed"]]
        if not active:
            print("No active priorities.")
        for idx, it in enumerate(active, 1):
            if idx == 4:
                print("--- Top 3 Focus Line ---")
            tag = f" ({it['task_id']})" if it.get("task_id") else " (life)"
            g = f" [{goal_map[it['goal_id']]}]" if it.get("goal_id") in goal_map else ""
            print(f"#{idx} {it['id']}{tag}: {it['title']}{g}")
        if done:
            print(f"Completed: {len(done)}")
    elif args.priority_cmd == "add":
        pos = (conn.execute("SELECT COALESCE(MIN(position), 1) FROM priority_items WHERE completed=0").fetchone()[0] - 1) if args.top else (conn.execute("SELECT COALESCE(MAX(position), 0) FROM priority_items WHERE completed=0").fetchone()[0] + 1)
        pid = "PRI-" + uuid.uuid4().hex[:8].upper()
        conn.execute("INSERT INTO priority_items(id,kind,task_id,title,note,goal_id,position,completed,created_at,updated_at) VALUES(?,'freeform',NULL,?,?,?,?,0,?,?)",
                     (pid, args.title.strip(), (args.note or "").strip(), args.goal or None, pos, ts, ts))
        conn.commit()
        print(json.dumps(row(conn.execute("SELECT * FROM priority_items WHERE id=?", (pid,)).fetchone()), ensure_ascii=False))
    elif args.priority_cmd == "pin":
        tid = args.task_id.strip().upper()
        t = conn.execute("SELECT id, title FROM tasks WHERE id=?", (tid,)).fetchone()
        if not t: print(json.dumps({"error": f"task {tid} not found"}), file=sys.stderr); sys.exit(2)
        existing = conn.execute("SELECT id FROM priority_items WHERE task_id=? LIMIT 1", (tid,)).fetchone()
        if existing:
            pid = existing["id"]
            if args.top:
                min_pos = conn.execute("SELECT COALESCE(MIN(position), 1) FROM priority_items WHERE completed=0").fetchone()[0]
                conn.execute("UPDATE priority_items SET completed=0, position=?, updated_at=? WHERE id=?", (min_pos - 1, ts, pid))
            else:
                conn.execute("UPDATE priority_items SET completed=0, updated_at=? WHERE id=?", (ts, pid))
        else:
            pos = (conn.execute("SELECT COALESCE(MIN(position), 1) FROM priority_items WHERE completed=0").fetchone()[0] - 1) if args.top else (conn.execute("SELECT COALESCE(MAX(position), 0) FROM priority_items WHERE completed=0").fetchone()[0] + 1)
            pid = "PRI-" + uuid.uuid4().hex[:8].upper()
            conn.execute("INSERT INTO priority_items(id,kind,task_id,title,note,goal_id,position,completed,created_at,updated_at) VALUES(?,'ticket',?,?,'',?,?,0,?,?)",
                         (pid, tid, t["title"], args.goal or None, pos, ts, ts))
        conn.commit()
        print(json.dumps(row(conn.execute("SELECT * FROM priority_items WHERE id=?", (pid,)).fetchone()), ensure_ascii=False))
    elif args.priority_cmd == "done":
        val = 0 if args.undo else 1
        conn.execute("UPDATE priority_items SET completed=?, updated_at=? WHERE id=? OR task_id=?", (val, ts, args.id, args.id.upper()))
        conn.commit()
        r = conn.execute("SELECT * FROM priority_items WHERE id=? OR task_id=? LIMIT 1", (args.id, args.id.upper())).fetchone()
        print(json.dumps(row(r) if r else {"error": "not_found"}, ensure_ascii=False))
    elif args.priority_cmd == "rm":
        cur = conn.execute("DELETE FROM priority_items WHERE id=? OR task_id=?", (args.id, args.id.upper()))
        conn.commit()
        print(json.dumps({"deleted": cur.rowcount > 0}))
    elif args.priority_cmd == "goal-add":
        gid = "GOL-" + uuid.uuid4().hex[:8].upper()
        max_pos = conn.execute("SELECT COALESCE(MAX(position), 0) FROM priority_goals").fetchone()[0]
        conn.execute("INSERT INTO priority_goals(id,title,color,position,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                     (gid, args.title.strip(), (args.color or "#EA6A35").strip(), max_pos + 1, ts, ts))
        conn.commit()
        print(json.dumps(row(conn.execute("SELECT * FROM priority_goals WHERE id=?", (gid,)).fetchone()), ensure_ascii=False))
    elif args.priority_cmd == "goal-rm":
        cur = conn.execute("DELETE FROM priority_goals WHERE id=?", (args.id,))
        conn.commit()
        print(json.dumps({"deleted": cur.rowcount > 0}))

def cmd_gate(args):
    if args.gate_cmd == "request":
        api = api_request("POST", f"/api/tasks/{urllib.request.quote(args.id)}/gates/request", {
            "gateKey": args.gate, "targetBranch": args.branch, "summary": args.summary or "",
            "actor": args.actor, "harness": args.harness
        })
        if api is not None:
            print(json.dumps(api, ensure_ascii=False)); return
        conn = connect()
        t = conn.execute("SELECT * FROM tasks WHERE id=?", (args.id,)).fetchone()
        if not t: print(json.dumps({"error":"not_found"})); return
        aid = "APR-" + uuid.uuid4().hex[:8].upper()
        ts = now()
        conn.execute("""INSERT INTO task_approvals(id,task_id,project_id,gate_key,target_branch,commit_sha,status,summary,diff_stat,requested_by,requested_harness,decided_by,decision_note,created_at,decided_at)
                     VALUES(?,?,?,?,?,'','pending',?,'',?,?,'','',?,NULL)""",
                     (aid, t["id"], t["project_id"], args.gate, args.branch, args.summary or "", args.actor, args.harness, ts))
        log_event(conn, t["id"], "gate_requested", t["status"], t["status"], args.actor, args.harness, f"gate={args.gate} branch={args.branch} {args.summary or ''}")
        conn.commit()
        r = conn.execute("SELECT * FROM task_approvals WHERE id=?", (aid,)).fetchone()
        print(json.dumps(row(r), ensure_ascii=False))
    elif args.gate_cmd == "check":
        qs = f"task_id={urllib.request.quote(args.id)}&branch={urllib.request.quote(args.branch)}"
        api = api_request("GET", "/api/gates/check?" + qs)
        if api is not None:
            print(json.dumps(api, ensure_ascii=False))
            if not api.get("allowed", False): raise SystemExit(2)
            return
        conn = connect()
        t = conn.execute("SELECT project_id FROM tasks WHERE id=?", (args.id,)).fetchone()
        pid = t["project_id"] if t else ""
        pr = conn.execute("SELECT protected_branches FROM projects WHERE id=?", (pid,)).fetchone() if pid else None
        protected = [b.strip().lower() for b in ((pr["protected_branches"] if pr else "main,master,prod") or "").split(",") if b.strip()]
        br = (args.branch or "").strip()
        if br.lower() not in protected:
            print(json.dumps({"allowed":True,"requiresApproval":False,"targetBranch":br,"reason":f"Branch '{br}' is in autonomous zone."}))
            return
        ap = conn.execute("SELECT id FROM task_approvals WHERE task_id=? AND status='approved' AND (target_branch='' OR LOWER(target_branch)=LOWER(?)) ORDER BY decided_at DESC LIMIT 1", (args.id, br)).fetchone()
        if ap:
            print(json.dumps({"allowed":True,"requiresApproval":True,"targetBranch":br,"approvalId":ap["id"],"reason":f"Approved ({ap['id']})."}))
        else:
            print(json.dumps({"allowed":False,"requiresApproval":True,"targetBranch":br,"reason":f"Blocked: protected branch '{br}' requires human approval in Jefecito."}))
            raise SystemExit(2)
    elif args.gate_cmd == "list":
        qs = f"task_id={urllib.request.quote(args.id)}" if getattr(args, "id", None) else ""
        api = api_request("GET", "/api/gates" + ("?" + qs if qs else ""))
        if api is not None:
            print(json.dumps(api, ensure_ascii=False)); return
        conn = connect()
        if getattr(args, "id", None):
            rows = [row(r) for r in conn.execute("SELECT * FROM task_approvals WHERE task_id=? ORDER BY created_at DESC", (args.id,)).fetchall()]
        else:
            rows = [row(r) for r in conn.execute("SELECT * FROM task_approvals ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC LIMIT 100").fetchall()]
        print(json.dumps(rows, ensure_ascii=False))
    elif args.gate_cmd in ("approve", "reject"):
        # Gate decisions belong to a person and are made in the app only, so an agent running this
        # CLI cannot approve its own merge. The subcommands stay to say so instead of "unknown command".
        print(json.dumps({"error": "gate_decisions_in_app", "hint": "approve or reject gates in the Jefecito app (ticket Updates, Inbox or the column panel); agents wait with: jefecito gate check ID --branch BRANCH"}))
        sys.exit(2)

def main():
    p = argparse.ArgumentParser(prog="jefecito", description="Jefecito dev command board CLI")
    sub = p.add_subparsers(dest="cmd", required=True)
    def common(sp):
        sp.add_argument("--actor", default=os.environ.get("JEFECITO_ACTOR","agent"))
        sp.add_argument("--harness", default=os.environ.get("JEFECITO_HARNESS","cli"))
        sp.add_argument("--session", default=os.environ.get("JEFECITO_SESSION",""))
    a=sub.add_parser("add"); a.add_argument("title"); a.add_argument("--description"); a.add_argument("--status", default="backlog"); a.add_argument("--priority", default="normal", help="urgent, high, normal or low (P0-P3 also work)"); a.add_argument("--kind", default="task"); a.add_argument("--project"); a.add_argument("--repo"); a.add_argument("--branch"); a.add_argument("--owner"); a.add_argument("--acceptance"); a.add_argument("--notes"); a.add_argument("--parent", help="create as a child of this ticket (epic)"); a.add_argument("--assign-harness", help="target harness for this ticket (e.g. local, agy, claude, codex, opencode, grok)"); a.add_argument("--assign-model", help="optional local model for local/ollama harness (e.g. qwen2.5-coder:3b)"); common(a); a.set_defaults(fn=cmd_add)
    l=sub.add_parser("list"); l.add_argument("--status"); l.add_argument("--project"); l.add_argument("--repo"); l.add_argument("-q"); l.add_argument("--parent", help="only direct children of this ticket"); l.add_argument("--format", choices=["json","text"], default="text"); l.set_defaults(fn=cmd_list)
    n=sub.add_parser("next"); n.add_argument("--project"); n.add_argument("--repo"); n.add_argument("--epic", help="only tickets under this epic"); n.add_argument("--format", choices=["json","text"], default="text"); n.set_defaults(fn=cmd_next)
    mv=sub.add_parser("move", help="set or clear a ticket's parent epic"); mv.add_argument("id"); mv.add_argument("--parent", required=True, help="parent ticket ID, or 'none' to clear"); mv.add_argument("--direct-db", action="store_true"); common(mv); mv.set_defaults(fn=cmd_move)
    tre=sub.add_parser("tree", help="a ticket and its children with progress"); tre.add_argument("id"); tre.add_argument("--format", choices=["json","text"], default="text"); tre.set_defaults(fn=cmd_tree)
    s=sub.add_parser("show"); s.add_argument("id"); s.set_defaults(fn=cmd_show)
    no=sub.add_parser("note"); no.add_argument("id"); no.add_argument("--note", required=True); no.add_argument("--append", action="store_true"); common(no); no.set_defaults(fn=cmd_note)
    pl=sub.add_parser("plan", help="show or replace a ticket's Markdown plan (Plan tab)"); pl.add_argument("id")
    plg=pl.add_mutually_exclusive_group(); plg.add_argument("--file", help="Markdown file to store as the plan ('-' reads stdin)"); plg.add_argument("--set", help="plan text to store"); plg.add_argument("--clear", action="store_true", help="empty the plan")
    pl.add_argument("--raw", action="store_true", help="when reading, print only the Markdown")
    pl.add_argument("--reason", help="why the plan changed (shown with the version in the Plan tab)")
    plm=pl.add_mutually_exclusive_group()
    plm.add_argument("--amend", dest="mode", action="store_const", const="amend", help="file the change as a correction of the current plan (Amend N.k)")
    plm.add_argument("--new-version", dest="mode", action="store_const", const="new", help="file the change as a new plan (Plan N+1)")
    pl.add_argument("--versions", action="store_true", help="list the plan's versions and amendments")
    pl.add_argument("--format", choices=["text","json"], default="text", help="with --versions")
    common(pl); pl.set_defaults(fn=cmd_plan, mode=None)
    plc=sub.add_parser("plan-comments", help="list, add, or resolve inline review comments on a ticket's plan")
    plc.add_argument("id", help="ticket id")
    plc.add_argument("--all", action="store_true", help="include resolved comments when listing")
    plc.add_argument("--format", choices=["text","json"], default="text")
    plc.add_argument("--add", action="store_true", help="add a comment (requires --quote and --body)")
    plc.add_argument("--quote", help="highlighted passage from the plan")
    plc.add_argument("--body", help="review comment text")
    plc.add_argument("--section", help="optional heading/section label")
    plc.add_argument("--resolve", help="mark comment ID resolved")
    plc.add_argument("--reopen", help="mark comment ID open again")
    plc.add_argument("--resolve-all", action="store_true", help="mark all open comments on this ticket resolved")
    plc.add_argument("--delete", help="delete comment ID")
    common(plc); plc.set_defaults(fn=cmd_plan_comments)
    stp=sub.add_parser("step", help="steps (nodes) on a ticket: list ID, add ID TITLE, start|done|skip|reopen STEP_ID, rm STEP_ID")
    stp.add_argument("action", choices=["list","add","start","done","skip","reopen","rm"]); stp.add_argument("id", help="ticket id (list, add) or step id (ST-...)"); stp.add_argument("title", nargs="?", help="step title for add")
    stp.add_argument("--agent", help="agent meant to run this step (add)"); stp.add_argument("--note", help="note to save with start/done/skip/reopen"); stp.add_argument("--format", choices=["text","json"], default="text"); common(stp); stp.set_defaults(fn=cmd_step)
    sh=sub.add_parser("shot", help="screenshots on a ticket (Screens tab): add ID FILE, list ID, rm SCREEN_ID")
    sh.add_argument("action", choices=["add","list","rm"]); sh.add_argument("id", help="ticket id (screen id for rm)"); sh.add_argument("file", nargs="?", help="image file for add (PNG, JPEG, GIF, WebP)")
    shk=sh.add_mutually_exclusive_group(); shk.add_argument("--before", action="store_true", help="shot of the UI before the change"); shk.add_argument("--after", action="store_true", help="shot after the change (default)"); shk.add_argument("--other", action="store_true")
    sh.add_argument("--caption"); common(sh); sh.set_defaults(fn=cmd_shot)
    c=sub.add_parser("claim"); c.add_argument("id"); c.add_argument("--lease", type=int, default=60); common(c); c.set_defaults(fn=cmd_claim)
    for name,status in [("start","in_progress"),("block","blocked"),("review","review"),("done","done"),("cancel","cancelled"),("ready","ready")]:
        sp=sub.add_parser(name); sp.add_argument("id"); sp.add_argument("--note"); sp.add_argument("--direct-db", action="store_true")
        if name == "done": sp.add_argument("--force", action="store_true", help="allow marking done even when project has intermediate review stages")
        common(sp); sp.set_defaults(fn=lambda a,st=status: cmd_set_status(a,st))
    sts=sub.add_parser("status", help="move a ticket to any column defined by its project"); sts.add_argument("id"); sts.add_argument("status", help="target column key or label (run `jefecito statuses` to list)"); sts.add_argument("--note"); sts.add_argument("--force", action="store_true"); sts.add_argument("--direct-db", action="store_true"); common(sts); sts.set_defaults(fn=lambda a: cmd_set_status(a, a.status, strict=True))
    stlist=sub.add_parser("statuses", help="list board columns for a project in order"); stlist.add_argument("--project"); stlist.add_argument("--format", choices=["text","json"], default="text"); stlist.set_defaults(fn=cmd_statuses)
    st=sub.add_parser("stats"); st.add_argument("--project"); st.set_defaults(fn=cmd_stats)
    pr=sub.add_parser("project"); prsub=pr.add_subparsers(dest="project_cmd", required=True)
    prl=prsub.add_parser("list"); prl.set_defaults(fn=cmd_project)
    pra=prsub.add_parser("add"); pra.add_argument("name"); pra.add_argument("--description"); pra.add_argument("--prefix"); pra.add_argument("--path", action="append"); pra.set_defaults(fn=cmd_project)
    prx=prsub.add_parser("prefix"); prx.add_argument("id"); prx.add_argument("prefix"); prx.set_defaults(fn=cmd_project)
    pro=prsub.add_parser("open"); pro.add_argument("id"); pro.set_defaults(fn=cmd_project)
    prc=prsub.add_parser("current"); prc.set_defaults(fn=cmd_project)
    prh=prsub.add_parser("hide", help="move a board to the Underground (hidden from tabs, switcher and HQ tower)"); prh.add_argument("id"); prh.set_defaults(fn=cmd_project)
    pru=prsub.add_parser("unhide", help="bring a board back up from the Underground"); pru.add_argument("id"); pru.set_defaults(fn=cmd_project)
    prp=prsub.add_parser("path-add"); prp.add_argument("id"); prp.add_argument("path"); prp.set_defaults(fn=cmd_project)
    prr=prsub.add_parser("repos", help="repos in the project (needs the app running)"); prr.add_argument("id"); prr.add_argument("--format", choices=["json","text"], default="text"); prr.set_defaults(fn=cmd_project_repos)
    prg=prsub.add_parser("graph", help="one repo's commit history with ticket IDs (needs the app running)"); prg.add_argument("id"); prg.add_argument("--repo"); prg.add_argument("--limit", type=int, default=100); prg.add_argument("--all", action="store_true", help="every branch, not only stage and ticket branches"); prg.add_argument("--format", choices=["json","text"], default="text"); prg.set_defaults(fn=cmd_project_graph)
    prm=prsub.add_parser("matrix", help="ticket x stage across repos (needs the app running)"); prm.add_argument("id"); prm.add_argument("--limit", type=int, default=50); prm.add_argument("--format", choices=["json","text"], default="text"); prm.set_defaults(fn=cmd_project_matrix)
    tsh=sub.add_parser("trash", help="deleted tickets: list [--project P], restore ID (emptying the Trash is only in the app)")
    tsh.add_argument("action", choices=["list","restore"]); tsh.add_argument("id", nargs="?"); tsh.add_argument("--project"); tsh.add_argument("--format", choices=["json","text"], default="text"); common(tsh); tsh.set_defaults(fn=cmd_trash)
    per=sub.add_parser("period", help="program calendar: list periods, or the current ones with their tickets")
    per.add_argument("period_cmd", choices=["list","current"]); per.add_argument("--format", choices=["json","text"], default="text"); per.set_defaults(fn=cmd_period)
    prp=sub.add_parser("propose", help="Research room: file a proposal when the board's curiosity switch is on (no title: show the switch and today's budget)")
    prp.add_argument("title", nargs="?"); prp.add_argument("--description", "-d"); prp.add_argument("--project"); common(prp); prp.set_defaults(fn=cmd_propose)
    tr=sub.add_parser("trace", help="where a ticket's work is across repos and stages (needs the app running)"); tr.add_argument("id"); tr.add_argument("--format", choices=["json","text"], default="text"); tr.set_defaults(fn=cmd_trace)
    dp=sub.add_parser("deploy", help="deployments: what is live per repo and environment"); dpsub=dp.add_subparsers(dest="deploy_cmd", required=True)
    dpm=dpsub.add_parser("mark", help="record a deployment (manual or from a deploy script)"); dpm.add_argument("project"); dpm.add_argument("--repo", required=True); dpm.add_argument("--env", default="prod"); dpm.add_argument("--rev", default="HEAD", help="ref or SHA that was deployed"); dpm.add_argument("--note"); dpm.add_argument("--source", default="manual", choices=["manual","api"]); common(dpm); dpm.set_defaults(fn=cmd_deploy)
    dpl=dpsub.add_parser("list"); dpl.add_argument("project"); dpl.add_argument("--repo"); dpl.add_argument("--env"); dpl.add_argument("--limit", type=int, default=20); dpl.add_argument("--format", choices=["json","text"], default="text"); dpl.set_defaults(fn=cmd_deploy)
    dps=dpsub.add_parser("sync", help="import GitHub Deployments (Vercel, Render...) via gh (needs the app running)"); dps.add_argument("project"); dps.set_defaults(fn=cmd_deploy)
    gt=sub.add_parser("gate"); gtsub=gt.add_subparsers(dest="gate_cmd", required=True)
    gtr=gtsub.add_parser("request"); gtr.add_argument("id"); gtr.add_argument("--gate", default="merge_prod"); gtr.add_argument("--branch", default="master"); gtr.add_argument("--summary", default=""); common(gtr); gtr.set_defaults(fn=cmd_gate)
    gtc=gtsub.add_parser("check"); gtc.add_argument("id"); gtc.add_argument("--branch", required=True); gtc.set_defaults(fn=cmd_gate)
    gtl=gtsub.add_parser("list"); gtl.add_argument("id", nargs="?"); gtl.set_defaults(fn=cmd_gate)
    gta=gtsub.add_parser("approve", help="not available: gates are approved in the app"); gta.add_argument("approval_id"); gta.add_argument("--note", default=""); common(gta); gta.set_defaults(fn=cmd_gate)
    gtj=gtsub.add_parser("reject", help="not available: gates are rejected in the app"); gtj.add_argument("approval_id"); gtj.add_argument("--note", default=""); common(gtj); gtj.set_defaults(fn=cmd_gate)
    pb=sub.add_parser("priority", help="global cross-board Priority Board (life goals, forced ranking, pinned tickets)"); pbsub=pb.add_subparsers(dest="priority_cmd", required=True)
    pbl=pbsub.add_parser("list", help="list North Star goals and ranked priorities"); pbl.add_argument("--format", choices=["text","json"], default="text"); pbl.set_defaults(fn=cmd_priority)
    pba=pbsub.add_parser("add", help="add a freeform life/personal priority"); pba.add_argument("title"); pba.add_argument("--note"); pba.add_argument("--goal", help="optional North Star goal ID"); pba.add_argument("--top", action="store_true", help="insert at #1"); pba.set_defaults(fn=cmd_priority)
    pbp=pbsub.add_parser("pin", help="pin/import an existing ticket onto the Priority Board"); pbp.add_argument("task_id"); pbp.add_argument("--goal", help="optional North Star goal ID"); pbp.add_argument("--top", action="store_true", help="pin at #1"); pbp.set_defaults(fn=cmd_priority)
    pbd=pbsub.add_parser("done", help="mark a priority item done (or --undo)"); pbd.add_argument("id"); pbd.add_argument("--undo", action="store_true"); pbd.set_defaults(fn=cmd_priority)
    pbr=pbsub.add_parser("rm", help="remove a priority item"); pbr.add_argument("id"); pbr.set_defaults(fn=cmd_priority)
    pbga=pbsub.add_parser("goal-add", help="add a North Star goal"); pbga.add_argument("title"); pbga.add_argument("--color", default="#EA6A35"); pbga.set_defaults(fn=cmd_priority)
    pbgr=pbsub.add_parser("goal-rm", help="remove a North Star goal"); pbgr.add_argument("id"); pbgr.set_defaults(fn=cmd_priority)
    args=p.parse_args(); args.fn(args)

if __name__ == "__main__": main()

