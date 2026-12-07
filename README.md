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
python cli/jefecito.py add "Refactor auth" --repo C:\path\repo --priority P1 --status ready
python cli/jefecito.py list --status ready --format json
python cli/jefecito.py next --repo C:\path\repo --format json
python cli/jefecito.py claim JEF-ABC123 --actor codex --harness opencode --session s1
python cli/jefecito.py start JEF-ABC123 --actor codex --harness opencode
python cli/jefecito.py done JEF-ABC123 --actor codex --harness opencode --note "tests pass"
python cli/jefecito.py stats
python cli/jefecito.py trace PLA-A257277D            # repos, branches, commits and stages for a ticket (app running)
python cli/jefecito.py project repos PRJ-078DF088    # repos in a project, from its *.repos manifest (app running)
python cli/jefecito.py project matrix PRJ-078DF088   # ticket x stage across the project's repos (app running)
```

## Workspaces with many repos
If a project path (or its parent folder) contains a vcstool-style `*.repos` manifest in JSON form, Jefecito reads the project's repos and their branch stages from it. Otherwise it uses the project paths that are git repos. Worktrees are grouped with their repo. The task's **Git & Log** tab shows an **Across repos** section that finds the ticket by its ID in branch names and commit messages, and flags a ticket that reached a stage in one repo but not another.

The **Graph** button (next to Board and List) shows the **promotion matrix**: one row per ticket ID found in the project's repos, one column per stage branch. ● means the ticket is in that stage in every repo that touches it, ◐ only in some (half-promoted, e.g. the API is on master but the frontend is still on dev), ○ not yet. The branch column marks tickets with their own branch. Stage refs prefer `origin/<stage>`, so fetch first for fresh results.

## Agent convention
Ask any harness: "use `jefecito next --repo <path> --format json`, then `claim/start`, then `done` with note".
