//! Open security alerts per repo of a board, for the police station outside the office.
//!
//! Through the `gh` CLI (the user's own login, like `prs.rs`), each GitHub repo of the board is
//! asked for its open Dependabot alerts and open secret-scanning alerts. A repo where a kind is
//! switched off, or that the login cannot read, reports `None` for that kind (shown as unknown,
//! never as zero). Results are cached for ten minutes per board.

use crate::deploy::github_slug;
use crate::workspace;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RepoAlerts {
    pub repo: String,
    /// Open Dependabot alerts; None when off or unreadable.
    pub dependabot: Option<i64>,
    /// Open secret-scanning alerts; None when off or unreadable.
    pub secrets: Option<i64>,
}

#[derive(Debug, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct SecurityReport {
    pub repos: Vec<RepoAlerts>,
    pub warnings: Vec<String>,
}

/// Number of alerts in a `gh api` list response (a JSON array); None for anything else.
pub fn count_alerts(v: &Value) -> Option<i64> {
    v.as_array().map(|a| a.len() as i64)
}

fn gh_list(path: &str) -> Result<Value, String> {
    let mut cmd = std::process::Command::new("gh");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let out = cmd.args(["api", path]).output().map_err(|e| format!("GitHub CLI (gh) not available: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(err.lines().next().unwrap_or("unknown error").to_string());
    }
    serde_json::from_slice(&out.stdout).map_err(|e| format!("unexpected gh output: {e}"))
}

const TTL: Duration = Duration::from_secs(600);

fn cache() -> &'static Mutex<HashMap<String, (Instant, SecurityReport)>> {
    static C: OnceLock<Mutex<HashMap<String, (Instant, SecurityReport)>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Open security alerts for every GitHub repo of a board; GitHub is asked at most every ten minutes.
pub fn security_alerts(project_id: &str, force: bool) -> Result<SecurityReport, String> {
    if let Some(r) = cache().lock().ok().and_then(|c| c.get(project_id).filter(|(at, _)| !force && at.elapsed() < TTL).map(|(_, r)| r.clone())) {
        return Ok(r);
    }
    let repos = workspace::project_repos(project_id)?;
    let targets: Vec<(String, (String, String))> =
        repos.repos.iter().filter(|r| r.present).filter_map(|r| github_slug(&r.url).map(|s| (r.name.clone(), s))).collect();
    let results: Vec<(RepoAlerts, Vec<String>)> = std::thread::scope(|s| {
        let handles: Vec<_> = targets
            .iter()
            .map(|(repo, (o, n))| {
                s.spawn(move || {
                    let mut warnings = vec![];
                    let mut kind = |what: &str, path: String| match gh_list(&path) {
                        Ok(v) => count_alerts(&v),
                        Err(e) => {
                            warnings.push(format!("{repo}: {what}: {e}"));
                            None
                        }
                    };
                    let dependabot = kind("Dependabot", format!("repos/{o}/{n}/dependabot/alerts?state=open&per_page=100"));
                    let secrets = kind("secret scanning", format!("repos/{o}/{n}/secret-scanning/alerts?state=open&per_page=100"));
                    (RepoAlerts { repo: repo.clone(), dependabot, secrets }, warnings)
                })
            })
            .collect();
        handles.into_iter().filter_map(|h| h.join().ok()).collect()
    });
    let mut report = SecurityReport::default();
    for (r, w) in results {
        report.repos.push(r);
        report.warnings.extend(w);
    }
    if let Ok(mut c) = cache().lock() {
        c.insert(project_id.to_string(), (Instant::now(), report.clone()));
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn counts_alert_lists_and_ignores_errors() {
        assert_eq!(count_alerts(&json!([{"number": 1}, {"number": 2}])), Some(2));
        assert_eq!(count_alerts(&json!([])), Some(0));
        assert_eq!(count_alerts(&json!({"message": "Dependabot alerts are disabled"})), None);
    }
}
