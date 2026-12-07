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
```

## Plans
Each ticket has a **Plan** tab: one Markdown document (proposal, analysis, design) rendered in the task detail panel. Tables, lists, code and http(s) links are supported; raw HTML is always escaped. Edit it in the UI, or attach one from a terminal:
```powershell
python cli/jefecito.py plan JEF-ABC123 --file plan.md     # replace the plan with a file ('-' reads stdin)
python cli/jefecito.py plan JEF-ABC123 --set "# Plan"      # replace with inline text
python cli/jefecito.py plan JEF-ABC123 --raw               # print the plan's Markdown
python cli/jefecito.py plan JEF-ABC123 --clear
```
Stored in the `task_plans` table (one row per ticket); local API: `GET/POST /api/tasks/<id>/plan` with `{"content": "..."}`.

## Agent convention
Ask any harness: "use `jefecito next --repo <path> --format json`, then `claim/start`, then `done` with note".
