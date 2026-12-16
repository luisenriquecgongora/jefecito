//! Workspace awareness: which git repos make up a project, and where a ticket's
//! work lives across them.
//!
//! Source of truth, in order:
//! 1. A vcstool-style `*.repos` manifest (JSON form) found in a project path or
//!    its parent folder, e.g. `product/product.repos`.
//! 2. Otherwise, the project paths that are git repos.
//!
//! Worktrees are grouped with their repo by `git rev-parse --git-common-dir`.
//! A ticket is traced by its ID in branch names and commit messages (subject
//! prefix or `Ref:` trailer), so one ticket can span several repos.

use crate::db::{self, GitCommit};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceRepo {
    pub name: String,
    pub path: String,
    pub url: String,
    pub role: String,
    /// Branch promotion order, e.g. ["dev", "master"].
    pub stages: Vec<String>,
    pub stale_branches: Vec<String>,
    /// "manifest" or "project-path".
    pub source: String,
    /// False when the manifest lists the repo but it is not cloned.
    pub present: bool,
    pub worktrees: Vec<String>,
}

#[derive(Debug, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRepos {
    pub project_id: String,
    pub manifest_path: Option<String>,
    pub repos: Vec<WorkspaceRepo>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StagePresence {
    pub stage: String,
    /// Ref that was read (`origin/<stage>` preferred, else local); None if the repo has no such branch.
    pub git_ref: Option<String>,
    pub present: bool,
    pub commit_count: usize,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TicketRepoTrace {
    pub repo: String,
    pub path: String,
    pub branches: Vec<String>,
    pub commits: Vec<GitCommit>,
    pub stages: Vec<StagePresence>,
}

#[derive(Debug, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct TicketTrace {
    pub task_id: String,
    pub manifest_path: Option<String>,
    pub scanned_repos: usize,
    pub repos: Vec<TicketRepoTrace>,
    pub warnings: Vec<String>,
}

const FIELD_SEP: char = '\u{1f}';

fn git_out(repo: &Path, args: &[&str]) -> Option<String> {
    let out = db::git_cmd(&repo.to_path_buf()).args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

fn is_git_repo(path: &Path) -> bool {
    path.join(".git").exists()
}

fn canonical(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

fn common_dir(repo: &Path) -> Option<PathBuf> {
    let out = git_out(repo, &["rev-parse", "--git-common-dir"])?;
    let p = PathBuf::from(out);
    Some(canonical(&if p.is_absolute() { p } else { repo.join(p) }))
}

fn worktrees(repo: &Path) -> Vec<String> {
    let Some(out) = git_out(repo, &["worktree", "list", "--porcelain"]) else { return vec![] };
    let main = canonical(repo);
    out.lines()
        .filter_map(|l| l.strip_prefix("worktree "))
        .map(PathBuf::from)
        .filter(|p| canonical(p) != main)
        .filter_map(|p| p.file_name().map(|n| n.to_string_lossy().to_string()))
        .collect()
}

fn stage_ref(repo: &Path, stage: &str) -> Option<String> {
    [format!("origin/{stage}"), stage.to_string()]
        .into_iter()
        .find(|r| git_out(repo, &["rev-parse", "-q", "--verify", &format!("{r}^{{commit}}")]).is_some())
}

fn dir_name(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| path.to_string_lossy().to_string())
}

fn str_list(v: Option<&Value>) -> Vec<String> {
    v.and_then(|x| x.as_array())
        .map(|a| a.iter().filter_map(|s| s.as_str().map(str::to_string)).collect())
        .unwrap_or_default()
}

/// First `*.repos` file in any project path or its parent folder.
pub fn find_manifest(paths: &[String]) -> Option<PathBuf> {
    let mut dirs: Vec<PathBuf> = vec![];
    for p in paths.iter().map(|p| PathBuf::from(p.trim())).filter(|p| !p.as_os_str().is_empty()) {
        if let Some(parent) = p.parent() {
            dirs.push(parent.to_path_buf());
        }
        dirs.insert(0, p);
    }
    let mut seen = HashSet::new();
    for dir in dirs.into_iter().filter(|d| seen.insert(d.clone())) {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        let mut found: Vec<PathBuf> = entries
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.is_file() && p.extension().map(|x| x == "repos").unwrap_or(false))
            .collect();
        found.sort();
        if let Some(f) = found.into_iter().next() {
            return Some(f);
        }
    }
    None
}

/// Repos declared in a manifest, plus its exclude list.
pub fn repos_from_manifest(manifest: &Path) -> Result<(Vec<WorkspaceRepo>, Vec<String>), String> {
    let name = dir_name(manifest);
    let text = std::fs::read_to_string(manifest).map_err(|e| format!("cannot read {name}: {e}"))?;
    let v: Value = serde_json::from_str(&text)
        .map_err(|e| format!("{name} is not in JSON form ({e}); Jefecito reads JSON-formatted .repos manifests"))?;
    let base = manifest.parent().map(Path::to_path_buf).unwrap_or_default();
    let ws = v.get("workspace").cloned().unwrap_or(Value::Null);
    let default_stages = str_list(ws.get("defaultStages"));
    let exclude = str_list(ws.get("exclude"));
    let Some(repos) = v.get("repositories").and_then(Value::as_object) else {
        return Err(format!("{name} has no \"repositories\" section"));
    };
    let mut out = vec![];
    for (repo, spec) in repos {
        let meta = ws.get("repos").and_then(|r| r.get(repo));
        let stages = Some(str_list(meta.and_then(|m| m.get("stages")))).filter(|s| !s.is_empty()).unwrap_or_else(|| default_stages.clone());
        let path = base.join(repo);
        out.push(WorkspaceRepo {
            name: repo.clone(),
            path: path.to_string_lossy().to_string(),
            url: spec.get("url").and_then(Value::as_str).unwrap_or("").to_string(),
            role: meta.and_then(|m| m.get("role")).and_then(Value::as_str).unwrap_or("").to_string(),
            stages,
            stale_branches: str_list(ws.get("staleBranches").and_then(|s| s.get(repo))),
            source: "manifest".into(),
            present: is_git_repo(&path),
            worktrees: vec![],
        });
    }
    // Listing worktrees runs git once per repo; do it in parallel.
    std::thread::scope(|s| {
        for r in out.iter_mut().filter(|r| r.present) {
            s.spawn(move || r.worktrees = worktrees(Path::new(&r.path)));
        }
    });
    Ok((out, exclude))
}

/// Repos for a set of project paths: manifest repos first, then any project path
/// that is a different git repo. Worktrees never count as separate repos.
pub fn repos_for_paths(project_id: &str, paths: &[String], dev_branch: &str, protected_branches: &str) -> ProjectRepos {
    let mut res = ProjectRepos { project_id: project_id.to_string(), ..Default::default() };
    let mut exclude: Vec<String> = vec![];
    if let Some(manifest) = find_manifest(paths) {
        res.manifest_path = Some(manifest.to_string_lossy().to_string());
        match repos_from_manifest(&manifest) {
            Ok((repos, ex)) => {
                res.repos = repos;
                exclude = ex;
            }
            Err(e) => res.warnings.push(e),
        }
    }
    for r in res.repos.iter().filter(|r| !r.present) {
        res.warnings.push(format!("{} is listed in the manifest but not cloned", r.name));
    }
    let mut seen: HashSet<PathBuf> = std::thread::scope(|s| {
        let handles: Vec<_> = res.repos.iter().filter(|r| r.present).map(|r| s.spawn(move || common_dir(Path::new(&r.path)))).collect();
        handles.into_iter().filter_map(|h| h.join().ok().flatten()).collect()
    });

    let mut fallback_stages: Vec<String> = vec![];
    for b in std::iter::once(dev_branch).chain(protected_branches.split(',')).map(str::trim).filter(|b| !b.is_empty()) {
        if !fallback_stages.iter().any(|s| s == b) {
            fallback_stages.push(b.to_string());
        }
    }

    for raw in paths {
        let path = PathBuf::from(raw.trim());
        if path.as_os_str().is_empty() {
            continue;
        }
        let name = dir_name(&path);
        if exclude.contains(&name) {
            continue;
        }
        if !is_git_repo(&path) {
            if res.manifest_path.is_none() {
                res.warnings.push(format!("project path {name} is not a git repo"));
            }
            continue;
        }
        let Some(cd) = common_dir(&path) else { continue };
        if !seen.insert(cd) {
            continue;
        }
        let stages = fallback_stages.iter().filter(|s| stage_ref(&path, s).is_some()).cloned().collect();
        res.repos.push(WorkspaceRepo {
            name,
            path: path.to_string_lossy().to_string(),
            url: git_out(&path, &["remote", "get-url", "origin"]).unwrap_or_default(),
            role: String::new(),
            stages,
            stale_branches: vec![],
            source: "project-path".into(),
            present: true,
            worktrees: worktrees(&path),
        });
    }
    res
}

fn parse_commit(line: &str) -> Option<GitCommit> {
    let p: Vec<&str> = line.splitn(6, FIELD_SEP).collect();
    if p.len() < 6 {
        return None;
    }
    Some(GitCommit {
        hash: p[0].into(),
        short_hash: p[1].into(),
        author: p[2].into(),
        date: p[3].into(),
        subject: p[4].into(),
        refs: p[5].into(),
        branch: String::new(),
        is_base: false,
    })
}

fn trace_repo(ticket: &str, repo: &WorkspaceRepo) -> Option<TicketRepoTrace> {
    let path = Path::new(&repo.path);
    let needle = ticket.to_lowercase();
    let grep = format!("--grep={ticket}");
    let branches: Vec<String> = git_out(path, &["for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes"])
        .unwrap_or_default()
        .lines()
        .filter(|b| b.to_lowercase().contains(&needle))
        .map(str::to_string)
        .collect();
    let format = "--pretty=format:%H\u{1f}%h\u{1f}%an\u{1f}%aI\u{1f}%s\u{1f}%D";
    let commits: Vec<GitCommit> = git_out(path, &["log", "--all", "-i", "--fixed-strings", &grep, "--date=iso-strict", "--max-count=200", format])
        .unwrap_or_default()
        .lines()
        .filter_map(parse_commit)
        .collect();
    if branches.is_empty() && commits.is_empty() {
        return None;
    }
    let stages = repo
        .stages
        .iter()
        .map(|stage| {
            let git_ref = stage_ref(path, stage);
            let commit_count = git_ref
                .as_deref()
                .and_then(|r| git_out(path, &["log", r, "-i", "--fixed-strings", &grep, "--format=%H"]))
                .map(|o| o.lines().filter(|l| !l.is_empty()).count())
                .unwrap_or(0);
            StagePresence { stage: stage.clone(), present: commit_count > 0, commit_count, git_ref }
        })
        .collect();
    Some(TicketRepoTrace { repo: repo.name.clone(), path: repo.path.clone(), branches, commits, stages })
}

/// Trace one ticket ID across repos, in parallel. Repos with no trace are omitted.
pub fn trace_repos(ticket: &str, repos: &[WorkspaceRepo]) -> TicketTrace {
    let present: Vec<&WorkspaceRepo> = repos.iter().filter(|r| r.present).collect();
    let found: Vec<TicketRepoTrace> = std::thread::scope(|s| {
        let handles: Vec<_> = present.iter().map(|r| s.spawn(move || trace_repo(ticket, r))).collect();
        handles.into_iter().filter_map(|h| h.join().ok().flatten()).collect()
    });
    TicketTrace { task_id: ticket.to_string(), scanned_repos: present.len(), repos: found, ..Default::default() }
}

/// Per-repo local vs. remote stage summary for 3D Factory Production Lines.
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FactoryRepoMeta {
    pub name: String,
    pub path: String,
    pub local_stages: Vec<String>,
    pub remote_stages: Vec<String>,
}

/// One ticket's presence in one stage, aggregated over repos.
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MatrixCell {
    pub stage: String,
    /// Repos whose `stage` ref contains a commit mentioning the ticket.
    pub present_in: Vec<String>,
    /// Repos that touch the ticket anywhere and have this stage branch.
    pub expected_in: Vec<String>,
    /// Repos whose local `<stage>` branch contains a commit mentioning the ticket.
    pub local_present_in: Vec<String>,
    /// Repos whose remote `origin/<stage>` (or cloud deployment) contains the ticket.
    pub remote_present_in: Vec<String>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MatrixRow {
    pub task_id: String,
    /// Repos with a non-stage branch named after the ticket (work in progress).
    pub branch_in: Vec<String>,
    pub cells: Vec<MatrixCell>,
    /// Newest author date of a commit mentioning the ticket (ISO 8601).
    pub last_seen: String,
}

#[derive(Debug, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct PromotionMatrix {
    pub project_id: String,
    pub manifest_path: Option<String>,
    pub prefixes: Vec<String>,
    /// Column order: union of repo stages, manifest order first.
    pub stages: Vec<String>,
    /// Columns (also in `stages`, after the branch stages) that come from
    /// deployments rather than branches, e.g. "prod".
    pub environments: Vec<String>,
    /// What is live: latest deployment per repo and environment.
    pub deployments: Vec<db::Deployment>,
    /// Per-repo local vs. remote stage metadata for 3D Factory Production Lines.
    pub repos: Vec<FactoryRepoMeta>,
    pub scanned_repos: usize,
    pub rows: Vec<MatrixRow>,
    pub warnings: Vec<String>,
}

/// Ticket IDs (`PREFIX-XXXXXXXX`, 8 hex digits) in `text`, case-insensitive, returned upper-case.
pub fn extract_ticket_ids(text: &str, prefixes: &[String]) -> Vec<String> {
    let up = text.to_ascii_uppercase();
    let bytes = up.as_bytes();
    let mut out: Vec<String> = vec![];
    for prefix in prefixes {
        let needle = format!("{prefix}-");
        let mut from = 0;
        while let Some(pos) = up[from..].find(&needle) {
            let start = from + pos;
            from = start + needle.len();
            let before_ok = start == 0 || !bytes[start - 1].is_ascii_alphanumeric();
            let end = from + 8;
            let id_ok = end <= bytes.len()
                && bytes[from..end].iter().all(u8::is_ascii_hexdigit)
                && (end == bytes.len() || !bytes[end].is_ascii_alphanumeric());
            if before_ok && id_ok {
                let id = up[start..end].to_string();
                if !out.contains(&id) {
                    out.push(id);
                }
            }
        }
    }
    out
}

/// `ticketPrefixes` from a manifest's workspace section, upper-cased.
fn manifest_prefixes(manifest: &Path) -> Vec<String> {
    std::fs::read_to_string(manifest)
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .map(|v| str_list(v.get("workspace").and_then(|w| w.get("ticketPrefixes"))))
        .unwrap_or_default()
        .into_iter()
        .map(|p| p.to_ascii_uppercase())
        .collect()
}

#[derive(Default)]
struct RepoScan {
    /// ticket -> stages whose ref contains it (union of local + remote)
    in_stage: std::collections::HashMap<String, Vec<String>>,
    /// ticket -> stages whose local `<stage>` branch contains it
    local_in_stage: std::collections::HashMap<String, Vec<String>>,
    /// ticket -> stages whose remote `origin/<stage>` or cloud deployment contains it
    remote_in_stage: std::collections::HashMap<String, Vec<String>>,
    /// stages that exist in this repo (either locally or remotely)
    stages_present: Vec<String>,
    local_stages: Vec<String>,
    remote_stages: Vec<String>,
    branch_tickets: HashSet<String>,
    last_seen: std::collections::HashMap<String, String>,
    /// Deployed commits that could not be read locally.
    missing: Vec<String>,
}

fn rev_sha(repo: &Path, git_ref: &str) -> Option<String> {
    git_out(repo, &["rev-parse", "-q", "--verify", &format!("{git_ref}^{{commit}}")])
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn scan_log_tickets(repo: &Path, git_ref: &str, prefixes: &[String], grep: &[String], last_seen: &mut std::collections::HashMap<String, String>) -> HashSet<String> {
    let mut found = HashSet::new();
    let mut args: Vec<&str> = vec!["log", git_ref, "-i", "--fixed-strings", "--format=%x1e%aI%x1f%B"];
    args.extend(grep.iter().map(String::as_str));
    for rec in git_out(repo, &args).unwrap_or_default().split('\u{1e}') {
        let Some((date, msg)) = rec.split_once(FIELD_SEP) else { continue };
        for id in extract_ticket_ids(msg, prefixes) {
            let seen = last_seen.entry(id.clone()).or_default();
            if date > seen.as_str() {
                *seen = date.to_string();
            }
            found.insert(id);
        }
    }
    found
}

/// Scans each stage's local and remote (`origin/<stage>`) refs in one pass when synced,
/// or separately when local and cloud diverge so the 3D Factory shows exact push/pull parity.
fn scan_repo(repo: &WorkspaceRepo, prefixes: &[String], deployed: &[(String, String)]) -> RepoScan {
    let path = Path::new(&repo.path);
    let mut scan = RepoScan::default();
    let mut stage_ref_names: HashSet<String> = HashSet::new();
    let grep: Vec<String> = prefixes.iter().map(|p| format!("--grep={p}-")).collect();

    for stage in &repo.stages {
        stage_ref_names.insert(stage.clone());
        let remote_name = format!("origin/{stage}");
        stage_ref_names.insert(remote_name.clone());

        let local_sha = rev_sha(path, stage);
        let remote_sha = rev_sha(path, &remote_name);
        if local_sha.is_none() && remote_sha.is_none() {
            continue;
        }
        scan.stages_present.push(stage.clone());
        if local_sha.is_some() {
            scan.local_stages.push(stage.clone());
        }
        if remote_sha.is_some() {
            scan.remote_stages.push(stage.clone());
        }

        match (local_sha, remote_sha) {
            (Some(l), Some(r)) if l == r => {
                // Fast path: local and cloud match — scan once!
                for id in scan_log_tickets(path, &remote_name, prefixes, &grep, &mut scan.last_seen) {
                    for map in [&mut scan.in_stage, &mut scan.local_in_stage, &mut scan.remote_in_stage] {
                        let v = map.entry(id.clone()).or_default();
                        if !v.contains(stage) { v.push(stage.clone()); }
                    }
                }
            }
            (local_opt, remote_opt) => {
                if local_opt.is_some() {
                    for id in scan_log_tickets(path, stage, prefixes, &grep, &mut scan.last_seen) {
                        for map in [&mut scan.in_stage, &mut scan.local_in_stage] {
                            let v = map.entry(id.clone()).or_default();
                            if !v.contains(stage) { v.push(stage.clone()); }
                        }
                    }
                }
                if remote_opt.is_some() {
                    for id in scan_log_tickets(path, &remote_name, prefixes, &grep, &mut scan.last_seen) {
                        for map in [&mut scan.in_stage, &mut scan.remote_in_stage] {
                            let v = map.entry(id.clone()).or_default();
                            if !v.contains(stage) { v.push(stage.clone()); }
                        }
                    }
                }
            }
        }
    }

    for (env, sha) in deployed {
        if git_out(path, &["cat-file", "-e", &format!("{sha}^{{commit}}")]).is_some() {
            scan.stages_present.push(env.clone());
            scan.remote_stages.push(env.clone());
            for id in scan_log_tickets(path, sha, prefixes, &grep, &mut scan.last_seen) {
                for map in [&mut scan.in_stage, &mut scan.remote_in_stage] {
                    let v = map.entry(id.clone()).or_default();
                    if !v.contains(env) { v.push(env.clone()); }
                }
            }
        } else {
            scan.missing.push(format!("{}: deployed {env} commit {} is not in the local clone; fetch it", repo.name, &sha[..sha.len().min(8)]));
        }
    }

    for b in git_out(path, &["for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes"]).unwrap_or_default().lines() {
        if stage_ref_names.contains(b) {
            continue;
        }
        scan.branch_tickets.extend(extract_ticket_ids(b, prefixes));
    }
    scan
}

/// Ticket × stage across repos. A ticket appears when a stage branch has a commit
/// mentioning it, or a branch is named after it.
pub fn matrix_for_repos(project_id: &str, repos: &[WorkspaceRepo], prefixes: &[String], deployments: &[db::Deployment]) -> PromotionMatrix {
    let present: Vec<&WorkspaceRepo> = repos.iter().filter(|r| r.present).collect();
    let mut stages: Vec<String> = vec![];
    for r in &present {
        for st in &r.stages {
            if !stages.contains(st) {
                stages.push(st.clone());
            }
        }
    }
    // Environment columns follow the branch stages; a name clash with a branch gets a prefix.
    let env_col = |env: &str| if stages.iter().any(|s| s == env) { format!("deployed:{env}") } else { env.to_string() };
    let mut environments: Vec<String> = vec![];
    for d in deployments {
        let col = env_col(&d.environment);
        if !environments.contains(&col) {
            environments.push(col);
        }
    }
    environments.sort();
    if let Some(i) = environments.iter().position(|e| e == "prod") {
        let prod = environments.remove(i);
        environments.push(prod); // prod last: it is the end of the promotion chain
    }
    let per_repo: Vec<Vec<(String, String)>> = present
        .iter()
        .map(|r| deployments.iter().filter(|d| d.repo == r.name).map(|d| (env_col(&d.environment), d.commit_sha.clone())).collect())
        .collect();
    let scans: Vec<(String, RepoScan)> = std::thread::scope(|s| {
        let handles: Vec<_> = present
            .iter()
            .zip(per_repo.iter())
            .map(|(r, dep)| s.spawn(move || (r.name.clone(), scan_repo(r, prefixes, dep))))
            .collect();
        handles.into_iter().filter_map(|h| h.join().ok()).collect()
    });
    stages.extend(environments.iter().cloned());
    let mut ids: Vec<String> = vec![];
    for (_, sc) in &scans {
        for id in sc.in_stage.keys().chain(sc.branch_tickets.iter()) {
            if !ids.contains(id) {
                ids.push(id.clone());
            }
        }
    }
    let mut rows: Vec<MatrixRow> = ids
        .into_iter()
        .map(|id| {
            let touches: Vec<&(String, RepoScan)> =
                scans.iter().filter(|(_, sc)| sc.in_stage.contains_key(&id) || sc.branch_tickets.contains(&id)).collect();
            let cells = stages
                .iter()
                .map(|stage| MatrixCell {
                    stage: stage.clone(),
                    present_in: touches
                        .iter()
                        .filter(|(_, sc)| sc.in_stage.get(&id).map(|v| v.contains(stage)).unwrap_or(false))
                        .map(|(n, _)| n.clone())
                        .collect(),
                    expected_in: touches.iter().filter(|(_, sc)| sc.stages_present.contains(stage)).map(|(n, _)| n.clone()).collect(),
                    local_present_in: touches
                        .iter()
                        .filter(|(_, sc)| sc.local_in_stage.get(&id).map(|v| v.contains(stage)).unwrap_or(false))
                        .map(|(n, _)| n.clone())
                        .collect(),
                    remote_present_in: touches
                        .iter()
                        .filter(|(_, sc)| sc.remote_in_stage.get(&id).map(|v| v.contains(stage)).unwrap_or(false))
                        .map(|(n, _)| n.clone())
                        .collect(),
                })
                .collect();
            MatrixRow {
                branch_in: touches.iter().filter(|(_, sc)| sc.branch_tickets.contains(&id)).map(|(n, _)| n.clone()).collect(),
                last_seen: touches.iter().filter_map(|(_, sc)| sc.last_seen.get(&id)).max().cloned().unwrap_or_default(),
                task_id: id,
                cells,
            }
        })
        .collect();
    let repo_metas: Vec<FactoryRepoMeta> = present
        .iter()
        .map(|r| {
            let sc = scans.iter().find(|(n, _)| n == &r.name).map(|(_, s)| s);
            FactoryRepoMeta {
                name: r.name.clone(),
                path: r.path.clone(),
                local_stages: sc.map(|s| s.local_stages.clone()).unwrap_or_default(),
                remote_stages: sc.map(|s| s.remote_stages.clone()).unwrap_or_default(),
            }
        })
        .collect();
    rows.sort_by(|a, b| b.last_seen.cmp(&a.last_seen).then_with(|| a.task_id.cmp(&b.task_id)));
    PromotionMatrix {
        project_id: project_id.to_string(),
        prefixes: prefixes.to_vec(),
        repos: repo_metas,
        stages,
        environments,
        deployments: deployments.to_vec(),
        scanned_repos: present.len(),
        rows,
        warnings: scans.iter().flat_map(|(_, sc)| sc.missing.clone()).collect(),
        ..Default::default()
    }
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StageRef {
    pub stage: String,
    pub git_ref: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GraphCommit {
    pub hash: String,
    pub short_hash: String,
    pub parents: Vec<String>,
    pub author: String,
    pub date: String,
    pub subject: String,
    /// Branch/tag names pointing at this commit (`%D`, without `HEAD -> `).
    pub refs: Vec<String>,
    /// Ticket IDs from the subject, branch names on this commit, and `Ref:` trailers.
    pub tickets: Vec<String>,
}

#[derive(Debug, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct RepoGraph {
    pub project_id: String,
    pub repo: String,
    /// Repos the caller can switch to (present ones).
    pub repos: Vec<String>,
    pub stages: Vec<StageRef>,
    /// Refs that were walked.
    pub refs_walked: usize,
    /// Commits in topological order, newest first.
    pub commits: Vec<GraphCommit>,
    /// True when `limit` cut the history.
    pub truncated: bool,
    /// Recent deployments of this repo (newest first), to mark commits.
    pub deployments: Vec<db::Deployment>,
    pub warnings: Vec<String>,
}

const RECORD_SEP: char = '\u{1e}';

/// Commit graph of one repo. By default walks the stage branches plus branches
/// named after a ticket (what the promotion matrix is about); `all_branches`
/// walks every local and remote branch.
pub fn graph_for_repo(project_id: &str, repo: &WorkspaceRepo, prefixes: &[String], limit: usize, all_branches: bool) -> RepoGraph {
    let path = Path::new(&repo.path);
    let mut g = RepoGraph { project_id: project_id.to_string(), repo: repo.name.clone(), ..Default::default() };
    g.stages = repo.stages.iter().filter_map(|s| stage_ref(path, s).map(|r| StageRef { stage: s.clone(), git_ref: r })).collect();
    let all_refs: Vec<String> = git_out(path, &["for-each-ref", "--format=%(refname:short)", "refs/heads", "refs/remotes"])
        .unwrap_or_default()
        .lines()
        .filter(|r| !r.ends_with("/HEAD") && *r != "origin")
        .map(str::to_string)
        .collect();
    let mut refs: Vec<String> = g.stages.iter().map(|s| s.git_ref.clone()).collect();
    for r in all_refs {
        if !refs.contains(&r) && (all_branches || !extract_ticket_ids(&r, prefixes).is_empty()) {
            refs.push(r);
        }
    }
    if refs.is_empty() {
        g.warnings.push(format!("{} has no stage or ticket branches", repo.name));
        return g;
    }
    g.refs_walked = refs.len();
    let max = format!("--max-count={}", limit + 1);
    let format = "--format=%H%x1f%h%x1f%P%x1f%an%x1f%aI%x1f%s%x1f%D%x1f%(trailers:key=Ref,valueonly,separator=%x20)%x1e";
    let mut args: Vec<&str> = vec!["log", "--topo-order", &max, format];
    args.extend(refs.iter().map(String::as_str));
    args.push("--");
    let out = git_out(path, &args).unwrap_or_default();
    for rec in out.split(RECORD_SEP) {
        let p: Vec<&str> = rec.trim_start_matches(['\n', '\r']).split(FIELD_SEP).collect();
        if p.len() < 8 || p[0].is_empty() {
            continue;
        }
        let refs: Vec<String> = p[6]
            .split(", ")
            .map(|r| r.trim().trim_start_matches("HEAD -> ").to_string())
            .filter(|r| !r.is_empty() && r != "HEAD" && !r.ends_with("/HEAD"))
            .collect();
        let mut tickets = extract_ticket_ids(&format!("{} {} {}", p[5], p[7], refs.join(" ")), prefixes);
        tickets.dedup();
        g.commits.push(GraphCommit {
            hash: p[0].into(),
            short_hash: p[1].into(),
            parents: p[2].split_whitespace().map(str::to_string).collect(),
            author: p[3].into(),
            date: p[4].into(),
            subject: p[5].into(),
            refs,
            tickets,
        });
    }
    if g.commits.len() > limit {
        g.commits.truncate(limit);
        g.truncated = true;
    }
    g
}

pub fn project_graph(project_id: &str, repo: Option<String>, limit: Option<usize>, all_branches: bool) -> Result<RepoGraph, String> {
    let projects = db::list_projects().map_err(|e| e.to_string())?;
    let Some(p) = projects.into_iter().find(|p| p.id == project_id) else {
        return Ok(RepoGraph { project_id: project_id.to_string(), warnings: vec![format!("project {project_id} not found")], ..Default::default() });
    };
    let repos = repos_for_paths(&p.id, &p.paths, &p.dev_branch, &p.protected_branches);
    let present: Vec<&WorkspaceRepo> = repos.repos.iter().filter(|r| r.present).collect();
    let names: Vec<String> = present.iter().map(|r| r.name.clone()).collect();
    let wanted = repo.filter(|r| !r.trim().is_empty());
    let Some(chosen) = present.iter().find(|r| Some(&r.name) == wanted.as_ref()).or(present.first()) else {
        let mut warnings = repos.warnings;
        warnings.push("no git repos in this project".into());
        return Ok(RepoGraph { project_id: p.id, warnings, ..Default::default() });
    };
    let mut prefixes = vec![p.ticket_prefix.to_ascii_uppercase()];
    for x in repos.manifest_path.as_deref().map(|m| manifest_prefixes(Path::new(m))).unwrap_or_default() {
        if !prefixes.contains(&x) {
            prefixes.push(x);
        }
    }
    let mut g = graph_for_repo(&p.id, chosen, &prefixes, limit.unwrap_or(300).clamp(20, 5000), all_branches);
    g.repos = names;
    g.deployments = db::list_deployments(&g.project_id, Some(g.repo.clone()), None, 50).map_err(|e| e.to_string())?;
    if let Some(w) = wanted.filter(|w| *w != chosen.name) {
        g.warnings.push(format!("repo {w} not found; showing {}", chosen.name));
    }
    Ok(g)
}

/// One branch of a repo, compared with the repo's trunk (its last promotion stage).
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BranchInfo {
    /// Branch name without the remote prefix (`feat/x`, not `origin/feat/x`).
    pub name: String,
    /// Ref used for the numbers: the local branch when there is one, else the remote one.
    pub git_ref: String,
    pub local: bool,
    pub remote: bool,
    pub head: String,
    pub subject: String,
    pub last_commit_at: String,
    /// Commits on the branch that the trunk lacks, and trunk commits the branch lacks.
    pub ahead: u32,
    pub behind: u32,
    /// Stages (e.g. dev, master) whose branch already contains this one.
    pub merged_into: Vec<String>,
    /// This branch is one of the repo's stages (not the trunk).
    pub is_stage: bool,
    /// Where it left the trunk (merge base) and when that commit was made.
    pub fork_sha: String,
    pub fork_at: String,
    pub tickets: Vec<String>,
}

#[derive(Debug, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct RepoBranches {
    pub project_id: String,
    pub repo: String,
    pub repos: Vec<String>,
    /// Trunk branch name and the ref it resolved to (`origin/master` or `master`).
    pub trunk: String,
    pub trunk_ref: String,
    pub trunk_head: String,
    pub trunk_last_commit_at: String,
    pub branches: Vec<BranchInfo>,
    /// True when more branches exist than were compared.
    pub truncated: bool,
    pub warnings: Vec<String>,
}

const MAX_BRANCHES: usize = 120;

/// Branches of one repo against its trunk: what each one has that the trunk lacks,
/// which stages already contain it, and where it forked. Newest branches first.
pub fn branches_for_repo(project_id: &str, repo: &WorkspaceRepo, prefixes: &[String]) -> RepoBranches {
    let path = Path::new(&repo.path);
    let mut out = RepoBranches { project_id: project_id.to_string(), repo: repo.name.clone(), ..Default::default() };
    let mut candidates: Vec<String> = repo.stages.iter().rev().cloned().collect();
    for c in ["main", "master"] { if !candidates.iter().any(|x| x == c) { candidates.push(c.to_string()); } }
    let Some((trunk, trunk_ref)) = candidates.iter().find_map(|c| stage_ref(path, c).map(|r| (c.clone(), r))) else {
        out.warnings.push(format!("{} has no main, master or stage branch", repo.name));
        return out;
    };
    out.trunk = trunk.clone();
    out.trunk_ref = trunk_ref.clone();
    if let Some(l) = git_out(path, &["log", "-1", "--format=%h%x1f%cI", &trunk_ref]) {
        let p: Vec<&str> = l.split(FIELD_SEP).collect();
        out.trunk_head = p.first().unwrap_or(&"").to_string();
        out.trunk_last_commit_at = p.get(1).unwrap_or(&"").to_string();
    }
    let stage_refs: Vec<(String, String)> = repo.stages.iter().filter_map(|s| stage_ref(path, s).map(|r| (s.clone(), r))).collect();
    let merged_sets: Vec<(String, HashSet<String>)> = stage_refs
        .iter()
        .map(|(stage, r)| {
            let set = git_out(path, &["for-each-ref", &format!("--merged={r}"), "--format=%(refname)", "refs/heads", "refs/remotes"])
                .unwrap_or_default()
                .lines()
                .map(str::to_string)
                .collect();
            (stage.clone(), set)
        })
        .collect();
    let listing = git_out(path, &[
        "for-each-ref", "--sort=-committerdate",
        "--format=%(refname)%1f%(refname:short)%1f%(objectname:short)%1f%(committerdate:iso-strict)%1f%(contents:subject)",
        "refs/heads", "refs/remotes",
    ]).unwrap_or_default();
    // name -> index in out.branches; a local branch wins over its remote copy.
    let mut by_name: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    let mut full_refs: Vec<String> = vec![];
    for line in listing.lines() {
        let p: Vec<&str> = line.split(FIELD_SEP).collect();
        if p.len() < 5 { continue; }
        let (full, short) = (p[0], p[1]);
        let is_remote = full.starts_with("refs/remotes/");
        if short.ends_with("/HEAD") || short == "HEAD" || (is_remote && !short.contains('/')) { continue; }
        let name = if is_remote { short.split_once('/').map(|(_, n)| n).unwrap_or(short).to_string() } else { short.to_string() };
        if name == trunk { continue; }
        if let Some(&i) = by_name.get(&name) {
            let b = &mut out.branches[i];
            if is_remote { b.remote = true; } else {
                b.local = true; b.git_ref = short.into(); b.head = p[2].into(); b.last_commit_at = p[3].into(); b.subject = p[4].into();
                full_refs[i] = full.into();
            }
            continue;
        }
        if out.branches.len() >= MAX_BRANCHES { out.truncated = true; continue; }
        by_name.insert(name.clone(), out.branches.len());
        full_refs.push(full.into());
        out.branches.push(BranchInfo {
            tickets: extract_ticket_ids(&name, prefixes),
            is_stage: repo.stages.iter().any(|s| *s == name),
            name,
            git_ref: short.into(),
            local: !is_remote,
            remote: is_remote,
            head: p[2].into(),
            subject: p[4].into(),
            last_commit_at: p[3].into(),
            ahead: 0, behind: 0, merged_into: vec![], fork_sha: String::new(), fork_at: String::new(),
        });
    }
    for (i, b) in out.branches.iter_mut().enumerate() {
        b.merged_into = merged_sets.iter().filter(|(_, set)| set.contains(&full_refs[i])).map(|(s, _)| s.clone()).collect();
        if let Some(c) = git_out(path, &["rev-list", "--left-right", "--count", &format!("{trunk_ref}...{}", b.git_ref)]) {
            let mut it = c.split_whitespace().filter_map(|x| x.parse::<u32>().ok());
            b.behind = it.next().unwrap_or(0);
            b.ahead = it.next().unwrap_or(0);
        }
        if let Some(base) = git_out(path, &["merge-base", &trunk_ref, &b.git_ref]) {
            b.fork_at = git_out(path, &["show", "-s", "--format=%cI", &base]).unwrap_or_default();
            b.fork_sha = base.chars().take(7).collect();
        }
    }
    out
}

pub fn repo_branches(project_id: &str, repo: Option<String>) -> Result<RepoBranches, String> {
    let projects = db::list_projects().map_err(|e| e.to_string())?;
    let Some(p) = projects.into_iter().find(|p| p.id == project_id) else {
        return Ok(RepoBranches { project_id: project_id.to_string(), warnings: vec![format!("project {project_id} not found")], ..Default::default() });
    };
    let repos = repos_for_paths(&p.id, &p.paths, &p.dev_branch, &p.protected_branches);
    let present: Vec<&WorkspaceRepo> = repos.repos.iter().filter(|r| r.present).collect();
    let names: Vec<String> = present.iter().map(|r| r.name.clone()).collect();
    let wanted = repo.filter(|r| !r.trim().is_empty());
    let Some(chosen) = present.iter().find(|r| Some(&r.name) == wanted.as_ref()).or(present.first()) else {
        let mut warnings = repos.warnings;
        warnings.push("no git repos in this project".into());
        return Ok(RepoBranches { project_id: p.id, warnings, ..Default::default() });
    };
    let mut prefixes = vec![p.ticket_prefix.to_ascii_uppercase()];
    for x in repos.manifest_path.as_deref().map(|m| manifest_prefixes(Path::new(m))).unwrap_or_default() {
        if !prefixes.contains(&x) { prefixes.push(x); }
    }
    let mut b = branches_for_repo(&p.id, chosen, &prefixes);
    b.repos = names;
    if let Some(w) = wanted.filter(|w| *w != chosen.name) {
        b.warnings.push(format!("repo {w} not found; showing {}", chosen.name));
    }
    Ok(b)
}

/// The git directory a working copy points at: `.git` itself, or where a worktree's `.git` file says.
fn git_dir_of(dir: &Path) -> Option<PathBuf> {
    let dot = dir.join(".git");
    if dot.is_dir() {
        return Some(dot);
    }
    let text = std::fs::read_to_string(&dot).ok()?;
    let target = PathBuf::from(text.trim().strip_prefix("gitdir:")?.trim());
    Some(if target.is_absolute() { target } else { dir.join(target) })
}

/// Stamps every ref file under `dir` (size + modified time), up to a sane limit.
fn stamp_tree(dir: &Path, out: &mut Vec<(PathBuf, u64, u128)>, budget: &mut usize) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        if *budget == 0 {
            return;
        }
        *budget -= 1;
        let path = e.path();
        let Ok(meta) = e.metadata() else { continue };
        if meta.is_dir() {
            stamp_tree(&path, out, budget);
        } else {
            let t = meta.modified().ok().and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_nanos()).unwrap_or(0);
            out.push((path, meta.len(), t));
        }
    }
}

/// A cheap fingerprint of where every branch in these working copies points, read from the
/// files git keeps under `.git` (HEAD, refs, packed-refs, FETCH_HEAD, worktrees). Starting git
/// costs ~0.1-0.2 s per call on Windows; this costs a few directory reads, so it decides
/// whether the git scan behind the Factory needs to run again at all.
pub fn git_state_stamp(dirs: &[PathBuf]) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut files: Vec<(PathBuf, u64, u128)> = vec![];
    let mut budget = 20_000usize;
    for dir in dirs {
        let Some(git_dir) = git_dir_of(dir) else {
            files.push((dir.clone(), 0, 0));
            continue;
        };
        let common = std::fs::read_to_string(git_dir.join("commondir"))
            .ok()
            .map(|c| { let p = PathBuf::from(c.trim()); if p.is_absolute() { p } else { git_dir.join(p) } })
            .unwrap_or_else(|| git_dir.clone());
        for base in [&git_dir, &common] {
            for f in ["HEAD", "packed-refs", "FETCH_HEAD", "ORIG_HEAD", "MERGE_HEAD"] {
                let path = base.join(f);
                match std::fs::metadata(&path) {
                    Ok(m) => {
                        let t = m.modified().ok().and_then(|x| x.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_nanos()).unwrap_or(0);
                        files.push((path, m.len(), t));
                    }
                    Err(_) => files.push((path, 0, 0)),
                }
            }
        }
        stamp_tree(&common.join("refs"), &mut files, &mut budget);
        stamp_tree(&common.join("worktrees"), &mut files, &mut budget);
    }
    files.sort();
    let mut h = std::collections::hash_map::DefaultHasher::new();
    files.hash(&mut h);
    h.finish()
}

/// Working copies a project's Factory reads: its paths, its manifest, and every repo the manifest lists.
fn matrix_watch_dirs(paths: &[String]) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = paths.iter().map(|p| PathBuf::from(p.trim())).filter(|p| !p.as_os_str().is_empty()).collect();
    if let Some(manifest) = find_manifest(paths) {
        let base = manifest.parent().map(Path::to_path_buf).unwrap_or_default();
        if let Some(repos) = std::fs::read_to_string(&manifest).ok()
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .and_then(|v| v.get("repositories").and_then(Value::as_object).map(|o| o.keys().cloned().collect::<Vec<_>>()))
        {
            dirs.extend(repos.into_iter().map(|r| base.join(r)));
        }
        dirs.push(manifest);
    }
    dirs
}

/// How long a cached Factory matrix is trusted even when no ref moved (catches anything the stamp misses).
const MATRIX_CACHE_MAX_AGE: std::time::Duration = std::time::Duration::from_secs(300);

type MatrixCache = std::collections::HashMap<String, (u64, std::time::Instant, PromotionMatrix)>;
fn matrix_cache() -> &'static std::sync::Mutex<MatrixCache> {
    static CACHE: std::sync::OnceLock<std::sync::Mutex<MatrixCache>> = std::sync::OnceLock::new();
    CACHE.get_or_init(Default::default)
}

/// The Factory's promotion matrix, reused while nothing in the project or its repos changed.
/// A full scan runs ~10-20 git processes per repo (seconds on Windows); most refreshes find
/// the same refs, so they return the cached answer instead.
pub fn project_matrix(project_id: &str) -> Result<PromotionMatrix, String> {
    let projects = db::list_projects().map_err(|e| e.to_string())?;
    let Some(p) = projects.into_iter().find(|p| p.id == project_id) else {
        return Ok(PromotionMatrix { project_id: project_id.to_string(), warnings: vec![format!("project {project_id} not found")], ..Default::default() });
    };
    let deployments = db::latest_deployments(&p.id).map_err(|e| e.to_string())?;
    let key = {
        use std::hash::{Hash, Hasher};
        let mut h = std::collections::hash_map::DefaultHasher::new();
        (&p.paths, &p.dev_branch, &p.protected_branches, &p.ticket_prefix).hash(&mut h);
        serde_json::to_string(&deployments).unwrap_or_default().hash(&mut h);
        git_state_stamp(&matrix_watch_dirs(&p.paths)).hash(&mut h);
        h.finish()
    };
    if let Some((k, at, m)) = matrix_cache().lock().ok().and_then(|c| c.get(project_id).cloned()) {
        if k == key && at.elapsed() < MATRIX_CACHE_MAX_AGE {
            return Ok(m);
        }
    }
    let m = scan_project_matrix(&p, &deployments);
    if let Ok(mut c) = matrix_cache().lock() {
        c.insert(project_id.to_string(), (key, std::time::Instant::now(), m.clone()));
    }
    Ok(m)
}

fn scan_project_matrix(p: &db::Project, deployments: &[db::Deployment]) -> PromotionMatrix {
    let repos = repos_for_paths(&p.id, &p.paths, &p.dev_branch, &p.protected_branches);
    let mut prefixes = vec![p.ticket_prefix.to_ascii_uppercase()];
    for x in repos.manifest_path.as_deref().map(|m| manifest_prefixes(Path::new(m))).unwrap_or_default() {
        if !prefixes.contains(&x) {
            prefixes.push(x);
        }
    }
    let mut m = matrix_for_repos(&p.id, &repos.repos, &prefixes, deployments);
    m.manifest_path = repos.manifest_path;
    m.warnings.splice(0..0, repos.warnings);
    m
}

pub fn project_repos(project_id: &str) -> Result<ProjectRepos, String> {
    let projects = db::list_projects().map_err(|e| e.to_string())?;
    Ok(match projects.into_iter().find(|p| p.id == project_id) {
        Some(p) => repos_for_paths(&p.id, &p.paths, &p.dev_branch, &p.protected_branches),
        None => ProjectRepos { project_id: project_id.to_string(), warnings: vec![format!("project {project_id} not found")], ..Default::default() },
    })
}

pub fn ticket_trace(task_id: &str) -> Result<TicketTrace, String> {
    let Some(task) = db::get_task(task_id).map_err(|e| e.to_string())? else {
        return Ok(TicketTrace { task_id: task_id.to_string(), warnings: vec![format!("task {task_id} not found")], ..Default::default() });
    };
    let repos = project_repos(&task.project_id)?;
    let mut trace = trace_repos(&task.id, &repos.repos);
    trace.manifest_path = repos.manifest_path;
    trace.warnings = repos.warnings;
    Ok(trace)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn g(dir: &Path, args: &[&str]) {
        let st = std::process::Command::new("git")
            .arg("-C").arg(dir)
            .args(["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null"])
            .args(args)
            .output()
            .expect("git runs");
        assert!(st.status.success(), "git {:?} failed: {}", args, String::from_utf8_lossy(&st.stderr));
    }

    fn commit(dir: &Path, file: &str, msg: &str) {
        fs::write(dir.join(file), msg).unwrap();
        g(dir, &["add", file]);
        g(dir, &["commit", "-q", "-m", msg]);
    }

    #[test]
    fn git_state_stamp_moves_only_when_refs_move() {
        let root = fixture(false);
        let (a, wt) = (root.join("a"), root.join("a-wt"));
        let dirs = vec![a.clone(), wt.clone(), root.join("missing")];
        let s0 = git_state_stamp(&dirs);
        assert_eq!(s0, git_state_stamp(&dirs), "nothing changed");
        fs::write(a.join("scratch.txt"), "edit").unwrap();
        assert_eq!(s0, git_state_stamp(&dirs), "working-tree edits do not move refs");
        g(&a, &["branch", "feat/new"]);
        let s1 = git_state_stamp(&dirs);
        assert_ne!(s0, s1, "a new branch is seen");
        std::thread::sleep(std::time::Duration::from_millis(20));
        commit(&wt, "wt.txt", "chore: in the worktree");
        assert_ne!(s1, git_state_stamp(&dirs), "a commit in a worktree is seen");
        let _ = fs::remove_dir_all(&root);
    }

    /// root/a (dev + master, ticket merged to dev only), root/b (unrelated), root/a-wt (worktree of a).
    fn fixture(with_manifest: bool) -> PathBuf {
        let root = std::env::temp_dir().join(format!("jefecito_ws_{}", uuid::Uuid::new_v4().simple()));
        let (a, b) = (root.join("a"), root.join("b"));
        fs::create_dir_all(&a).unwrap();
        fs::create_dir_all(&b).unwrap();
        g(&a, &["init", "-q", "-b", "master"]);
        commit(&a, "base.txt", "chore: base");
        g(&a, &["branch", "dev"]);
        g(&a, &["checkout", "-q", "-b", "feat/PLA-1234ABCD-thing", "dev"]);
        commit(&a, "thing.txt", "feat(x): [PLA-1234ABCD] add thing");
        g(&a, &["checkout", "-q", "dev"]);
        g(&a, &["merge", "-q", "--no-ff", "-m", "Merge feat/PLA-1234ABCD-thing", "feat/PLA-1234ABCD-thing"]);
        g(&a, &["checkout", "-q", "master"]);
        g(&a, &["worktree", "add", "-q", root.join("a-wt").to_str().unwrap(), "-b", "wt", "dev"]);
        g(&b, &["init", "-q", "-b", "master"]);
        commit(&b, "b.txt", "chore: unrelated");
        if with_manifest {
            fs::write(
                root.join("test.repos"),
                r#"{"repositories":{"a":{"type":"git","url":"git@example.invalid:a.git","version":"dev"},
                    "b":{"type":"git","url":"git@example.invalid:b.git","version":"master"},
                    "c":{"type":"git","url":"git@example.invalid:c.git","version":"main"}},
                   "workspace":{"defaultStages":["dev","master"],"repos":{"a":{"role":"Backend"},"b":{"stages":["master"]}},
                                "staleBranches":{"a":["main"]},"exclude":["junk"]}}"#,
            )
            .unwrap();
        }
        root
    }

    fn paths(root: &Path, names: &[&str]) -> Vec<String> {
        names.iter().map(|n| root.join(n).to_string_lossy().to_string()).collect()
    }

    #[test]
    fn branches_compare_with_the_trunk_and_name_their_tickets() {
        let root = fixture(true);
        let res = repos_for_paths("P", &paths(&root, &["a"]), "dev", "master");
        let a = res.repos.iter().find(|r| r.name == "a").unwrap();
        g(&root.join("a"), &["checkout", "-q", "-b", "spike/old-idea", "master"]);
        commit(&root.join("a"), "spike.txt", "wip: spike");
        g(&root.join("a"), &["checkout", "-q", "master"]);
        let out = branches_for_repo("P", a, &["PLA".to_string()]);
        assert_eq!((out.trunk.as_str(), out.trunk_ref.as_str()), ("master", "master"), "last stage is the trunk");
        assert!(!out.branches.iter().any(|b| b.name == "master"), "the trunk is not listed as a branch");
        let by = |n: &str| out.branches.iter().find(|b| b.name == n).unwrap_or_else(|| panic!("{n} missing"));
        let dev = by("dev");
        assert!(dev.is_stage && dev.local && !dev.remote);
        assert_eq!(dev.ahead, 2, "ticket commit + merge commit");
        let feat = by("feat/PLA-1234ABCD-thing");
        assert_eq!(feat.tickets, vec!["PLA-1234ABCD"]);
        assert_eq!(feat.merged_into, vec!["dev"], "in dev, not yet in master");
        assert_eq!((feat.ahead, feat.behind), (1, 0));
        assert!(!feat.fork_sha.is_empty() && !feat.fork_at.is_empty());
        let spike = by("spike/old-idea");
        assert!(spike.merged_into.is_empty() && spike.tickets.is_empty() && !spike.is_stage);
        assert_eq!(spike.subject, "wip: spike");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn manifest_repos_dedupe_worktrees_and_flag_missing() {
        let root = fixture(true);
        let res = repos_for_paths("P", &paths(&root, &["a", "b", "a-wt"]), "dev", "main,master,prod");
        assert!(res.manifest_path.as_deref().unwrap_or("").ends_with("test.repos"));
        let names: Vec<&str> = res.repos.iter().map(|r| r.name.as_str()).collect();
        assert_eq!(names, vec!["a", "b", "c"], "worktree a-wt must not be a separate repo");
        let a = &res.repos[0];
        assert_eq!(a.stages, vec!["dev", "master"]);
        assert_eq!(a.role, "Backend");
        assert_eq!(a.stale_branches, vec!["main"]);
        assert!(a.worktrees.contains(&"a-wt".to_string()));
        assert_eq!(res.repos[1].stages, vec!["master"]);
        assert!(!res.repos[2].present);
        assert!(res.warnings.iter().any(|w| w.contains("c is listed")));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn trace_finds_ticket_branches_commits_and_stages() {
        let root = fixture(true);
        let res = repos_for_paths("P", &paths(&root, &["a", "b"]), "dev", "master");
        let trace = trace_repos("PLA-1234ABCD", &res.repos);
        assert_eq!(trace.scanned_repos, 2, "missing repo c is not scanned");
        assert_eq!(trace.repos.len(), 1, "only repo a mentions the ticket");
        let a = &trace.repos[0];
        assert!(a.branches.iter().any(|b| b == "feat/PLA-1234ABCD-thing"));
        assert!(a.commits.iter().any(|c| c.subject.contains("[PLA-1234ABCD]")));
        let dev = a.stages.iter().find(|s| s.stage == "dev").unwrap();
        let master = a.stages.iter().find(|s| s.stage == "master").unwrap();
        assert!(dev.present && dev.commit_count >= 1);
        assert!(!master.present);
        assert_eq!(dev.git_ref.as_deref(), Some("dev"), "no origin, so the local branch is used");
        assert!(trace_repos("pla-1234abcd", &res.repos).repos.len() == 1, "ticket match is case-insensitive");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn without_manifest_uses_git_project_paths_and_existing_stages() {
        let root = fixture(false);
        let mut p = paths(&root, &["a", "a-wt"]);
        p.push(root.join("not-a-repo").to_string_lossy().to_string());
        let res = repos_for_paths("P", &p, "dev", "main,master,prod");
        assert!(res.manifest_path.is_none());
        assert_eq!(res.repos.len(), 1);
        assert_eq!(res.repos[0].source, "project-path");
        assert_eq!(res.repos[0].stages, vec!["dev", "master"], "main/prod do not exist in this repo");
        assert!(res.warnings.iter().any(|w| w.contains("not-a-repo")));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn extract_ticket_ids_needs_prefix_and_8_hex_digits() {
        let p = vec!["PLA".to_string(), "JEF".to_string()];
        let ids = extract_ticket_ids("feat: [PLA-1234abcd] x\nRef: jef-00FF00FF\nPLA-1234ABCD again XPLA-AAAAAAAA PLA-12345 PLA-1234ABCDE", &p);
        assert_eq!(ids, vec!["PLA-1234ABCD", "JEF-00FF00FF"]);
        assert!(extract_ticket_ids("feat/PLA-DEADBEEF-checkout", &p) == vec!["PLA-DEADBEEF"]);
    }

    #[test]
    fn matrix_aggregates_stages_across_repos_and_flags_partial() {
        let root = fixture(true);
        commit(&root.join("b"), "b2.txt", "feat(b): [PLA-1234ABCD] b side");
        commit(&root.join("b"), "b3.txt", "chore: [JEF-00000001] other project ticket");
        let res = repos_for_paths("P", &paths(&root, &["a", "b"]), "dev", "master");
        let m = matrix_for_repos("P", &res.repos, &["PLA".to_string()], &[]);
        assert_eq!(m.stages, vec!["dev", "master"]);
        assert_eq!(m.scanned_repos, 2);
        assert_eq!(m.rows.len(), 1, "JEF prefix is not scanned");
        let row = &m.rows[0];
        assert_eq!(row.task_id, "PLA-1234ABCD");
        assert_eq!(row.branch_in, vec!["a"]);
        assert!(!row.last_seen.is_empty());
        let dev = &row.cells[0];
        assert_eq!((dev.present_in.clone(), dev.expected_in.clone()), (vec!["a".to_string()], vec!["a".to_string()]), "b has no dev stage");
        let master = &row.cells[1];
        assert_eq!(master.present_in, vec!["b"]);
        assert_eq!(master.expected_in, vec!["a", "b"], "a is missing from master: half-promoted");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn graph_walks_stage_and_ticket_branches_with_parents_and_tickets() {
        let root = fixture(true);
        let a = root.join("a");
        g(&a, &["branch", "scratch", "master"]);
        g(&a, &["checkout", "-q", "scratch"]);
        commit(&a, "s.txt", "wip: unrelated scratch work");
        g(&a, &["checkout", "-q", "master"]);
        let res = repos_for_paths("P", &paths(&root, &["a"]), "dev", "master");
        let repo = &res.repos[0];
        let pre = vec!["PLA".to_string()];
        let gr = graph_for_repo("P", repo, &pre, 100, false);
        assert_eq!(gr.stages.iter().map(|s| s.stage.as_str()).collect::<Vec<_>>(), vec!["dev", "master"]);
        assert_eq!(gr.refs_walked, 3, "dev, master and the ticket branch; not scratch or wt");
        assert!(!gr.commits.iter().any(|c| c.subject.contains("scratch")));
        let merge = gr.commits.iter().find(|c| c.subject.starts_with("Merge")).expect("merge commit");
        assert_eq!(merge.parents.len(), 2);
        assert!(merge.refs.iter().any(|r| r == "dev"));
        assert_eq!(merge.tickets, vec!["PLA-1234ABCD"], "ID taken from the merge subject");
        let feat = gr.commits.iter().find(|c| c.subject.contains("add thing")).unwrap();
        assert!(feat.refs.iter().any(|r| r == "feat/PLA-1234ABCD-thing"));
        assert_eq!(gr.commits.first().map(|c| c.hash.clone()), Some(merge.hash.clone()), "topo order, newest first");
        assert!(!gr.truncated);
        let all = graph_for_repo("P", repo, &pre, 100, true);
        assert!(all.commits.iter().any(|c| c.subject.contains("scratch")), "all_branches walks every branch");
        let cut = graph_for_repo("P", repo, &pre, 2, false);
        assert_eq!(cut.commits.len(), 2);
        assert!(cut.truncated);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn matrix_adds_deployment_columns_after_branch_stages() {
        let root = fixture(true);
        let res = repos_for_paths("P", &paths(&root, &["a", "b"]), "dev", "master");
        let dev_tip = git_out(&root.join("a"), &["rev-parse", "dev"]).unwrap();
        let dep = |repo: &str, env: &str, sha: &str| db::Deployment {
            id: "D".into(), project_id: "P".into(), repo: repo.into(), environment: env.into(), commit_sha: sha.into(),
            deployed_at: "2026-12-07T00:00:00Z".into(), source: "manual".into(), external_id: String::new(),
            actor: String::new(), url: String::new(), note: String::new(), created_at: String::new(),
        };
        let deps = vec![dep("a", "prod", &dev_tip), dep("a", "staging", &dev_tip), dep("b", "prod", "0123456789abcdef0123456789abcdef01234567")];
        let m = matrix_for_repos("P", &res.repos, &["PLA".to_string()], &deps);
        assert_eq!(m.stages, vec!["dev", "master", "staging", "prod"], "environments after branches, prod last");
        assert_eq!(m.environments, vec!["staging", "prod"]);
        let row = m.rows.iter().find(|r| r.task_id == "PLA-1234ABCD").unwrap();
        let prod = row.cells.iter().find(|c| c.stage == "prod").unwrap();
        assert_eq!((prod.present_in.clone(), prod.expected_in.clone()), (vec!["a".to_string()], vec!["a".to_string()]), "a deployed its dev tip");
        let master = row.cells.iter().find(|c| c.stage == "master").unwrap();
        assert!(master.present_in.is_empty(), "deployed before reaching master is still visible per column");
        assert!(m.warnings.iter().any(|w| w.contains("b: deployed prod commit 01234567")), "unknown SHA is reported");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn non_json_manifest_is_reported_not_fatal() {
        let root = fixture(false);
        fs::write(root.join("yaml.repos"), "repositories:\n  a:\n    type: git\n").unwrap();
        let res = repos_for_paths("P", &paths(&root, &["a"]), "dev", "master");
        assert!(res.warnings.iter().any(|w| w.contains("not in JSON form")));
        assert_eq!(res.repos.len(), 1, "falls back to project paths");
        let _ = fs::remove_dir_all(&root);
    }
}
