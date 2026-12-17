//! Agent skills a board's agents can use, for the university outside the office: one classroom
//! per skill. Skills are folders with a `SKILL.md`, found in each project folder's
//! `.agents/skills/` and `.claude/skills/`, and in the user's own `~/.claude/skills/`.

use serde::Serialize;
use std::collections::BTreeMap;
use std::path::Path;

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Skill {
    pub name: String,
    /// First line of the description in the SKILL.md front matter ("" if none).
    pub description: String,
    /// "project" (in a board folder) or "user" (~/.claude/skills).
    pub source: String,
}

/// `name:` and `description:` from a SKILL.md front matter block.
pub fn front_matter(text: &str) -> (Option<String>, String) {
    let mut name = None;
    let mut description = String::new();
    let mut lines = text.lines();
    if lines.next().map(str::trim) != Some("---") {
        return (None, description);
    }
    for line in lines {
        let line = line.trim();
        if line == "---" {
            break;
        }
        if let Some(v) = line.strip_prefix("name:") {
            name = Some(v.trim().trim_matches('"').to_string()).filter(|s| !s.is_empty());
        } else if let Some(v) = line.strip_prefix("description:") {
            description = v.trim().trim_matches('"').to_string();
        }
    }
    (name, description)
}

fn scan(dir: &Path, source: &str, out: &mut BTreeMap<String, Skill>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let skill_md = e.path().join("SKILL.md");
        let Ok(text) = std::fs::read_to_string(&skill_md) else { continue };
        let folder = e.file_name().to_string_lossy().to_string();
        let (name, description) = front_matter(&text);
        let name = name.unwrap_or(folder);
        // A project skill wins over a user skill of the same name.
        if source == "user" && out.contains_key(&name) {
            continue;
        }
        let description = description.chars().take(160).collect();
        out.insert(name.clone(), Skill { name, description, source: source.into() });
    }
}

/// Skills under these folders plus the user's own, sorted by name, one per name.
pub fn skills_in(folders: &[String], user_home: Option<&Path>) -> Vec<Skill> {
    let mut out = BTreeMap::new();
    for f in folders {
        let base = Path::new(f);
        scan(&base.join(".agents").join("skills"), "project", &mut out);
        scan(&base.join(".claude").join("skills"), "project", &mut out);
    }
    if let Some(home) = user_home {
        scan(&home.join(".claude").join("skills"), "user", &mut out);
    }
    out.into_values().collect()
}

/// Skills a board's agents can use (its folders, then the user's own).
pub fn project_skills(project_id: &str) -> Result<Vec<Skill>, String> {
    let project = crate::db::list_projects().map_err(|e| e.to_string())?.into_iter().find(|p| p.id == project_id).ok_or("no such board")?;
    let home = dirs::home_dir();
    Ok(skills_in(&project.paths, home.as_deref()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn reads_front_matter() {
        let (n, d) = front_matter("---\nname: ux-screenshots\ndescription: \"Take before/after shots\"\n---\nbody");
        assert_eq!((n.as_deref(), d.as_str()), (Some("ux-screenshots"), "Take before/after shots"));
        assert_eq!(front_matter("no front matter").0, None);
    }

    #[test]
    fn finds_project_and_user_skills_once_each() {
        let root = std::env::temp_dir().join(format!("jef_skills_{}", uuid::Uuid::new_v4().simple()));
        let proj = root.join("proj");
        let home = root.join("home");
        for (dir, body) in [
            (proj.join(".agents/skills/deploy"), "---\nname: deploy\ndescription: Ship it\n---\n"),
            (proj.join(".claude/skills/review"), "plain text, folder name is used"),
            (home.join(".claude/skills/deploy"), "---\nname: deploy\ndescription: user copy\n---\n"),
            (home.join(".claude/skills/graphify"), "---\nname: graphify\n---\n"),
        ] {
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join("SKILL.md"), body).unwrap();
        }
        fs::create_dir_all(proj.join(".agents/skills/empty")).unwrap();
        let skills = skills_in(&[proj.to_string_lossy().to_string()], Some(&home));
        let names: Vec<(&str, &str)> = skills.iter().map(|s| (s.name.as_str(), s.source.as_str())).collect();
        assert_eq!(names, vec![("deploy", "project"), ("graphify", "user"), ("review", "project")]);
        assert_eq!(skills[0].description, "Ship it", "the project copy wins");
        let _ = fs::remove_dir_all(root);
    }
}
