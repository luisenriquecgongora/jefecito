//! Workspace awareness: which git repos make up a project, and where a ticket's
//! work lives across them.
//!
//! Source of truth, in order:
//! 1. A vcstool-style `*.repos` manifest (JSON form) found in a project path or
//!    its parent folder, e.g. `takient/plaatoos.repos`.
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
    fn non_json_manifest_is_reported_not_fatal() {
        let root = fixture(false);
        fs::write(root.join("yaml.repos"), "repositories:\n  a:\n    type: git\n").unwrap();
        let res = repos_for_paths("P", &paths(&root, &["a"]), "dev", "master");
        assert!(res.warnings.iter().any(|w| w.contains("not in JSON form")));
        assert_eq!(res.repos.len(), 1, "falls back to project paths");
        let _ = fs::remove_dir_all(&root);
    }
}
