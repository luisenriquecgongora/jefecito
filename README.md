# Jefecito

Local-first dev command board for parallel AI harness workflows (Claude, Opencode, Codex, Antigravity). UI and CLI share the same SQLite DB.

## Layout
- `src-tauri/` - Tauri v2 + Rust + SQLite (`rusqlite`, bundled)
- `src/` - React + Vite UI
- `cli/jefecito.py` - harness-agnostic CLI

## Data
- Canonical DB: `~/.jefecito/jefecito.db`
- Override with `JEFECITO_DB=/path/to/db`

## Run
```powershell
cd jefecito
npm install
npm run tauri dev
```

## Build
```powershell
cd jefecito
npm install
npm run build:app
# or directly run the automated script:
.\Build-Jefecito.cmd
```

## CLI
```powershell
python cli/jefecito.py add "Refactor auth" --repo C:\path\repo --priority high --status ready
python cli/jefecito.py list --status ready --format json
python cli/jefecito.py next --repo C:\path\repo --format json
python cli/jefecito.py claim JEF-ABC123 --actor codex --harness opencode --session s1
python cli/jefecito.py shot add JEF-ABC123 after.png --after --caption "New header"
python cli/jefecito.py start JEF-ABC123 --actor codex --harness opencode
python cli/jefecito.py done JEF-ABC123 --actor codex --harness opencode --note "tests pass"
python cli/jefecito.py stats
python cli/jefecito.py trace JEF-5E6F7A8B            # repos, branches, commits and stages for a ticket (app running)
python cli/jefecito.py project repos PRJ-1A2B3C4D    # repos in a project, from its *.repos manifest (app running)
python cli/jefecito.py project matrix PRJ-1A2B3C4D   # ticket x stage across the project's repos (app running)
python cli/jefecito.py project graph PRJ-1A2B3C4D --repo api   # commit history with ticket IDs (app running)
python cli/jefecito.py deploy mark PRJ-1A2B3C4D --repo api --env prod --rev HEAD --note "v1.4 exe"   # record a deploy
python cli/jefecito.py deploy sync PRJ-1A2B3C4D      # import GitHub Deployments (Vercel, Render...) via gh (app running)
python cli/jefecito.py deploy list PRJ-1A2B3C4D
python cli/jefecito.py add "API endpoints" --parent JEF-1A2B3C4D   # child ticket of an epic
python cli/jefecito.py move JEF-9C8D7E6F --parent JEF-1A2B3C4D      # attach (or --parent none to detach)
python cli/jefecito.py tree JEF-1A2B3C4D                             # epic with children and done/total
python cli/jefecito.py next --epic JEF-1A2B3C4D --format json        # next leaf ticket inside one epic
```

## Plans
Each ticket has a **Plan** tab: one Markdown document (proposal, analysis, design) rendered in the task detail panel. Tables, lists, code and http(s) links are supported; raw HTML is always escaped. Edit it in the UI, or attach one from a terminal:
```powershell
python cli/jefecito.py plan JEF-ABC123 --file plan.md     # replace the plan with a file ('-' reads stdin)
python cli/jefecito.py plan JEF-ABC123 --set "# Plan"      # replace with inline text
python cli/jefecito.py plan JEF-ABC123 --raw               # print the plan's Markdown
python cli/jefecito.py plan JEF-ABC123 --clear
python cli/jefecito.py plan JEF-ABC123 --file plan.md --amend --reason "fix step 3"        # Amend 1.1, 1.2...
python cli/jefecito.py plan JEF-ABC123 --file plan.md --new-version --reason "new approach" # Plan 2, Plan 3...
python cli/jefecito.py plan JEF-ABC123 --versions          # list versions and amendments with their reasons
```
**Versions.** Every save is kept, so the plan's history is never lost. The Plan tab shows one subtab per plan (Plan 1, Plan 2...) with its amendments (Amend 1.1, 1.2...) as chips, each with its reason, author and time; **± Changes** shows the lines it added and removed against the version before. Without `--amend` or `--new-version` the save decides by itself: if more than half the lines changed it is a new plan, otherwise an amendment. Saving the same text again, or clearing the plan, adds no version. Plans saved before versions existed show as Plan 1.

Stored in `task_plans` (the current text, one row per ticket) and `task_plan_versions` (every version); local API: `GET/POST /api/tasks/<id>/plan` with `{"content": "...", "reason": "...", "mode": "auto|amend|new"}`, `GET /api/tasks/<id>/plan/versions`, `GET /api/plan-versions/<versionId>`.

## Epics
Any ticket can have children (`parentId`), up to 3 levels: epic › task › subtask. Parent and child must be in the same project, and cycles are rejected; the rules live in `db.rs` (and are mirrored in the CLI's direct-DB path). Progress is calculated from the children's statuses (cancelled ones don't count), never stored. `next` never returns an epic or a ticket with children, so agents work on leaves, in parallel; `next --epic` limits the queue to one epic. Deleting an epic, or moving a ticket to another project, detaches children instead of deleting them. In the app: the ticket's **Details** tab has an Epic section (kind, parent, children, "+ Child"), cards show progress and `↳ parent`, and the **Graph** view groups children under their epic, which is ● in a stage only when every child is.

## Workspaces with many repos
If a project path (or its parent folder) contains a vcstool-style `*.repos` manifest in JSON form, Jefecito reads the project's repos and their branch stages from it. Otherwise it uses the project paths that are git repos. Worktrees are grouped with their repo. The task's **Git & Log** tab shows an **Across repos** section that finds the ticket by its ID in branch names and commit messages, and flags a ticket that reached a stage in one repo but not another.

The **Graph** button (next to Board and List) shows the **promotion matrix**: one row per ticket ID found in the project's repos, one column per stage branch. ● means the ticket is in that stage in every repo that touches it, ◐ only in some (half-promoted, e.g. the API is on master but the frontend is still on dev), ○ not yet. The branch column marks tickets with their own branch. Stage refs prefer `origin/<stage>`, so fetch first for fresh results.

The Graph view's second mode, **Commit graph**, draws one repo's history like `git log --graph` (SVG lanes, no extra library). By default it walks the stage branches plus branches named after a ticket; **All branches** walks every branch. Stage branches are colored, ticket branches are purple, and each commit shows its ticket IDs as chips that open the ticket. Picking a ticket, or an epic (which includes its children), dims everything else.

## Deployments (prod column)
Jefecito records which commit is live per repo and environment, from three sources into one table:
- **GitHub sync** (🚀 Sync deployments, or `deploy sync`): reads GitHub Deployments, which Vercel and Render create automatically, through your `gh` login. Environments whose name contains "production" count as `prod`; previews are ignored. Other names are mapped in the manifest, e.g. `"deployEnvironments": {"prod": ["master - my-service"]}` under `workspace.repos.<repo>`.
- **Scripts**: a deploy or build script calls `jefecito deploy mark ... --source api` or `POST /api/projects/{id}/deployments` with `{repo, environment, rev}`. This works for local builds (EXE, Electron) that no hosting service reports.
- **By hand**: the 🚀 button on a commit in the Commit graph.

The promotion matrix then shows a 🚀 column per environment after the branch stages: a ticket is in prod in a repo when the latest deployed commit contains it. In the Commit graph, deployed commits carry a 🚀 badge (bold = live now).

## Agent convention
Ask any harness: "use `jefecito next --repo <path> --format json`, then `claim/start`, then `done` with note". For a big ticket, ask it to split the work into children (`add --parent <epic>`) and then work through `next --epic <epic>`.
