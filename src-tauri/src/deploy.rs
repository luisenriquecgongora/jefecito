//! Deployments: which commit is live in which environment (e.g. prod), per repo.
//!
//! Three sources feed the same `deployments` table:
//! 1. GitHub sync: hosting integrations (Vercel, Render, ...) record GitHub
//!    Deployments; `sync_github` reads them through the `gh` CLI (the user's
//!    own login) and keeps the successful ones.
//! 2. API: a local build/deploy script posts to `/api/deployments`.
//! 3. Manual: "Mark deployed" in the UI or `jefecito deploy mark`.
//!
//! GitHub environment names are mapped to Jefecito environments by the manifest
//! (`workspace.repos.<repo>.deployEnvironments: {"prod": ["master - api", "Production*"]}`),
//! else by name: anything containing "production" (or exactly "prod") is prod;
//! previews and other names are ignored.

use crate::db::{self, Deployment, DeploymentInput};
use crate::workspace::{self, WorkspaceRepo};
use serde::Serialize;
use serde_json::Value;
use std::path::Path;

#[derive(Debug, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    pub project_id: String,
    /// Repos whose GitHub deployments were read.
    pub checked: Vec<String>,
    /// New deployment records stored.
    pub added: usize,
    /// GitHub deployments seen, mapped to an environment and successful.
    pub matched: usize,
    pub warnings: Vec<String>,
}

/// `owner/name` from a GitHub remote URL (ssh or https).
pub fn github_slug(url: &str) -> Option<(String, String)> {
    let u = url.trim();
    let rest = u
        .strip_prefix("git@github.com:")
        .or_else(|| u.strip_prefix("ssh://git@github.com/"))
        .or_else(|| u.strip_prefix("https://github.com/"))
        .or_else(|| u.strip_prefix("http://github.com/"))?;
    let rest = rest.trim_end_matches('/').trim_end_matches(".git");
    let mut parts = rest.splitn(2, '/');
    let owner = parts.next().filter(|s| !s.is_empty())?;
    let name = parts.next().filter(|s| !s.is_empty() && !s.contains('/'))?;
    Some((owner.to_string(), name.to_string()))
}

fn glob_match(pattern: &str, text: &str) -> bool {
    let (p, t) = (pattern.to_lowercase(), text.to_lowercase());
    match (p.strip_prefix('*'), p.strip_suffix('*')) {
        (Some(_), Some(_)) if p.len() >= 2 => t.contains(&p[1..p.len() - 1]),
        (Some(suffix), _) => t.ends_with(suffix),
        (_, Some(prefix)) => t.starts_with(prefix),
        _ => p == t,
    }
}

/// Map a GitHub environment name to a Jefecito environment, or None to ignore it.
pub fn map_environment(github_env: &str, rules: &[(String, Vec<String>)]) -> Option<String> {
    if !rules.is_empty() {
        return rules.iter().find(|(_, pats)| pats.iter().any(|p| glob_match(p, github_env))).map(|(env, _)| db::normalize_environment(env));
    }
    let e = github_env.trim().to_lowercase();
    if e.contains("preview") {
        return None;
    }
    (e == "prod" || e.contains("production")).then(|| "prod".to_string())
}

/// `deployEnvironments` for one repo from the manifest, as (environment, patterns).
pub fn manifest_rules(manifest: Option<&str>, repo: &str) -> Vec<(String, Vec<String>)> {
    let Some(text) = manifest.and_then(|m| std::fs::read_to_string(m).ok()) else { return vec![] };
    let Ok(v) = serde_json::from_str::<Value>(&text) else { return vec![] };
    let Some(map) = v.pointer(&format!("/workspace/repos/{repo}/deployEnvironments")).and_then(Value::as_object) else { return vec![] };
    map.iter()
        .map(|(env, pats)| {
            let pats = match pats {
                Value::String(s) => vec![s.clone()],
                Value::Array(a) => a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect(),
                _ => vec![],
            };
            (env.clone(), pats)
        })
        .collect()
}

/// Successful GitHub deployments from a GraphQL response, mapped to environments.
/// INACTIVE counts as successful: GitHub marks a deployment inactive when a newer
/// one to the same environment succeeds.
pub fn parse_github_deployments(project_id: &str, repo: &str, slug: &str, response: &Value, rules: &[(String, Vec<String>)]) -> Vec<DeploymentInput> {
    let nodes = response.pointer("/data/repository/deployments/nodes").and_then(Value::as_array).cloned().unwrap_or_default();
    nodes
        .iter()
        .filter_map(|n| {
            let state = n.pointer("/latestStatus/state").and_then(Value::as_str).unwrap_or("");
            if state != "SUCCESS" && state != "INACTIVE" {
                return None;
            }
            let gh_env = n.get("environment").and_then(Value::as_str).unwrap_or("");
            let env = map_environment(gh_env, rules)?;
            let sha = n.get("commitOid").and_then(Value::as_str)?.to_string();
            Some(DeploymentInput {
                project_id: project_id.to_string(),
                repo: repo.to_string(),
                environment: Some(env),
                commit_sha: sha,
                deployed_at: n.get("createdAt").and_then(Value::as_str).map(str::to_string),
                source: Some("github".into()),
                external_id: Some(format!("{slug}#{}", n.get("databaseId").and_then(Value::as_i64).unwrap_or_default())),
                actor: n.pointer("/creator/login").and_then(Value::as_str).map(str::to_string),
                url: n.pointer("/latestStatus/environmentUrl").and_then(Value::as_str).map(str::to_string),
                note: Some(format!("GitHub environment: {gh_env}")),
            })
        })
        .collect()
}

const DEPLOYMENTS_QUERY: &str = "query($owner:String!,$name:String!){repository(owner:$owner,name:$name){deployments(last:100,orderBy:{field:CREATED_AT,direction:ASC}){nodes{databaseId environment commitOid createdAt creator{login} latestStatus{state environmentUrl}}}}}";

fn gh_deployments(owner: &str, name: &str) -> Result<Value, String> {
    let mut cmd = std::process::Command::new("gh");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let out = cmd
        .args(["api", "graphql", "-f", &format!("query={DEPLOYMENTS_QUERY}"), "-F", &format!("owner={owner}"), "-F", &format!("name={name}")])
        .output()
        .map_err(|e| format!("GitHub CLI (gh) not available: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format!("gh failed for {owner}/{name}: {}", err.lines().next().unwrap_or("unknown error")));
    }
    serde_json::from_slice(&out.stdout).map_err(|e| format!("unexpected gh output for {owner}/{name}: {e}"))
}

/// Read GitHub Deployments for every repo of the project and store new successful ones.
pub fn sync_github(project_id: &str) -> Result<SyncReport, String> {
    let repos = workspace::project_repos(project_id)?;
    let mut report = SyncReport { project_id: project_id.to_string(), ..Default::default() };
    let targets: Vec<(&WorkspaceRepo, (String, String))> =
        repos.repos.iter().filter(|r| r.present).filter_map(|r| github_slug(&r.url).map(|s| (r, s))).collect();
    let results: Vec<(String, String, Result<Value, String>)> = std::thread::scope(|s| {
        let handles: Vec<_> = targets
            .iter()
            .map(|(r, (o, n))| s.spawn(move || (r.name.clone(), format!("{o}/{n}"), gh_deployments(o, n))))
            .collect();
        handles.into_iter().filter_map(|h| h.join().ok()).collect()
    });
    for (repo, slug, res) in results {
        match res {
            Ok(v) => {
                report.checked.push(repo.clone());
                let rules = manifest_rules(repos.manifest_path.as_deref(), &repo);
                for input in parse_github_deployments(project_id, &repo, &slug, &v, &rules) {
                    report.matched += 1;
                    match db::record_deployment(input) {
                        Ok(Some(_)) => report.added += 1,
                        Ok(None) => {}
                        Err(e) => report.warnings.push(format!("{repo}: {e}")),
                    }
                }
            }
            Err(e) => report.warnings.push(e),
        }
    }
    report.checked.sort();
    Ok(report)
}

/// Record a deployment by ref or SHA ("HEAD", "origin/master", "a1b2c3d"), resolved in the repo.
pub fn mark_deployed(project_id: &str, repo: &str, environment: &str, rev: &str, source: &str, actor: &str, note: &str) -> Result<Deployment, String> {
    let repos = workspace::project_repos(project_id)?;
    let Some(r) = repos.repos.iter().find(|r| r.name == repo && r.present) else {
        return Err(format!("repo {repo} is not a cloned repo of project {project_id}"));
    };
    let rev = if rev.trim().is_empty() { "HEAD" } else { rev.trim() };
    let sha = [rev.to_string(), format!("origin/{rev}")]
        .iter()
        .find_map(|cand| {
            let out = db::git_cmd(&Path::new(&r.path).to_path_buf()).args(["rev-parse", "-q", "--verify", &format!("{cand}^{{commit}}")]).output().ok()?;
            out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
        })
        .ok_or_else(|| format!("{rev} is not a commit in {repo}"))?;
    db::record_deployment(DeploymentInput {
        project_id: project_id.to_string(),
        repo: repo.to_string(),
        environment: Some(environment.to_string()),
        commit_sha: sha,
        deployed_at: None,
        source: Some(source.to_string()),
        external_id: None,
        actor: Some(actor.to_string()),
        url: None,
        note: Some(note.to_string()),
    })
    .map_err(|e| e.to_string())?
    .ok_or_else(|| "deployment was not stored".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn github_slug_parses_ssh_and_https() {
        assert_eq!(github_slug("git@github.com:o/r.git"), Some(("o".into(), "r".into())));
        assert_eq!(github_slug("https://github.com/o/r"), Some(("o".into(), "r".into())));
        assert_eq!(github_slug("ssh://git@github.com/o/r.git/"), Some(("o".into(), "r".into())));
        assert_eq!(github_slug("git@gitlab.com:o/r.git"), None);
        assert_eq!(github_slug("https://github.com/o"), None);
    }

    #[test]
    fn environment_mapping_uses_rules_or_production_names() {
        assert_eq!(map_environment("Production – academy", &[]), Some("prod".into()));
        assert_eq!(map_environment("production", &[]), Some("prod".into()));
        assert_eq!(map_environment("Preview – academy", &[]), None);
        assert_eq!(map_environment("master - plaato-agents", &[]), None, "unknown names need a rule");
        let rules = vec![("prod".to_string(), vec!["master - *".to_string()]), ("Staging".to_string(), vec!["dev*".to_string()])];
        assert_eq!(map_environment("master - plaato-agents", &rules), Some("prod".into()));
        assert_eq!(map_environment("Dev - plaato-agents", &rules), Some("staging".into()));
        assert_eq!(map_environment("Production – x", &rules), None, "rules replace the default");
        assert!(glob_match("*academy*", "Production – academy site"));
    }

    #[test]
    fn parse_keeps_successful_mapped_deployments() {
        let resp = json!({"data":{"repository":{"deployments":{"nodes":[
            {"databaseId":1,"environment":"Production – academy","commitOid":"aaaaaaaa11111111","createdAt":"2026-12-01T00:00:00Z","creator":{"login":"vercel[bot]"},"latestStatus":{"state":"INACTIVE","environmentUrl":"https://a"}},
            {"databaseId":2,"environment":"Production – academy","commitOid":"bbbbbbbb22222222","createdAt":"2026-12-02T00:00:00Z","creator":{"login":"vercel[bot]"},"latestStatus":{"state":"SUCCESS","environmentUrl":"https://b"}},
            {"databaseId":3,"environment":"Production – academy","commitOid":"cccccccc33333333","createdAt":"2026-12-03T00:00:00Z","creator":{"login":"vercel[bot]"},"latestStatus":{"state":"FAILURE"}},
            {"databaseId":4,"environment":"Preview – academy","commitOid":"dddddddd44444444","createdAt":"2026-12-03T00:00:00Z","creator":{"login":"vercel[bot]"},"latestStatus":{"state":"SUCCESS"}},
            {"databaseId":5,"environment":"Production – academy","commitOid":"eeeeeeee55555555","createdAt":"2026-12-04T00:00:00Z","creator":null,"latestStatus":null}
        ]}}}});
        let got = parse_github_deployments("P", "web", "o/web", &resp, &[]);
        assert_eq!(got.iter().map(|d| d.commit_sha.as_str()).collect::<Vec<_>>(), vec!["aaaaaaaa11111111", "bbbbbbbb22222222"]);
        assert_eq!(got[1].external_id.as_deref(), Some("o/web#2"));
        assert_eq!(got[1].environment.as_deref(), Some("prod"));
        assert_eq!(got[1].url.as_deref(), Some("https://b"));
        assert_eq!(got[1].actor.as_deref(), Some("vercel[bot]"));
    }

    #[test]
    fn manifest_rules_accept_string_or_list() {
        let dir = std::env::temp_dir().join(format!("jefecito_deploy_{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        let m = dir.join("w.repos");
        std::fs::write(&m, r#"{"repositories":{},"workspace":{"repos":{"api":{"deployEnvironments":{"prod":"master - api","staging":["dev - api","qa*"]}}}}}"#).unwrap();
        let mut rules = manifest_rules(m.to_str(), "api");
        rules.sort();
        assert_eq!(rules, vec![("prod".to_string(), vec!["master - api".to_string()]), ("staging".to_string(), vec!["dev - api".to_string(), "qa*".to_string()])]);
        assert!(manifest_rules(m.to_str(), "other").is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
