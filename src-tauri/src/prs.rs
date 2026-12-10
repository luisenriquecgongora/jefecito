//! Pull requests and CI checks per ticket, for the branch chip on board cards.
//!
//! For every GitHub repo of a board, the 50 most recently updated pull requests are read through
//! the `gh` CLI (the user's own login, like `deploy::sync_github`): number, state, draft, branch,
//! title and the combined state of the head commit's checks. A ticket's PR is the one whose branch
//! is the ticket's `branch`, or whose branch or title contains the ticket id; open PRs win over
//! closed ones, then the most recently updated. Results are cached for two minutes per board so
//! the cards can poll without calling GitHub each time.

use crate::db::{self, Task};
use crate::deploy::github_slug;
use crate::workspace;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PullRequest {
    pub repo: String,
    pub number: i64,
    pub title: String,
    /// OPEN, MERGED or CLOSED.
    pub state: String,
    pub draft: bool,
    pub url: String,
    pub branch: String,
    /// SUCCESS, FAILURE, ERROR, PENDING or EXPECTED; None when the commit has no checks.
    pub checks: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct TicketPrs {
    /// Ticket id -> its pull request.
    pub by_task: HashMap<String, PullRequest>,
    /// Repos that could not be read (no gh, not logged in, not on GitHub...).
    pub warnings: Vec<String>,
}

const QUERY: &str = "query($owner:String!,$name:String!){repository(owner:$owner,name:$name){pullRequests(last:50,orderBy:{field:UPDATED_AT,direction:ASC}){nodes{number title state isDraft url headRefName updatedAt commits(last:1){nodes{commit{statusCheckRollup{state}}}}}}}}";

/// Pull requests from one `gh api graphql` answer.
pub fn parse_prs(repo: &str, response: &Value) -> Vec<PullRequest> {
    let Some(nodes) = response.pointer("/data/repository/pullRequests/nodes").and_then(Value::as_array) else { return vec![] };
    nodes
        .iter()
        .filter_map(|n| {
            Some(PullRequest {
                repo: repo.to_string(),
                number: n.get("number")?.as_i64()?,
                title: n.get("title").and_then(Value::as_str).unwrap_or("").to_string(),
                state: n.get("state").and_then(Value::as_str).unwrap_or("OPEN").to_string(),
                draft: n.get("isDraft").and_then(Value::as_bool).unwrap_or(false),
                url: n.get("url").and_then(Value::as_str).unwrap_or("").to_string(),
                branch: n.get("headRefName").and_then(Value::as_str).unwrap_or("").to_string(),
                checks: n.pointer("/commits/nodes/0/commit/statusCheckRollup/state").and_then(Value::as_str).map(str::to_string),
                updated_at: n.get("updatedAt").and_then(Value::as_str).unwrap_or("").to_string(),
            })
        })
        .collect()
}

/// The pull request of each ticket (see the module docs for the rules).
pub fn match_tickets(tasks: &[Task], prs: &[PullRequest]) -> HashMap<String, PullRequest> {
    let mut out = HashMap::new();
    for t in tasks {
        let id = t.id.to_lowercase();
        let branch = t.branch.trim();
        let best = prs
            .iter()
            .filter(|p| {
                (!branch.is_empty() && p.branch == branch) || p.branch.to_lowercase().contains(&id) || p.title.to_lowercase().contains(&id)
            })
            .max_by(|a, b| (a.state == "OPEN", &a.updated_at).cmp(&(b.state == "OPEN", &b.updated_at)));
        if let Some(p) = best {
            out.insert(t.id.clone(), p.clone());
        }
    }
    out
}

fn gh_prs(owner: &str, name: &str) -> Result<Value, String> {
    let mut cmd = std::process::Command::new("gh");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let out = cmd
        .args(["api", "graphql", "-f", &format!("query={QUERY}"), "-F", &format!("owner={owner}"), "-F", &format!("name={name}")])
        .output()
        .map_err(|e| format!("GitHub CLI (gh) not available: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format!("gh failed for {owner}/{name}: {}", err.lines().next().unwrap_or("unknown error")));
    }
    serde_json::from_slice(&out.stdout).map_err(|e| format!("unexpected gh output for {owner}/{name}: {e}"))
}

const TTL: Duration = Duration::from_secs(120);

fn cache() -> &'static Mutex<HashMap<String, (Instant, Vec<PullRequest>, Vec<String>)>> {
    static C: OnceLock<Mutex<HashMap<String, (Instant, Vec<PullRequest>, Vec<String>)>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Pull requests of the board's tickets; GitHub is asked at most every two minutes per board.
pub fn ticket_prs(project_id: &str, force: bool) -> Result<TicketPrs, String> {
    let cached = cache().lock().ok().and_then(|c| c.get(project_id).filter(|(at, _, _)| !force && at.elapsed() < TTL).map(|(_, p, w)| (p.clone(), w.clone())));
    let (prs, warnings) = match cached {
        Some(v) => v,
        None => {
            let repos = workspace::project_repos(project_id)?;
            let targets: Vec<(String, (String, String))> =
                repos.repos.iter().filter(|r| r.present).filter_map(|r| github_slug(&r.url).map(|s| (r.name.clone(), s))).collect();
            let results: Vec<(String, Result<Value, String>)> = std::thread::scope(|s| {
                let handles: Vec<_> = targets.iter().map(|(repo, (o, n))| s.spawn(move || (repo.clone(), gh_prs(o, n)))).collect();
                handles.into_iter().filter_map(|h| h.join().ok()).collect()
            });
            let (mut prs, mut warnings) = (vec![], vec![]);
            for (repo, res) in results {
                match res {
                    Ok(v) => prs.extend(parse_prs(&repo, &v)),
                    Err(e) => warnings.push(e),
                }
            }
            if let Ok(mut c) = cache().lock() {
                c.insert(project_id.to_string(), (Instant::now(), prs.clone(), warnings.clone()));
            }
            (prs, warnings)
        }
    };
    let tasks = db::list_tasks(None, None, None, Some(project_id.to_string())).map_err(|e| e.to_string())?;
    Ok(TicketPrs { by_task: match_tickets(&tasks, &prs), warnings })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn pr(number: i64, branch: &str, title: &str, state: &str, updated: &str) -> PullRequest {
        PullRequest { repo: "r".into(), number, title: title.into(), state: state.into(), draft: false, url: String::new(), branch: branch.into(), checks: None, updated_at: updated.into() }
    }

    #[test]
    fn reads_prs_and_their_checks() {
        let v = json!({"data":{"repository":{"pullRequests":{"nodes":[
            {"number":56,"title":"feat: x","state":"OPEN","isDraft":false,"url":"u","headRefName":"feat/x","updatedAt":"2026-12-10","commits":{"nodes":[{"commit":{"statusCheckRollup":{"state":"FAILURE"}}}]}},
            {"number":55,"title":"y","state":"MERGED","isDraft":true,"url":"u2","headRefName":"feat/y","updatedAt":"2026-12-09","commits":{"nodes":[{"commit":{"statusCheckRollup":null}}]}}
        ]}}}});
        let prs = parse_prs("jefecito", &v);
        assert_eq!(prs.len(), 2);
        assert_eq!((prs[0].number, prs[0].checks.as_deref(), prs[0].branch.as_str()), (56, Some("FAILURE"), "feat/x"));
        assert_eq!((prs[1].draft, prs[1].checks.as_deref()), (true, None));
        assert!(parse_prs("r", &json!({"errors":[]})).is_empty());
    }

    #[test]
    fn tickets_match_by_branch_or_id_and_open_wins() {
        let mut a: Task = serde_json::from_value(json!({"id":"JEF-AAAA1111","title":"a","description":"","status":"ready","priority":"normal","kind":"task","repoPath":"","branch":"feat/thing","owner":"","sourceHarness":"","sessionId":"","acceptance":"","notes":"","claimedBy":"","leaseExpiresAt":null,"createdAt":"","updatedAt":"","startedAt":null,"completedAt":null,"projectId":"P","parentId":null,"position":0})).unwrap();
        let mut b = a.clone();
        b.id = "PLA-E82C1995".into();
        b.branch = String::new();
        let c = { let mut c = a.clone(); c.id = "JEF-NONE0000".into(); c.branch = "other".into(); c };
        a.branch = "feat/thing".into();
        let prs = vec![
            pr(1, "feat/thing", "old", "MERGED", "2026-12-01"),
            pr(2, "feat/thing", "new", "OPEN", "2026-11-01"),
            pr(3, "feat/PLA-E82C1995-forecast", "x", "CLOSED", "2026-12-02"),
        ];
        let m = match_tickets(&[a, b, c], &prs);
        assert_eq!(m["JEF-AAAA1111"].number, 2, "an open PR beats a newer merged one");
        assert_eq!(m["PLA-E82C1995"].number, 3, "the ticket id in the branch name");
        assert!(!m.contains_key("JEF-NONE0000"));
    }
}
