use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::thread;
use tiny_http::{Header, Method, Response, Server, StatusCode};

use crate::db;

#[derive(Serialize, Deserialize)]
struct ApiInfo { port: u16, token: String, base_url: String }

fn api_info_path() -> PathBuf {
    if let Ok(p) = std::env::var("JEFECITO_DB") {
        let pb = PathBuf::from(p);
        return pb.parent().unwrap_or(&pb).join("api.json");
    }
    dirs::home_dir().unwrap_or_else(|| PathBuf::from(".")).join(".jefecito").join("api.json")
}

fn write_api_info(port: u16, token: &str) {
    let path = api_info_path();
    if let Some(parent) = path.parent() { let _ = fs::create_dir_all(parent); }
    let info = ApiInfo { port, token: token.to_string(), base_url: format!("http://127.0.0.1:{port}") };
    let _ = fs::write(path, serde_json::to_vec_pretty(&info).unwrap_or_default());
}

fn json_resp(status: u16, body: Value) -> Response<std::io::Cursor<Vec<u8>>> {
    let data = serde_json::to_vec(&body).unwrap_or_else(|_| b"{}".to_vec());
    let mut r = Response::from_data(data).with_status_code(StatusCode(status));
    if let Ok(h) = Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]) { r = r.with_header(h); }
    if let Ok(h) = Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]) { r = r.with_header(h); }
    r
}

fn unauthorized() -> Response<std::io::Cursor<Vec<u8>>> { json_resp(401, json!({"error":"unauthorized"})) }
fn not_found() -> Response<std::io::Cursor<Vec<u8>>> { json_resp(404, json!({"error":"not_found"})) }
fn bad(msg: &str) -> Response<std::io::Cursor<Vec<u8>>> { json_resp(400, json!({"error":msg})) }

fn parse_query(url: &str) -> std::collections::HashMap<String,String> {
    let mut m = std::collections::HashMap::new();
    if let Some((_, q)) = url.split_once('?') {
        for pair in q.split('&') {
            if pair.is_empty() { continue; }
            let (k,v) = pair.split_once('=').unwrap_or((pair,""));
            let dec = |s:&str| urlencoding_decode(s);
            m.insert(dec(k), dec(v));
        }
    }
    m
}

fn urlencoding_decode(s:&str) -> String {
    let bytes = s.as_bytes(); let mut out=Vec::with_capacity(bytes.len()); let mut i=0;
    while i<bytes.len() {
        match bytes[i] {
            b'%' if i+2 < bytes.len() => {
                if let (Some(a),Some(b))=(from_hex(bytes[i+1]),from_hex(bytes[i+2])) { out.push((a<<4)|b); i+=3; continue; }
                out.push(bytes[i]); i+=1;
            }
            b'+' => { out.push(b' '); i+=1; }
            _ => { out.push(bytes[i]); i+=1; }
        }
    }
    String::from_utf8_lossy(&out).to_string()
}
fn from_hex(b:u8)->Option<u8>{match b{b'0'..=b'9'=>Some(b-b'0'),b'a'..=b'f'=>Some(b-b'a'+10),b'A'..=b'F'=>Some(b-b'A'+10),_=>None}}

fn path_segments(url:&str)->Vec<String> {
    let path = url.split('?').next().unwrap_or(url);
    path.trim_matches('/').split('/').filter(|s|!s.is_empty()).map(|s|urlencoding_decode(s)).collect()
}

fn check_auth(req: &tiny_http::Request, token: &str) -> bool {
    for h in req.headers() {
        let name = h.field.as_str().as_str().to_ascii_lowercase();
        let val = h.value.as_str();
        if name == "authorization" && val == format!("Bearer {token}") { return true; }
        if name == "x-jefecito-token" && val == token { return true; }
    }
    false
}

fn read_body(req: &mut tiny_http::Request) -> Value {
    let mut buf = String::new();
    let _ = req.as_reader().read_to_string(&mut buf);
    serde_json::from_str(&buf).unwrap_or(Value::Null)
}

fn handle(mut req: tiny_http::Request, token: &str) {
    let method = req.method().clone();
    let url = req.url().to_string();
    let segments = path_segments(&url);
    let query = parse_query(&url);

    if method == Method::Options {
        let mut r = Response::from_data(Vec::new()).with_status_code(StatusCode(204));
        let _ = r.add_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
        let _ = r.add_header(Header::from_bytes(&b"Access-Control-Allow-Headers"[..], &b"Content-Type, Authorization, X-Jefecito-Token"[..]).unwrap());
        let _ = r.add_header(Header::from_bytes(&b"Access-Control-Allow-Methods"[..], &b"GET,POST,PATCH,DELETE,OPTIONS"[..]).unwrap());
        let _ = req.respond(r); return;
    }

    if segments.first().map(|s|s.as_str()) != Some("api") { let _ = req.respond(not_found()); return; }
    if !check_auth(&req, token) { let _ = req.respond(unauthorized()); return; }

    let seg: Vec<&str> = segments.iter().map(|s|s.as_str()).collect();
    let res = match (method.clone(), seg.as_slice()) {
        (Method::Get, ["api","health"]) => json_resp(200, json!({"ok":true,"service":"jefecito"})),
        (Method::Get, ["api","db"]) => json_resp(200, json!({"path": db::db_path().to_string_lossy()})),
        (Method::Get, ["api","projects"]) => match db::list_projects() { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) },
        (Method::Post, ["api","projects"]) => {
            let body = read_body(&mut req);
            let input = db::ProjectInput {
                name: body.get("name").and_then(|v|v.as_str()).unwrap_or("").to_string(),
                description: body.get("description").and_then(|v|v.as_str()).map(|s|s.to_string()),
                paths: body.get("paths").and_then(|v|v.as_array()).map(|a|a.iter().filter_map(|x|x.as_str().map(|s|s.to_string())).collect()),
                ticket_prefix: body.get("ticketPrefix").or(body.get("ticket_prefix")).and_then(|v|v.as_str()).map(|s|s.to_string()),
            };
            match db::create_project(input) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
        }
        (Method::Get, ["api","projects", id, "repos"]) => match crate::workspace::project_repos(id) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e})) },
        (Method::Get, ["api","projects", id, "graph"]) => {
            let repo = query.get("repo").cloned();
            let limit = query.get("limit").and_then(|v| v.parse::<usize>().ok());
            let all = query.get("all").map(|v| v == "1" || v == "true").unwrap_or(false);
            match crate::workspace::project_graph(id, repo, limit, all) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e})) }
        }
        (Method::Get, ["api","projects", id, "deployments"]) => {
            let repo = query.get("repo").cloned();
            let env = query.get("env").or(query.get("environment")).cloned();
            let limit = query.get("limit").and_then(|v| v.parse::<usize>().ok()).unwrap_or(100);
            match db::list_deployments(id, repo, env, limit) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
        }
        (Method::Post, ["api","projects", id, "deployments"]) => {
            // For deploy/build scripts: {repo, environment?, rev? (ref or SHA, default HEAD), note?, actor?, source?}
            let body = read_body(&mut req);
            let s = |k: &str| body.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
            let rev = Some(s("rev")).filter(|r| !r.is_empty()).unwrap_or_else(|| s("commitSha"));
            let source = Some(s("source")).filter(|r| !r.is_empty()).unwrap_or_else(|| "api".into());
            let actor = Some(s("actor")).filter(|r| !r.is_empty()).unwrap_or_else(|| "script".into());
            match crate::deploy::mark_deployed(id, &s("repo"), &s("environment"), &rev, &source, &actor, &s("note")) {
                Ok(v)=>json_resp(200,json!(v)),
                Err(e)=>json_resp(400,json!({"error":e})),
            }
        }
        (Method::Post, ["api","projects", id, "deployments", "sync"]) => match crate::deploy::sync_github(id) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e})) },
        (Method::Get, ["api","projects", id, "matrix"]) => match crate::workspace::project_matrix(id) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e})) },
        (Method::Get, ["api","tasks", id, "trace"]) => match crate::workspace::ticket_trace(id) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e})) },
        // Curiosity: agents may read the switch and file proposals within the daily budget. Turning
        // the switch on and accepting proposals are left to a person in the app (no HTTP route).
        (Method::Get, ["api","projects", id, "curiosity"]) => match db::curiosity_today(id) { Ok(Some(v))=>json_resp(200,json!(v)), Ok(None)=>not_found(), Err(e)=>json_resp(500,json!({"error":e.to_string()})) },
        (Method::Post, ["api","projects", id, "proposals"]) => {
            let body = read_body(&mut req);
            let s = |k: &str| body.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
            let actor = Some(s("actor")).filter(|r| !r.is_empty()).unwrap_or_else(|| "agent".into());
            let harness = Some(s("harness")).filter(|r| !r.is_empty()).unwrap_or_else(|| "api".into());
            match db::create_proposal(id, &s("title"), &s("description"), &actor, &harness) { Ok(v)=>json_resp(201,json!(v)), Err(e)=>json_resp(403,json!({"error":e})) }
        }
        (Method::Post, ["api","projects", id, "hidden"]) => {
            let body = read_body(&mut req);
            let hidden = body.get("hidden").and_then(|v|v.as_bool()).unwrap_or(true);
            match db::set_project_hidden(id, hidden) { Ok(Some(v))=>json_resp(200,json!(v)), Ok(None)=>not_found(), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
        }
        (Method::Post, ["api","projects", id, "rename"]) => {
            let body = read_body(&mut req);
            let name = body.get("name").and_then(|v|v.as_str()).unwrap_or("");
            match db::rename_project(id, name) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
        }
        (Method::Post, ["api","projects", id, "prefix"]) => {
            let body = read_body(&mut req);
            let prefix = body.get("prefix").or(body.get("ticketPrefix")).or(body.get("ticket_prefix")).and_then(|v|v.as_str()).unwrap_or("");
            match db::set_project_prefix(id, prefix) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
        }
        (Method::Post, ["api","projects", id, "workflow-policy"]) => {
            let body = read_body(&mut req);
            let policy = body.get("workflowPolicy").or(body.get("workflow_policy")).and_then(|v|v.as_str()).unwrap_or("");
            let mode = body.get("workflowMode").or(body.get("workflow_mode")).and_then(|v|v.as_str()).unwrap_or("custom");
            let dev_b = body.get("devBranch").or(body.get("dev_branch")).and_then(|v|v.as_str()).unwrap_or("dev");
            let prot_b = body.get("protectedBranches").or(body.get("protected_branches")).and_then(|v|v.as_str()).unwrap_or("main,master,prod");
            match db::set_project_workflow_policy(id, policy, mode, dev_b, prot_b) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
        }
        (Method::Get, ["api","gates"]) => {
            let task_id = query.get("task_id").or(query.get("taskId")).cloned();
            let project_id = query.get("project_id").or(query.get("projectId")).cloned();
            let status = query.get("status").cloned();
            match db::list_task_approvals(task_id, project_id, status) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
        }
        (Method::Get, ["api","gates","check"]) => {
            let task_id = query.get("task_id").or(query.get("taskId")).cloned();
            let project_id = query.get("project_id").or(query.get("projectId")).cloned();
            let branch = query.get("branch").cloned().unwrap_or_default();
            match db::check_gate(project_id, task_id, &branch) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
        }
        (Method::Post, ["api","tasks", id, "gates", "request"]) => {
            let body = read_body(&mut req);
            let gate = body.get("gateKey").or(body.get("gate_key")).or(body.get("gate")).and_then(|v|v.as_str()).unwrap_or("merge_prod");
            let branch = body.get("targetBranch").or(body.get("target_branch")).or(body.get("branch")).and_then(|v|v.as_str()).unwrap_or("master");
            let summary = body.get("summary").or(body.get("note")).and_then(|v|v.as_str()).unwrap_or("");
            let actor = body.get("actor").and_then(|v|v.as_str()).unwrap_or("agent");
            let harness = body.get("harness").and_then(|v|v.as_str()).unwrap_or("api");
            match db::request_task_approval(id, gate, branch, summary, actor, harness) {
                Ok(Some(v)) => json_resp(200, json!(v)),
                Ok(None) => not_found(),
                Err(e) => json_resp(500, json!({"error": e.to_string()})),
            }
        }
        // Gate decisions are a person's: they are made in the app (Tauri command), never over HTTP,
        // so an agent holding the API token cannot approve its own merge.
        // Program calendar (read-only over HTTP: periods are planned in the app). ?on=YYYY-MM-DD keeps the periods on that day.
        (Method::Get, ["api","periods"]) => {
            let res = match query.get("on").filter(|d| !d.is_empty()) {
                Some(day) => db::periods_on(day),
                None => db::list_periods(),
            };
            match res { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
        }
        (Method::Post, ["api","gates", _id, "decide"]) => json_resp(403, json!({
            "error": "gate_decisions_in_app",
            "hint": "approve or reject gates in the Jefecito app (ticket Updates, Inbox or the column panel)",
        })),
        (Method::Post, ["api","projects", id, "statuses"]) => {
            let body = read_body(&mut req);
            let statuses: Vec<db::ProjectStatus> = match serde_json::from_value(body.get("statuses").cloned().unwrap_or(Value::Null)) { Ok(v)=>v, Err(e)=>{ let _=req.respond(bad(&e.to_string())); return; } };
            match db::set_project_statuses(id, statuses) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
        }
        (Method::Get, ["api","tasks"]) => {
            let status = query.get("status").cloned();
            let repo = query.get("repo").cloned();
            let q = query.get("q").cloned();
            let project_id = query.get("project_id").or(query.get("projectId")).cloned();
            match db::list_tasks(status, repo, q, project_id) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
        }
        (Method::Get, ["api","tasks","next"]) => {
            let repo = query.get("repo").cloned();
            let project_id = query.get("project_id").or(query.get("projectId")).cloned();
            let epic = query.get("epic").cloned();
            match db::next_task(repo, project_id, epic) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
        }
        (Method::Get, ["api","tasks", id]) => match db::get_task(id) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) },
        (Method::Post, ["api","tasks"]) => {
            let body = read_body(&mut req);
            let input: db::TaskInput = match serde_json::from_value(body) { Ok(v)=>v, Err(e)=>{ let _=req.respond(bad(&e.to_string())); return; } };
            match db::create_task(input, "api", "api") { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
        }
        (Method::Post, ["api","tasks","bulk"]) => {
            let body = read_body(&mut req);
            let list_val = if body.is_array() {
                body
            } else if let Some(arr) = body.get("tasks").or(body.get("tickets")) {
                arr.clone()
            } else {
                Value::Null
            };
            let inputs: Vec<db::TaskInput> = match serde_json::from_value(list_val) { Ok(v)=>v, Err(e)=>{ let _=req.respond(bad(&e.to_string())); return; } };
            match db::create_tasks_bulk(inputs, "api", "api") { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
        }
        (Method::Patch, ["api","tasks", id]) => {
            let body = read_body(&mut req);
            let patch: db::TaskPatch = match serde_json::from_value(body) { Ok(v)=>v, Err(e)=>{ let _=req.respond(bad(&e.to_string())); return; } };
            match db::update_task(id, patch, "api", "api") { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
        }
        (Method::Post, ["api","tasks", id, "claim"]) => {
            let body = read_body(&mut req);
            let actor = body.get("actor").and_then(|v|v.as_str()).unwrap_or("agent");
            let harness = body.get("harness").and_then(|v|v.as_str()).unwrap_or("api");
            let session = body.get("session_id").or(body.get("sessionId")).and_then(|v|v.as_str()).unwrap_or("");
            let lease = body.get("lease_minutes").or(body.get("leaseMinutes")).and_then(|v|v.as_i64()).unwrap_or(60);
            match db::claim_task(id, actor, harness, session, lease) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
        }
        (Method::Get, ["api","trash"]) => match db::list_trash(query.get("projectId").cloned()) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) },
        (Method::Post, ["api","trash", id, "restore"]) => {
            let body = read_body(&mut req);
            let actor = body.get("actor").and_then(|v|v.as_str()).unwrap_or("agent").to_string();
            let harness = body.get("harness").and_then(|v|v.as_str()).unwrap_or("cli").to_string();
            match db::restore_from_trash(id, &actor, &harness) {
                Ok(Some(v)) => json_resp(200, json!(v)),
                Ok(None) => not_found(),
                Err(e) => json_resp(409, json!({"error": e.to_string()})),
            }
        }
        (Method::Get, ["api","tasks", id, "children"]) => match db::list_children(id) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) },
        (Method::Post, ["api","tasks", id, "parent"]) => {
            let body = read_body(&mut req);
            let parent = body.get("parentId").or(body.get("parent_id")).and_then(|v| v.as_str()).map(str::to_string);
            let actor = body.get("actor").and_then(|v|v.as_str()).unwrap_or("agent");
            let harness = body.get("harness").and_then(|v|v.as_str()).unwrap_or("api");
            match db::set_task_parent(id, parent, actor, harness) {
                Ok(Some(v))=>json_resp(200,json!(v)),
                Ok(None)=>json_resp(404,json!({"error":"task not found"})),
                Err(e)=>json_resp(400,json!({"error":e.to_string()})),
            }
        }
        (Method::Post, ["api","tasks", id, "note"]) => {
            let body = read_body(&mut req);
            let note = body.get("note").and_then(|v|v.as_str()).unwrap_or("");
            let append = body.get("append").and_then(|v|v.as_bool()).unwrap_or(true);
            let actor = body.get("actor").and_then(|v|v.as_str()).unwrap_or("agent");
            let harness = body.get("harness").and_then(|v|v.as_str()).unwrap_or("api");
            match db::add_task_note(id, note, append, actor, harness) {
                Ok(Some(v)) => json_resp(200, json!(v)),
                Ok(None) => not_found(),
                Err(e) => json_resp(500, json!({"error":e.to_string()})),
            }
        }
        (Method::Get, ["api","tasks", id, "plan", "versions"]) => match db::list_plan_versions(id) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) },
        (Method::Get, ["api","plan-versions", vid]) => match vid.parse::<i64>() {
            Ok(n) => match db::get_plan_version(n) { Ok(Some(v))=>json_resp(200,json!(v)), Ok(None)=>not_found(), Err(e)=>json_resp(500,json!({"error":e.to_string()})) },
            Err(_) => { let _=req.respond(bad("version id must be a number")); return; }
        },
        (Method::Get, ["api","tasks", id, "plan"]) => match db::get_task_plan(id) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) },
        (Method::Post, ["api","tasks", id, "plan"]) => {
            let body = read_body(&mut req);
            let Some(content) = body.get("content").and_then(|v|v.as_str()) else { let _=req.respond(bad("content (string) is required")); return; };
            let actor = body.get("actor").and_then(|v|v.as_str()).unwrap_or("agent");
            let harness = body.get("harness").and_then(|v|v.as_str()).unwrap_or("api");
            let reason = body.get("reason").and_then(|v|v.as_str()).unwrap_or("");
            let mode = match db::PlanSaveMode::parse(body.get("mode").and_then(|v|v.as_str()).unwrap_or("")) { Ok(m) => m, Err(e) => { let _=req.respond(bad(&e)); return; } };
            match db::set_task_plan_with(id, content, actor, harness, reason, mode) {
                Ok(Some(v)) => json_resp(200, json!(v)),
                Ok(None) => not_found(),
                Err(e) => json_resp(500, json!({"error":e.to_string()})),
            }
        }
        (Method::Get, ["api","local-models"]) => json_resp(200, json!(crate::terminal::list_emiliano_models())),
        (Method::Post, ["api","explain"]) => {
            let body = read_body(&mut req);
            let sel = body.get("selection").and_then(|v| v.as_str()).unwrap_or("");
            let ctx = body.get("context").and_then(|v| v.as_str()).unwrap_or("");
            let title = body.get("taskTitle").and_then(|v| v.as_str()).unwrap_or("");
            let model = body.get("model").and_then(|v| v.as_str());
            match crate::terminal::explain_selection(sel, ctx, title, model) {
                Ok(r) => json_resp(200, json!(r)),
                Err(e) => json_resp(400, json!({"error": e})),
            }
        }
        (Method::Get, ["api","tasks", id, "steps"]) => match db::list_task_steps(id) {
            Ok(v) => json_resp(200, json!(v)),
            Err(e) => json_resp(500, json!({"error":e.to_string()})),
        },
        (Method::Post, ["api","tasks", id, "steps"]) => {
            // Body: {"title": "...", "stepHarness"?: "claude", "actor"?, "harness"?}
            let body = read_body(&mut req);
            let Some(title) = body.get("title").and_then(|v|v.as_str()) else { let _=req.respond(bad("title is required")); return; };
            let step_harness = body.get("stepHarness").and_then(|v|v.as_str()).unwrap_or("");
            let actor = body.get("actor").and_then(|v|v.as_str()).unwrap_or("agent");
            let harness = body.get("harness").and_then(|v|v.as_str()).unwrap_or("api");
            match db::add_task_step(id, title, step_harness, actor, harness) {
                Ok(Some(v)) => json_resp(201, json!(v)),
                Ok(None) => not_found(),
                Err(e) => json_resp(500, json!({"error":e.to_string()})),
            }
        }
        (Method::Post, ["api","tasks", id, "steps", "reorder"]) => {
            let body = read_body(&mut req);
            let ids: Vec<String> = body.get("orderedIds").and_then(|v|v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default();
            match db::reorder_task_steps(id, &ids) {
                Ok(v) => json_resp(200, json!(v)),
                Err(e) => json_resp(500, json!({"error":e.to_string()})),
            }
        }
        (Method::Patch, ["api","steps", sid]) => {
            // Body: any of {"title","status","stepHarness","note"} plus actor/harness.
            let body = read_body(&mut req);
            let s = |k: &str| body.get(k).and_then(|v|v.as_str()).map(str::to_string);
            let patch = db::StepPatch { title: s("title"), status: s("status"), harness: s("stepHarness"), note: s("note") };
            let actor = body.get("actor").and_then(|v|v.as_str()).unwrap_or("agent");
            let harness = body.get("harness").and_then(|v|v.as_str()).unwrap_or("api");
            match db::update_task_step(sid, patch, actor, harness) {
                Ok(Some(v)) => json_resp(200, json!(v)),
                Ok(None) => not_found(),
                Err(e) => json_resp(400, json!({"error":e.to_string()})),
            }
        }
        (Method::Delete, ["api","steps", sid]) => match db::delete_task_step(sid) {
            Ok(true) => json_resp(200, json!({"deleted": true})),
            Ok(false) => not_found(),
            Err(e) => json_resp(500, json!({"error":e.to_string()})),
        },
        (Method::Get, ["api","tasks", id, "plan-comments"]) => match db::list_plan_comments(id) {
            Ok(v) => json_resp(200, json!(v)),
            Err(e) => json_resp(500, json!({"error":e.to_string()})),
        },
        (Method::Post, ["api","tasks", id, "plan-comments"]) => {
            let body = read_body(&mut req);
            let Some(quote) = body.get("quote").and_then(|v|v.as_str()) else { let _=req.respond(bad("quote is required")); return; };
            let Some(text) = body.get("body").and_then(|v|v.as_str()) else { let _=req.respond(bad("body is required")); return; };
            let prefix = body.get("prefix").and_then(|v|v.as_str()).unwrap_or("");
            let suffix = body.get("suffix").and_then(|v|v.as_str()).unwrap_or("");
            let section = body.get("section").and_then(|v|v.as_str()).unwrap_or("");
            let actor = body.get("actor").and_then(|v|v.as_str()).unwrap_or("user");
            let harness = body.get("harness").and_then(|v|v.as_str()).unwrap_or("api");
            match db::add_plan_comment(id, quote, prefix, suffix, section, text, actor, harness) {
                Ok(Some(v)) => json_resp(201, json!(v)),
                Ok(None) => not_found(),
                Err(e) => json_resp(500, json!({"error":e.to_string()})),
            }
        }
        (Method::Post, ["api","tasks", id, "plan-comments", "resolve-all"]) => {
            let body = read_body(&mut req);
            let actor = body.get("actor").and_then(|v|v.as_str()).unwrap_or("agent");
            let harness = body.get("harness").and_then(|v|v.as_str()).unwrap_or("api");
            match db::resolve_all_plan_comments(id, actor, harness) {
                Ok(resolved) => json_resp(200, json!({"resolved": resolved})),
                Err(e) => json_resp(500, json!({"error":e.to_string()})),
            }
        }
        (Method::Patch, ["api","plan-comments", cid]) => {
            let body = read_body(&mut req);
            let status = body.get("status").and_then(|v|v.as_str()).unwrap_or("resolved");
            let actor = body.get("actor").and_then(|v|v.as_str()).unwrap_or("agent");
            let harness = body.get("harness").and_then(|v|v.as_str()).unwrap_or("api");
            match db::set_plan_comment_status(cid, status, actor, harness) {
                Ok(Some(v)) => json_resp(200, json!(v)),
                Ok(None) => not_found(),
                Err(e) => json_resp(500, json!({"error":e.to_string()})),
            }
        }
        (Method::Delete, ["api","plan-comments", cid]) => {
            match db::delete_plan_comment(cid) {
                Ok(true) => json_resp(200, json!({"deleted": true})),
                Ok(false) => not_found(),
                Err(e) => json_resp(500, json!({"error":e.to_string()})),
            }
        }
        (Method::Get, ["api","tasks", id, "screens"]) => match crate::screens::list_screens(id) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) },
        (Method::Post, ["api","tasks", id, "screens"]) => {
            // Body: {"path": "<local image file>"} or {"data": "<base64 or data URL>"}, plus kind/caption/actor/harness.
            let body = read_body(&mut req);
            let kind = body.get("kind").and_then(|v|v.as_str()).unwrap_or("after");
            let caption = body.get("caption").and_then(|v|v.as_str()).unwrap_or("");
            let actor = body.get("actor").and_then(|v|v.as_str()).unwrap_or("agent");
            let harness = body.get("harness").and_then(|v|v.as_str()).unwrap_or("api");
            let res = if let Some(path) = body.get("path").and_then(|v|v.as_str()) {
                crate::screens::add_screen_file(id, path, kind, caption, actor, harness)
            } else if let Some(data) = body.get("data").and_then(|v|v.as_str()) {
                crate::screens::add_screen_base64(id, data, kind, caption, actor, harness)
            } else { let _=req.respond(bad("path (local image file) or data (base64) is required")); return; };
            match res {
                Ok(Some(v)) => json_resp(200, json!(v)),
                Ok(None) => not_found(),
                Err(e) => json_resp(400, json!({"error":e.to_string()})),
            }
        }
        (Method::Delete, ["api","screens", sid]) => {
            match crate::screens::delete_screen(sid, "agent", "api") {
                Ok(true) => json_resp(200, json!({"deleted": true})),
                Ok(false) => not_found(),
                Err(e) => json_resp(500, json!({"error":e.to_string()})),
            }
        }
        (Method::Get, ["api","stats"]) => {
            let project_id = query.get("project_id").or(query.get("projectId")).cloned();
            match db::stats(project_id) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
        }
        (Method::Get, ["api","events", id]) => match db::list_events(id) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) },
        (Method::Get, ["api","tasks", id, "git-history"]) => match db::git_history(id) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) },
        _ => not_found(),
    };
    let _ = req.respond(res);
}

pub fn start_server() {
    let port: u16 = std::env::var("JEFECITO_API_PORT").ok().and_then(|v|v.parse().ok()).unwrap_or(47621);
    let token = std::env::var("JEFECITO_API_TOKEN").unwrap_or_else(|_| format!("jef_{}", &uuid::Uuid::new_v4().simple().to_string()[..24]));
    let server = match Server::http(format!("127.0.0.1:{port}")) {
        Ok(s)=>s,
        Err(e)=>{
            crate::logger::error("api", &format!("Jefecito API server failed to bind to 127.0.0.1:{port}: {e}"));
            eprintln!("Jefecito API server failed to bind: {e}");
            return;
        }
    };
    write_api_info(port, &token);
    crate::logger::info("api", &format!("Jefecito API server running on http://127.0.0.1:{port}"));
    println!("Jefecito API listening on http://127.0.0.1:{port}");
    thread::spawn(move || {
        for req in server.incoming_requests() {
            handle(req, &token);
        }
    });
}
