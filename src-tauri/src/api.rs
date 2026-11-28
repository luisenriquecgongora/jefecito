use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::io::Read;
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
            let input = db::ProjectInput { name: body.get("name").and_then(|v|v.as_str()).unwrap_or("").to_string(), description: body.get("description").and_then(|v|v.as_str()).map(|s|s.to_string()), paths: body.get("paths").and_then(|v|v.as_array()).map(|a|a.iter().filter_map(|x|x.as_str().map(|s|s.to_string())).collect()) };
            match db::create_project(input) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
        }
        (Method::Post, ["api","projects", id, "rename"]) => {
            let body = read_body(&mut req);
            let name = body.get("name").and_then(|v|v.as_str()).unwrap_or("");
            match db::rename_project(id, name) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
        }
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
            match db::next_task(repo, project_id) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
        }
        (Method::Get, ["api","tasks", id]) => match db::get_task(id) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) },
        (Method::Post, ["api","tasks"]) => {
            let body = read_body(&mut req);
            let input: db::TaskInput = match serde_json::from_value(body) { Ok(v)=>v, Err(e)=>{ let _=req.respond(bad(&e.to_string())); return; } };
            match db::create_task(input, "api", "api") { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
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
        (Method::Post, ["api","tasks", id, "note"]) => {
            let body = read_body(&mut req);
            let note = body.get("note").and_then(|v|v.as_str()).unwrap_or("");
            let append = body.get("append").and_then(|v|v.as_bool()).unwrap_or(true);
            let actor = body.get("actor").and_then(|v|v.as_str()).unwrap_or("agent");
            let harness = body.get("harness").and_then(|v|v.as_str()).unwrap_or("api");
            match db::get_task(id) {
                Ok(Some(t)) => {
                    let existing = t.notes;
                    let new_notes = if append { if existing.is_empty() { note.to_string() } else { format!("{}\n{}", existing, note) } } else { note.to_string() };
                    let patch = db::TaskPatch { project_id:None,title:None,description:None,status:None,priority:None,kind:None,repo_path:None,branch:None,owner:None,source_harness:None,session_id:None,acceptance:None,notes:Some(new_notes),claimed_by:None,lease_expires_at:None };
                    match db::update_task(id, patch, actor, harness) { Ok(v)=>json_resp(200,json!(v)), Err(e)=>json_resp(500,json!({"error":e.to_string()})) }
                }
                Ok(None)=>not_found(),
                Err(e)=>json_resp(500,json!({"error":e.to_string()}))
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
        Err(e)=>{ eprintln!("Jefecito API server failed to bind: {e}"); return; }
    };
    write_api_info(port, &token);
    println!("Jefecito API listening on http://127.0.0.1:{port}");
    thread::spawn(move || {
        for req in server.incoming_requests() {
            handle(req, &token);
        }
    });
}
