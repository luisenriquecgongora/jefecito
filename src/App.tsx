import { useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api } from "./api";
import { BoardStats, PRIORITIES, Project, ProjectStatus, Task, TaskEvent } from "./types";

const emptyStats: BoardStats = { total:0, byStatus:{} };
const DEFAULT_STATUSES: ProjectStatus[] = [
  {key:"backlog",label:"Backlog",color:"#9AA3AD",position:0,isDone:false,isCancelled:false},
  {key:"ready",label:"Ready",color:"#2F5DA9",position:1,isDone:false,isCancelled:false},
  {key:"in_progress",label:"In Progress",color:"#C2410C",position:2,isDone:false,isCancelled:false},
  {key:"blocked",label:"Blocked",color:"#B42318",position:3,isDone:false,isCancelled:false},
  {key:"review",label:"Review",color:"#805AD5",position:4,isDone:false,isCancelled:false},
  {key:"done",label:"Done",color:"#2F7A4F",position:5,isDone:true,isCancelled:false},
  {key:"cancelled",label:"Cancelled",color:"#8B949E",position:6,isDone:false,isCancelled:true},
];

function fmtDate(iso?: string | null) {
  if (!iso) return "-";
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], { month:"short", day:"2-digit", hour:"2-digit", minute:"2-digit" });
}
function relRepo(p: string) { if (!p) return "no-repo"; const parts = p.replace(/\\/g,"/").split("/").filter(Boolean); return parts.slice(-2).join("/") || p; }
function statusMap(statuses: ProjectStatus[]) { const m: Record<string, ProjectStatus> = {}; for (const st of statuses) m[st.key]=st; return m; }

export default function App() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [stats, setStats] = useState<BoardStats>(emptyStats);
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [events, setEvents] = useState<TaskEvent[]>([]);
  const [view, setView] = useState<"board"|"list"|"now"|"inbox"|"archive">("board");
  const [q, setQ] = useState("");
  const [repoFilter, setRepoFilter] = useState("all");
  const [dbPath, setDbPath] = useState("");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQ, setPaletteQ] = useState("");
  const [err, setErr] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [newPriority, setNewPriority] = useState("P2");
  const [newStatus, setNewStatus] = useState<string>("ready");
  const [newRepo, setNewRepo] = useState("");
  const [showWorkflow, setShowWorkflow] = useState(false);
  const [workflowDraft, setWorkflowDraft] = useState<ProjectStatus[]>(DEFAULT_STATUSES);
  const [gitHistory, setGitHistory] = useState<any[]>([]);
  const [showHistoryDetail, setShowHistoryDetail] = useState(false);
  const [showProjectForm, setShowProjectForm] = useState(false);
  const [showProjectPaths, setShowProjectPaths] = useState(false);
  const [showRenameProject, setShowRenameProject] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [showNewTask, setShowNewTask] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [projectPaths, setProjectPaths] = useState("");
  const [newPathInput, setNewPathInput] = useState("");
  const [copiedId, setCopiedId] = useState("");
  const [copyMode, setCopyMode] = useState<"ref"|"prompt"|"handoff"|"coordinator">("prompt");
  const [noteDraft, setNoteDraft] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);

  const selected = useMemo(() => tasks.find(t => t.id === selectedId) || null, [tasks, selectedId]);
  const activeProject = useMemo(() => projects.find(p => p.id === activeProjectId) || projects[0] || null, [projects, activeProjectId]);
  const statuses = useMemo(() => (activeProject?.statuses?.length ? [...activeProject.statuses].sort((a,b)=>a.position-b.position) : DEFAULT_STATUSES), [activeProject]);
  const smap = useMemo(() => statusMap(statuses), [statuses]);
  const boardStatuses = useMemo(() => statuses.filter(s => !s.isDone && !s.isCancelled).map(s=>s.key), [statuses]);
  const doneKeys = useMemo(() => statuses.filter(s => s.isDone || s.isCancelled).map(s=>s.key), [statuses]);
  const menuRef = useRef<{refresh:()=>void;claimNext:()=>void;setView:(v:any)=>void;setShowProjectForm:(v:any)=>void;focusNew:()=>void;openProject:()=>void}>({refresh:()=>{},claimNext:()=>{},setView:()=>{},setShowProjectForm:()=>{},focusNew:()=>{},openProject:()=>{}});
  menuRef.current = {
    refresh: () => refresh(),
    claimNext: () => claimNext(),
    setView: (v:any) => setView(v),
    setShowProjectForm: (v:any) => setShowProjectForm(v),
    focusNew: () => setShowNewTask(true),
    openProject: () => { setPaletteOpen(true); setPaletteQ("Switch project:"); },
    openPaths: () => setShowProjectPaths(true),
    openWorkflow: () => { setWorkflowDraft(statuses); setShowWorkflow(true); },
    renameProject: () => { const p = projects.find(x=>x.id===activeProjectId); setRenameValue(p?.name || ""); setShowRenameProject(true); },
  } as any;
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    listen<string>("menu-action", (e) => {
      const a = e.payload;
      if (a === "new_project") menuRef.current.setShowProjectForm(true);
      else if (a === "open_project_dialog") menuRef.current.openProject();
      else if (a === "rename_project") (menuRef.current as any).renameProject();
      else if (a === "project_paths") (menuRef.current as any).openPaths();
      else if (a === "project_workflow") (menuRef.current as any).openWorkflow();
      else if (a === "reload") menuRef.current.refresh();
      else if (a === "view_board") menuRef.current.setView("board");
      else if (a === "view_list") menuRef.current.setView("list");
      else if (a === "view_now") menuRef.current.setView("now");
      else if (a === "view_inbox") menuRef.current.setView("inbox");
      else if (a === "view_archive") menuRef.current.setView("archive");
      else if (a === "new_task") menuRef.current.focusNew();
      else if (a === "claim_next") menuRef.current.claimNext();
    }).then(u => { unlisten = u; });
    return () => { unlisten?.(); };
  }, []);

  async function refresh(selectId?: string | null, pidOverride?: string) {
    try {
      setErr("");
      const pid = pidOverride ?? activeProjectId;
      const scope = pid === "all" ? undefined : pid;
      const [ts, st, info, ps, active] = await Promise.all([
        api.listTasks(undefined, repoFilter === "all" ? undefined : repoFilter, q || undefined, scope),
        api.stats(scope),
        api.dbInfo(),
        api.listProjects(),
        api.getActiveProject(),
      ]);
      setTasks(ts); setStats(st); setDbPath(info); setProjects(ps);
      if (pidOverride !== undefined && active) setActiveProjectId(active);
      const sid = selectId !== undefined ? selectId : selectedId;
      if (sid && ts.some(t => t.id === sid)) { setSelectedId(sid); const ev=await api.events(sid); setEvents(ev); try{ setGitHistory(await (api as any).gitHistory(sid)); }catch{ setGitHistory([]); } }
      else if (sid && !ts.some(t => t.id === sid)) { setSelectedId(null); setEvents([]); setGitHistory([]); }
    } catch (e: any) { setErr(String(e?.message || e)); }
  }

  useEffect(() => { refresh(); }, []); // eslint-disable-line
  useEffect(() => { const t = setTimeout(() => refresh(), 150); return () => clearTimeout(t); }, [q, repoFilter, activeProjectId]); // eslint-disable-line

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPaletteOpen(v => !v); setPaletteQ(""); }
      if (e.key === "Escape") setPaletteOpen(false);
    }
    window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function selectTask(id: string) {
    setSelectedId(id);
    try { setEvents(await api.events(id)); } catch { setEvents([]); }
    try { setGitHistory(await (api as any).gitHistory(id)); } catch { setGitHistory([]); }
  }

  function taskRef(t: Task, mode: "ref"|"prompt"|"handoff"|"coordinator" = "prompt") {
    const p = projects.find(x => x.id === t.projectId);
    const folder = t.repoPath || p?.primaryPath || "";
    const lines: string[] = [
      `Jefecito task: ${t.id}`,
      `Title: ${t.title}`,
      `Status: ${smap[t.status]?.label || t.status}`,
      `Priority: ${t.priority}`,
      `Project: ${p?.name || t.projectId}`,
      `Project folder: ${p?.primaryPath || "(none)"}`,
      `Repo/folder: ${folder || "(none - confirm correct project folder in current workspace)"}`,
      `Branch: ${t.branch || "(none)"}`,
    ];
    if (t.acceptance) lines.push(`Acceptance: ${t.acceptance}`);
    if (t.notes) lines.push(`Notes: ${t.notes}`);
    if (mode === "ref") return lines.join("\n");

    lines.push("", "Prompt for coding agent:", `Work on Jefecito task ${t.id}: ${t.title}.`, `Use folder/cwd: ${folder || "[confirm correct folder]"}. If inside current workspace, use it as project location.`, "Read task details, implement/fix, run relevant verification, and report what changed.");

    if (mode === "handoff" || mode === "coordinator") {
      lines.push("", "Reference/context:", `- Task ID: ${t.id}`, `- Project: ${p?.name || t.projectId}`, `- Folder: ${folder || "(confirm)"}`, `- Status/Priority: ${t.status} / ${t.priority}`, `- Latest details: jefecito show ${t.id}`);
    }
    if (mode === "coordinator") {
      const recent = events.slice(0,8).map(ev => `- ${ev.createdAt} ${ev.eventType} ${ev.actor}/${ev.harness}${ev.note ? ": " + ev.note : ""}`);
      lines.push("", "Coordinator procedure (update Jefecito, not just terminal):",
        `- Claim/start: jefecito claim ${t.id} --harness <agent> --actor <agent> && jefecito start ${t.id} --harness <agent> --actor <agent>`,
        `- Progress note: jefecito note ${t.id} --append --harness <agent> --actor <agent> --note "analysis/progress..."`,
        `- Blocked: jefecito block ${t.id} --harness <agent> --actor <agent> --note "reason"`,
        `- Done: jefecito done ${t.id} --harness <agent> --actor <agent> --note "summary + verification"`,
        "- Record in task notes: theme/scope, analysis/findings, files changed, commands/tests run, screenshots/artifacts paths, open risks, next step.",
        "- If task stops/resumes: add a note with current state and resume point before ending session.");
      if (recent.length) { lines.push("", "Recent events:", ...recent); }
    }
    return lines.join("\n");
  }

  async function copyTaskRef(t: Task, mode: "ref"|"prompt"|"handoff"|"coordinator" = "prompt") {
    const text = taskRef(t, mode);
    try { await navigator.clipboard.writeText(text); }
    catch {
      const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
    }
    const key = t.id + ":" + mode;
    setCopiedId(key); setTimeout(() => setCopiedId(c => c === key ? "" : c), 1500);
  }

  async function createTask() {
    const title = newTitle.trim(); if (!title) return;
    try {
      const projectId = activeProjectId === "all" ? (projects[0]?.id || "") : activeProjectId;
      const proj = projects.find(p=>p.id===projectId);
      const repoPath = newRepo || (repoFilter !== "all" ? repoFilter : "") || proj?.primaryPath || "";
      const t = await api.createTask({ title, priority: newPriority as any, status: newStatus, repoPath, projectId });
      setNewTitle(""); setShowNewTask(false);
      await refresh(t.id);
    } catch (e: any) { setErr(String(e?.message || e)); }
  }

  async function createProject() {
    const name = projectName.trim(); if (!name) return;
    try {
      const paths = projectPaths.split(/[\n,]/).map(s=>s.trim()).filter(Boolean);
      const p = await api.createProject({ name, paths });
      setProjectName(""); setProjectPaths(""); setShowProjectForm(false);
      await api.setActiveProject(p.id);
      await refresh(null, p.id);
    } catch (e: any) { setErr(String(e?.message || e)); }
  }
  async function switchProject(id: string) {
    await api.setActiveProject(id);
    setActiveProjectId(id);
    await refresh(null, id);
  }

  async function patch(id: string, patch: Partial<Task>) {
    try { await api.updateTask(id, patch); await refresh(id); } catch (e: any) { setErr(String(e?.message || e)); }
  }
  async function del(id: string) {
    if (!confirm(`Delete ${id}?`)) return;
    try { await api.deleteTask(id); setSelectedId(null); setEvents([]); await refresh(null); } catch (e: any) { setErr(String(e?.message || e)); }
  }
  async function claimNext() {
    try {
      const repo = repoFilter !== "all" ? repoFilter : undefined;
      const scope = activeProjectId === "all" ? undefined : activeProjectId;
      const t = await api.nextTask(repo, scope);
      if (!t) { setErr("No ready/backlog task found."); return; }
      await api.claimTask(t.id, "user", "ui", "", 60);
      await patch(t.id, { status: "in_progress" });
      await refresh(t.id);
    } catch (e: any) { setErr(String(e?.message || e)); }
  }

  const repos = useMemo(() => Array.from(new Set(tasks.map(t => t.repoPath).filter(Boolean))).sort(), [tasks]);
  const visible = useMemo(() => {
    let ts = tasks;
    if (view === "now") ts = ts.filter(t => ["in_progress","blocked","review","ready"].includes(t.status));
    if (view === "inbox") ts = ts.filter(t => ["backlog","ready"].includes(t.status));
    if (view === "archive") ts = ts.filter(t => ["done","cancelled"].includes(t.status));
    if (view === "board") ts = ts.filter(t => boardStatuses.includes(t.status));
    return ts;
  }, [tasks, view]);

  const grouped = useMemo(() => {
    const m: Record<string, Task[]> = {};
    for (const s of statuses) m[s.key] = [];
    for (const t of visible) (m[t.status] ||= []).push(t);
    return m;
  }, [visible]);

  const commands = [
    { name: "New task", hint: "modal", run: () => setShowNewTask(true) },
    { name: "Claim next task", hint: "next/claim/start", run: claimNext },
    { name: "New project", hint: "workspace", run: () => setShowProjectForm(true) },
    { name: "Rename project", hint: "workspace", run: () => { const p=projects.find(x=>x.id===activeProjectId); setRenameValue(p?.name||""); setShowRenameProject(true); } },
    { name: "Project paths / location", hint: "folder ref", run: () => setShowProjectPaths(true) },
    { name: "View: Board", hint: "kanban", run: () => setView("board") },
    { name: "View: List", hint: "table", run: () => setView("list") },
    { name: "View: Now", hint: "active", run: () => setView("now") },
    { name: "View: Inbox", hint: "backlog+ready", run: () => setView("inbox") },
    { name: "View: Archive", hint: "done/cancelled", run: () => setView("archive") },
    ...projects.map(pj => ({ name: `Switch project: ${pj.name}`, hint: "project", run: () => switchProject(pj.id) })),
    { name: "Switch project: All Projects", hint: "project", run: () => switchProject("all") },
    ...repos.slice(0,8).map(r => ({ name: `Filter repo: ${relRepo(r)}`, hint: "repo", run: () => setRepoFilter(r) })),
    { name: "Clear repo filter", hint: "all", run: () => setRepoFilter("all") },
  ].filter(c => c.name.toLowerCase().includes(paletteQ.toLowerCase()));

  return (
    <div className="app" onClick={() => paletteOpen && setPaletteOpen(false)}>
      <div className="topbar" onClick={e => e.stopPropagation()}>
        <div className="brand"><span className="brand-mark" /> Jefecito <small>command board</small></div>
        <div className="search"><input placeholder="Search tasks, id, repo...  (Ctrl+K)" value={q} onChange={e => setQ(e.target.value)} /></div>
        <div className="pill" title={projects.find(p=>p.id===activeProjectId)?.primaryPath || ""} style={{justifySelf:"start", maxWidth:240, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap"}}>
          {activeProjectId==="all" ? "All Projects" : (projects.find(p=>p.id===activeProjectId)?.name || "Project")}
        </div>
        <select value={repoFilter} onChange={e => setRepoFilter(e.target.value)}>
          <option value="all">All repos</option>
          {repos.map(r => <option key={r} value={r}>{relRepo(r)}</option>)}
        </select>
        <button className="ghost" onClick={() => setShowProjectPaths(true)}>Paths</button>
        <button className="primary" onClick={() => setShowNewTask(true)}>+ Task</button>
      </div>

      <div className={`layout ${selected ? "" : "no-detail"}`}>
        <aside className="rail">
          {[
            ["now","Now", (stats.byStatus.in_progress||0)+(stats.byStatus.blocked||0)+(stats.byStatus.review||0)+(stats.byStatus.ready||0)],
            ["inbox","Inbox", (stats.byStatus.backlog||0)+(stats.byStatus.ready||0)],
            ["board","Board", statuses.filter(s=>!s.isDone&&!s.isCancelled).reduce((a,s)=>a+(stats.byStatus[s.key]||0),0)],
            ["list","List", stats.total],
            ["archive","Archive", statuses.filter(s=>s.isDone||s.isCancelled).reduce((a,s)=>a+(stats.byStatus[s.key]||0),0)],
          ].map(([k,label,count]) => (
            <button key={k as string} className={`nav-item ${view===k?"active":""}`} onClick={() => setView(k as any)}>
              <span>{label}</span><span className="nav-count">{count as number}</span>
            </button>
          ))}
          <div style={{marginTop:12, padding:"8px 8px 0", fontSize:11}} className="muted">Projects</div>
          <button className={`nav-item ${activeProjectId==="all"?"active":""}`} onClick={()=>switchProject("all")}><span>All Projects</span><span className="nav-count">{projects.length}</span></button>
          {projects.slice(0,8).map(pj => (
            <button key={pj.id} className={`nav-item ${activeProjectId===pj.id?"active":""}`} onClick={()=>switchProject(pj.id)} title={pj.paths.join(", ")}>
              <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{pj.name}</span>
              <span className="nav-count">{pj.paths.length}</span>
            </button>
          ))}
          <div style={{marginTop:8, padding:"8px 8px 0", fontSize:11}} className="muted">Projects are mental scopes; repos/folders may overlap.</div>
          {err && <div style={{marginTop:8, padding:8, border:"1px solid #E8B4AE", background:"#FDF1EF", color:"#8A1C13", borderRadius:4, fontSize:11}}>{err}</div>}
        </aside>

        <main className="main">
          <div className="main-head">
            <div className="main-head-left">
              <strong style={{fontSize:14}}>{({now:"Now",inbox:"Inbox",board:"Board",list:"List",archive:"Archive"} as any)[view]}</strong>
              <span className="pill">{visible.length} tasks</span>
              <span className="pill">{activeProjectId==="all" ? "All Projects" : (projects.find(p=>p.id===activeProjectId)?.name || "Project")}</span>
              {repoFilter !== "all" && <span className="pill">{relRepo(repoFilter)}</span>}
            </div>
            <div className="kbar">
              <button className="ghost" onClick={() => setView("board")}>Board</button>
              <button className="ghost" onClick={() => setView("list")}>List</button>
              <button className="ghost" onClick={() => { setPaletteOpen(true); setPaletteQ(""); }}>Ctrl+K</button>
            </div>
          </div>
          <div className="content">
            {visible.length === 0 ? <div className="empty">No tasks in this view. Add one above or clear filters.</div> :
             !["list","archive"].includes(view as string) ? (
              <div className="kanban">
                {((view === "board" ? boardStatuses : view === "now" ? ["in_progress","blocked","review","ready"].filter(k=>smap[k]) : view === "archive" ? doneKeys : ["backlog","ready"].filter(k=>smap[k])) as string[]).map(status => (
                  <div className="col" key={status} onDragOver={e=>e.preventDefault()} onDrop={async e=>{ e.preventDefault(); const id=dragId || e.dataTransfer.getData("text/plain"); setDragId(null); if(id) await patch(id,{status}); }}>
                    <div className="col-head"><span><span className="status-dot" style={{background:smap[status]?.color||"#999"}} />{smap[status]?.label||status}</span><span className="count">{grouped[status]?.length||0}</span></div>
                    <div className="col-body">
                      {(grouped[status]||[]).map(t => (
                        <div key={t.id} className={`card ${selectedId===t.id?"selected":""}`} draggable onDragStart={e=>{ setDragId(t.id); e.dataTransfer.setData("text/plain", t.id); }} onDragEnd={()=>setDragId(null)} onClick={() => selectTask(t.id)}>
                          <div className="card-title">{t.title}</div>
                          <div className="card-meta">
                            <span className={`badge ${t.priority.toLowerCase()}`}>{t.priority}</span>
                            <span className="mono">{t.id}</span>
                            {t.repoPath && <span title={t.repoPath}>{relRepo(t.repoPath)}</span>}
                            {t.branch && <span className="mono" title={t.branch}>⎇ {t.branch}</span>}
                          </div>
                          {t.claimedBy && <div className="card-meta"><span className="badge" style={{borderColor:"#F0C9B5",background:"#FFF4ED",color:"#9A3412"}}>claimed: {t.claimedBy}</span></div>}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
             ) : (
              <table className="table">
                <thead><tr><th>ID</th><th>Title</th><th>Status</th><th>P</th><th>Repo</th><th>Harness</th><th>Updated</th></tr></thead>
                <tbody>
                  {visible.map(t => (
                    <tr key={t.id} className={selectedId===t.id?"selected":""} onClick={() => selectTask(t.id)}>
                      <td className="mono">{t.id}</td>
                      <td>{t.title}{t.claimedBy && <span className="badge" style={{marginLeft:6}}>claimed</span>}</td>
                      <td><span className="status-dot" style={{background:smap[t.status]?.color||"#999"}} />{smap[t.status]?.label||t.status}</td>
                      <td><span className={`badge ${t.priority.toLowerCase()}`}>{t.priority}</span></td>
                      <td className="mono" title={t.repoPath}>{relRepo(t.repoPath)}</td>
                      <td className="mono">{t.sourceHarness || "-"}</td>
                      <td className="mono muted">{fmtDate(t.updatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
             )}
          </div>
        </main>

        {selected && (
          <aside className="detail">
            <div className="detail-head" style={{alignItems:"flex-start"}}>
              <div style={{minWidth:0, flex:1}}>
                <div className="mono muted" style={{fontSize:11, marginBottom:4}}>{selected.id}</div>
                <h2 style={{margin:0, fontSize:16, lineHeight:1.3, wordBreak:"break-word"}}>{selected.title}</h2>
              </div>
              <button className="ghost" title="Close" onClick={() => { setSelectedId(null); setEvents([]); }} style={{padding:"2px 8px", fontSize:18, lineHeight:1}}>×</button>
            </div>
            <div style={{display:"flex", gap:8, alignItems:"center", marginBottom:8}}>
              <select value={copyMode} onChange={e=>setCopyMode(e.target.value as any)} style={{flex:1}}>
                <option value="ref">Copy: ref only</option>
                <option value="prompt">Copy: prompt</option>
                <option value="handoff">Copy: prompt + reference</option>
                <option value="coordinator">Copy: coordinator full</option>
              </select>
              <button className="ghost" onClick={() => copyTaskRef(selected, copyMode)}>{copiedId===selected.id+":"+copyMode?"Copied":"Copy"}</button>
            </div>
            <div className="grid2">
              <div className="field"><label>Status</label>
                <select value={selected.status} onChange={e => patch(selected.id, { status: e.target.value as any })}>
                  {statuses.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
              </div>
              <div className="field"><label>Priority</label>
                <select value={selected.priority} onChange={e => patch(selected.id, { priority: e.target.value as any })}>
                  {PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
            </div>
            <div className="field"><label>Project</label>
              <select value={selected.projectId} onChange={e => patch(selected.id, { projectId: e.target.value } as any)}>
                {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <div className="field"><label>Title</label><input value={selected.title} onChange={e => setTasks(ts => ts.map(t => t.id===selected.id?{...t,title:e.target.value}:t))} onBlur={e => patch(selected.id,{title:e.target.value})} /></div>
            <div className="field"><label>Description</label><textarea rows={3} value={selected.description} onChange={e => setTasks(ts => ts.map(t => t.id===selected.id?{...t,description:e.target.value}:t))} onBlur={e => patch(selected.id,{description:e.target.value})} /></div>
            <div className="grid2">
              <div className="field"><label>Repo path</label><input className="mono" value={selected.repoPath} onChange={e => setTasks(ts => ts.map(t => t.id===selected.id?{...t,repoPath:e.target.value}:t))} onBlur={e => patch(selected.id,{repoPath:e.target.value})} /></div>
              <div className="field"><label>Branch</label><input className="mono" value={selected.branch} onChange={e => setTasks(ts => ts.map(t => t.id===selected.id?{...t,branch:e.target.value}:t))} onBlur={e => patch(selected.id,{branch:e.target.value})} /></div>
            </div>
            <div className="grid2">
              <div className="field"><label>Harness</label><input className="mono" value={selected.sourceHarness} onChange={e => setTasks(ts => ts.map(t => t.id===selected.id?{...t,sourceHarness:e.target.value}:t))} onBlur={e => patch(selected.id,{sourceHarness:e.target.value})} /></div>
              <div className="field"><label>Owner / Claimed by</label><input className="mono" value={selected.claimedBy} onChange={e => setTasks(ts => ts.map(t => t.id===selected.id?{...t,claimedBy:e.target.value}:t))} onBlur={e => patch(selected.id,{claimedBy:e.target.value})} /></div>
            </div>
            <div className="field"><label>Acceptance</label><textarea rows={2} value={selected.acceptance} onChange={e => setTasks(ts => ts.map(t => t.id===selected.id?{...t,acceptance:e.target.value}:t))} onBlur={e => patch(selected.id,{acceptance:e.target.value})} /></div>
            <div className="field"><label>Notes / log (analysis, files, commands, screenshots paths, resume point)</label><textarea rows={6} value={selected.notes} onChange={e => setTasks(ts => ts.map(t => t.id===selected.id?{...t,notes:e.target.value}:t))} onBlur={e => patch(selected.id,{notes:e.target.value})} /></div>
            <div className="field"><label>Quick note append</label>
              <div style={{display:"flex", gap:8}}>
                <input value={noteDraft} onChange={e=>setNoteDraft(e.target.value)} placeholder="Progress note, screenshot path, blocker, resume point..." />
                <button onClick={async ()=>{ if(!noteDraft.trim()) return; const ts=new Date().toISOString(); const next=(selected.notes?selected.notes+"\n":"")+`[${ts}] ${noteDraft.trim()}`; await patch(selected.id,{notes:next}); setNoteDraft(""); }}>Append</button>
              </div>
            </div>
            <div style={{display:"flex", gap:8, flexWrap:"wrap"}}>
              <button onClick={() => patch(selected.id,{status: statuses.find(x=>x.key==="in_progress")?.key || statuses[0]?.key || "in_progress"})}>Start</button>
              <button onClick={() => patch(selected.id,{status: statuses.find(x=>x.key==="blocked")?.key || selected.status})}>Block</button>
              <button onClick={() => patch(selected.id,{status: statuses.find(x=>x.key==="review")?.key || selected.status})}>Review</button>
              <button className="primary" onClick={() => patch(selected.id,{status: statuses.find(x=>x.isDone)?.key || "done"})}>Done</button>
              <button className="ghost" style={{color:"var(--red)"}} onClick={() => del(selected.id)}>Delete</button>
            </div>
            <div>
              <div className="section-title" style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                <span>Branch & commit history</span>
                <button className="ghost" style={{padding:"2px 6px",fontSize:11}} onClick={()=>setShowHistoryDetail(v=>!v)}>{showHistoryDetail?"Compact":"Full detail"}</button>
              </div>
              <div className="muted" style={{fontSize:11, marginBottom:6}}>Task branch: <span className="mono">{selected.branch || "(none)"}</span> · Repo: <span className="mono">{selected.repoPath || "(no repo path)"}</span></div>
              {gitHistory.length === 0 ? <div className="muted" style={{fontSize:11, marginBottom:8}}>No git history found. Set a valid repo path and branch; Jefecito reads local git log.</div> : (
                <div style={{display:"grid", gap:6, marginBottom:8}}>
                  <div style={{display:"flex", gap:6, flexWrap:"wrap"}}>{Array.from(new Set(gitHistory.map((c:any)=>c.branch))).map((b:any)=><span key={b} className="pill mono">{b}</span>)}</div>
                  <div style={{display:"grid", gap:4, maxHeight: showHistoryDetail ? 420 : 180, overflow:"auto", paddingRight:2}}>
                    {(showHistoryDetail ? gitHistory : gitHistory.slice(0,12)).map((c:any) => (
                      <div key={c.hash+c.branch} style={{display:"grid", gridTemplateColumns:"auto 1fr", gap:8, alignItems:"start", padding:"6px 0", borderBottom:"1px solid var(--border)"}}>
                        <div style={{display:"flex", flexDirection:"column", alignItems:"center", gap:2, minWidth:54}}>
                          <span className="mono" style={{fontSize:10, color:"var(--accent)"}}>{c.shortHash || c.short_hash}</span>
                          <span style={{width:1, flex:1, background:"var(--border)", minHeight:10}} />
                        </div>
                        <div style={{minWidth:0}}>
                          <div style={{fontSize:12, fontWeight:500, lineHeight:1.3}}>{c.subject}</div>
                          <div className="muted" style={{fontSize:10, marginTop:2}}><span className="mono">{c.branch}</span>{c.refs ? ` · ${c.refs}` : ""} · {c.author} · {fmtDate(c.date)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                  {!showHistoryDetail && gitHistory.length > 12 && <div className="muted" style={{fontSize:11}}>{gitHistory.length - 12} more commits - open Full detail.</div>}
                </div>
              )}
            </div>
            <div>
              <div className="section-title">Event log</div>
              <div className="events">
                {events.length === 0 ? <div className="muted" style={{fontSize:11}}>No events yet.</div> : events.map(ev => (
                  <div className="event" key={ev.id}>
                    <div><span className="mono">{ev.eventType}</span> {ev.fromStatus || ev.toStatus ? <span className="muted">({smap[ev.fromStatus||""]?.label || ev.fromStatus || "-"} → {smap[ev.toStatus||""]?.label || ev.toStatus || "-"})</span> : null}</div>
                    <div className="muted">{ev.actor}/{ev.harness} · {fmtDate(ev.createdAt)} {ev.note ? `· ${ev.note}` : ""}</div>
                  </div>
                ))}
              </div>
            </div>
          </aside>
        )}
      </div>

      {paletteOpen && (
        <div className="palette-overlay" onClick={() => setPaletteOpen(false)}>
          <div className="palette" onClick={e => e.stopPropagation()}>
            <input autoFocus placeholder="Type a command..." value={paletteQ} onChange={e => setPaletteQ(e.target.value)} onKeyDown={e => { if (e.key==="Enter" && commands[0]) { commands[0].run(); setPaletteOpen(false); } }} />
            <div className="palette-list">
              {commands.map((c,i) => (
                <button key={c.name} className={`palette-item ${i===0?"active":""}`} onClick={() => { c.run(); setPaletteOpen(false); }}>
                  <span>{c.name}</span><span className="hint">{c.hint}</span>
                </button>
              ))}
              {commands.length===0 && <div className="muted" style={{padding:10}}>No commands</div>}
            </div>
          </div>
        </div>
      )}

      {showNewTask && (
        <div className="palette-overlay" onClick={() => setShowNewTask(false)}>
          <div className="palette" style={{width:"min(760px,calc(100vw - 24px))"}} onClick={e=>e.stopPropagation()}>
            <div style={{padding:14, borderBottom:"1px solid var(--border)", fontWeight:600}}>New task</div>
            <div style={{padding:14, display:"grid", gap:10}}>
              <div className="field"><label>Title</label><input id="quick-title" autoFocus value={newTitle} onChange={e=>setNewTitle(e.target.value)} onKeyDown={e=>e.key==="Enter"&&createTask()} placeholder="Task title..." /></div>
              <div className="grid2">
                <div className="field"><label>Priority</label><select value={newPriority} onChange={e=>setNewPriority(e.target.value)}>{PRIORITIES.map(p=><option key={p}>{p}</option>)}</select></div>
                <div className="field"><label>Status</label><select value={newStatus} onChange={e=>setNewStatus(e.target.value)}>{statuses.map(s=><option key={s.key} value={s.key}>{s.label}</option>)}</select></div>
              </div>
              <div className="field"><label>Repo/folder (defaults to project primary)</label><input value={newRepo} onChange={e=>setNewRepo(e.target.value)} placeholder={projects.find(p=>p.id===activeProjectId)?.primaryPath || "Repo/folder path"} /></div>
              <div style={{display:"flex", gap:8, justifyContent:"flex-end"}}>
                <button className="ghost" onClick={()=>setShowNewTask(false)}>Cancel</button>
                <button className="primary" onClick={createTask}>Create task</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showProjectForm && (
        <div className="palette-overlay" onClick={() => setShowProjectForm(false)}>
          <div className="palette" style={{width:"min(760px,calc(100vw - 24px))"}} onClick={e=>e.stopPropagation()}>
            <div style={{padding:14, borderBottom:"1px solid var(--border)", fontWeight:600}}>New project</div>
            <div style={{padding:14, display:"grid", gap:10}}>
              <div className="field"><label>Name</label><input autoFocus value={projectName} onChange={e=>setProjectName(e.target.value)} placeholder="Project name..." /></div>
              <div className="field"><label>Folder paths (comma/newline, first becomes primary)</label><textarea rows={3} value={projectPaths} onChange={e=>setProjectPaths(e.target.value)} placeholder="C:\path\to\repo" /></div>
              <div style={{display:"flex", gap:8, justifyContent:"flex-end"}}>
                <button className="ghost" onClick={()=>setShowProjectForm(false)}>Cancel</button>
                <button className="primary" onClick={createProject}>Create project</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showRenameProject && (
        <div className="palette-overlay" onClick={() => setShowRenameProject(false)}>
          <div className="palette" style={{width:"min(560px,calc(100vw - 24px))"}} onClick={e=>e.stopPropagation()}>
            <div style={{padding:14, borderBottom:"1px solid var(--border)", fontWeight:600}}>Rename project</div>
            <div style={{padding:14, display:"grid", gap:10}}>
              <div className="field"><label>Project name</label><input autoFocus value={renameValue} onChange={e=>setRenameValue(e.target.value)} onKeyDown={async e=>{ if(e.key==="Enter"){ const p=projects.find(x=>x.id===activeProjectId); if(p&&renameValue.trim()){ await api.renameProject(p.id, renameValue.trim()); setShowRenameProject(false); await refresh(); } } }} /></div>
              <div style={{display:"flex", gap:8, justifyContent:"flex-end"}}>
                <button className="ghost" onClick={()=>setShowRenameProject(false)}>Cancel</button>
                <button className="primary" onClick={async ()=>{ const p=projects.find(x=>x.id===activeProjectId); if(!p||!renameValue.trim()) return; await api.renameProject(p.id, renameValue.trim()); setShowRenameProject(false); await refresh(); }}>Rename</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showWorkflow && (
        <div className="palette-overlay" onClick={() => setShowWorkflow(false)}>
          <div className="palette" style={{width:"min(900px,calc(100vw - 24px))"}} onClick={e=>e.stopPropagation()}>
            <div style={{padding:14, borderBottom:"1px solid var(--border)", fontWeight:600}}>Project workflow / statuses</div>
            <div style={{padding:14, display:"grid", gap:10}}>
              <div className="muted" style={{fontSize:12}}>Configure columns/statuses for <strong>{activeProject?.name||"project"}</strong>. These control board columns, filters, and status transitions.</div>
              <div style={{display:"grid", gap:8, maxHeight:380, overflow:"auto"}}>
                {workflowDraft.map((st,i)=>(
                  <div key={i} style={{display:"grid", gridTemplateColumns:"120px 1fr 110px 90px 90px auto", gap:6, alignItems:"center"}}>
                    <input value={st.key} onChange={e=>{ const v=[...workflowDraft]; v[i]={...v[i], key:e.target.value.replace(/[^a-z0-9_]/g,"_").toLowerCase()}; setWorkflowDraft(v); }} placeholder="key" />
                    <input value={st.label} onChange={e=>{ const v=[...workflowDraft]; v[i]={...v[i], label:e.target.value}; setWorkflowDraft(v); }} placeholder="Label" />
                    <input value={st.color} onChange={e=>{ const v=[...workflowDraft]; v[i]={...v[i], color:e.target.value}; setWorkflowDraft(v); }} placeholder="#color" />
                    <label style={{fontSize:12}}><input type="checkbox" checked={st.isDone} onChange={e=>{ const v=[...workflowDraft]; v[i]={...v[i], isDone:e.target.checked, isCancelled:e.target.checked?false:v[i].isCancelled}; setWorkflowDraft(v); }} /> done</label>
                    <label style={{fontSize:12}}><input type="checkbox" checked={st.isCancelled} onChange={e=>{ const v=[...workflowDraft]; v[i]={...v[i], isCancelled:e.target.checked, isDone:e.target.checked?false:v[i].isDone}; setWorkflowDraft(v); }} /> cancelled</label>
                    <button className="ghost" style={{color:"var(--red)"}} onClick={()=>setWorkflowDraft(workflowDraft.filter((_,j)=>j!==i))}>Remove</button>
                  </div>
                ))}
              </div>
              <div style={{display:"flex", gap:8, justifyContent:"space-between"}}>
                <button className="ghost" onClick={()=>setWorkflowDraft([...workflowDraft,{key:`status_${workflowDraft.length+1}`,label:"New Status",color:"#7A7F87",position:workflowDraft.length,isDone:false,isCancelled:false}])}>+ Add status</button>
                <div style={{display:"flex", gap:8}}>
                  <button className="ghost" onClick={()=>setShowWorkflow(false)}>Cancel</button>
                  <button className="primary" onClick={async ()=>{ if(!activeProject) return; const cleaned=workflowDraft.filter(s=>s.key.trim()).map((s,i)=>({...s,position:i,key:s.key.trim(),label:s.label.trim()||s.key.trim(),color:s.color.trim()||"#7A7F87"})); await api.setProjectStatuses(activeProject.id, cleaned); setShowWorkflow(false); await refresh(); }}>Save workflow</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {showProjectPaths && (
        <div className="palette-overlay" onClick={() => setShowProjectPaths(false)}>
          <div className="palette" style={{width:"min(860px,calc(100vw - 24px))"}} onClick={e=>e.stopPropagation()}>
            <div style={{padding:14, borderBottom:"1px solid var(--border)", fontWeight:600}}>Project paths / location</div>
            <div style={{padding:14, display:"grid", gap:10}}>
              {(() => { const p = projects.find(x=>x.id===activeProjectId) || projects[0]; if (!p) return <div className="muted">No project.</div>; return (<>
                <div className="muted" style={{fontSize:12}}><strong>{p.name}</strong> — primary folder used by “Copy ref” when task repo is empty. Moving/changing here updates Jefecito reference only (does not move files on disk).</div>
                <div style={{display:"flex", gap:8}}>
                  <input value={newPathInput} onChange={e=>setNewPathInput(e.target.value)} placeholder="Add folder/repo path..." />
                  <button className="primary" onClick={async ()=>{ if(!newPathInput.trim()) return; await api.addProjectPath(p.id,newPathInput.trim()); setNewPathInput(""); await refresh(); }}>Add</button>
                </div>
                <div style={{display:"grid", gap:8, maxHeight:360, overflow:"auto"}}>
                  {p.paths.length===0 && <div className="muted">No paths. Add a folder reference so copied task refs tell coding agents where to work.</div>}
                  {p.paths.map(path => (
                    <div key={path} style={{display:"grid", gridTemplateColumns:"1fr auto auto auto auto", gap:6, alignItems:"center"}}>
                      <input defaultValue={path} onBlur={async e=>{ const v=e.target.value.trim(); if(v && v!==path){ await api.updateProjectPath(p.id,path,v); await refresh(); } }} />
                      <span className="pill">{p.primaryPath===path?"primary":"path"}</span>
                      <button className="ghost" onClick={async ()=>{ await api.setPrimaryProjectPath(p.id,path); await refresh(); }}>Set primary</button>
                      <button className="ghost" onClick={async ()=>{ await navigator.clipboard?.writeText(path); }}>Copy</button>
                      <button className="ghost" style={{color:"var(--red)"}} onClick={async ()=>{ await api.removeProjectPath(p.id,path); await refresh(); }}>Remove</button>
                    </div>
                  ))}
                </div>
              </>); })()}
              <div style={{display:"flex", justifyContent:"flex-end"}}><button className="ghost" onClick={()=>setShowProjectPaths(false)}>Close</button></div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
