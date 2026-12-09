# Architecture

Map of Jefecito: parts, data flow, and where to change things. Keep it current when a change adds, removes, or rewires a part (`AGENTS.md`, section 11).

## Color palette

| Color | Meaning | Mermaid class |
| :--- | :--- | :--- |
| Blue | Our code: UI, CLI, backend | `classDef ours fill:#dbeafe,stroke:#2563eb,color:#1e3a8a` |
| Purple | Inputs: user actions, git repo, config/env | `classDef input fill:#ede9fe,stroke:#7c3aed,color:#3b0764` |
| Yellow | Checks, rules and decisions | `classDef gate fill:#fef9c3,stroke:#ca8a04,color:#713f12` |
| Green | Outputs and stored results | `classDef output fill:#dcfce7,stroke:#16a34a,color:#14532d` |
| Grey | External systems we do not own | `classDef external fill:#f3f4f6,stroke:#6b7280,color:#374151` |
| Red | Risks, failures, personal or secret data | `classDef risk fill:#fee2e2,stroke:#dc2626,color:#7f1d1d` |

## Parts and data flow

```mermaid
flowchart LR
    user["User / Coding Agent"] --> ui["React UI<br/>src/App.tsx"]
    user --> cli["Python CLI<br/>cli/jefecito.py"]
    ui -->|Tauri invoke| tauri["Tauri commands<br/>src-tauri/src/main.rs"]
    cli -->|HTTP when api.json present| api["Local HTTP API<br/>src-tauri/src/api.rs"]
    cli -->|--direct-db fallback| db["SQLite DB layer<br/>src-tauri/src/db.rs"]
    tauri --> db
    api --> db
    db --> sqlite["~/.jefecito/jefecito.db"]
    api --> apij["~/.jefecito/api.json token"]
    db --> git["Local git log/read"]
    git --> repo["Task repoPath"]
    tauri --> ws["Workspace layer<br/>src-tauri/src/workspace.rs"]
    api --> ws
    ws --> manifest["*.repos manifest<br/>(e.g. product.repos)"]
    ws --> repos["Project repos<br/>+ worktrees"]
    tauri --> dep["Deployments<br/>src-tauri/src/deploy.rs"]
    api --> dep
    dep --> db
    dep -->|gh api graphql| gh["GitHub Deployments<br/>(Vercel, Render...)"]
    script["Deploy / build script"] -->|POST /api/projects/id/deployments<br/>or jefecito deploy mark| api
    tauri --> term["Ticket terminals<br/>src-tauri/src/terminal.rs"]
    term -->|PTY: ConPTY / Unix pty| shell["Shell in task repoPath<br/>claude, agy, codex..."]
    term -->|terminal-output events| ui
    tauri --> scr["Screens<br/>src-tauri/src/screens.rs"]
    api --> scr
    scr --> db
    scr --> att["attachments/&lt;ticket&gt;/*.png<br/>beside the DB"]

    classDef ours fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
    classDef input fill:#ede9fe,stroke:#7c3aed,color:#3b0764
    classDef output fill:#dcfce7,stroke:#16a34a,color:#14532d
    classDef external fill:#f3f4f6,stroke:#6b7280,color:#374151
    classDef risk fill:#fee2e2,stroke:#dc2626,color:#7f1d1d
    class user,repo,manifest,repos,script input
    class shell risk
    class ui,cli,tauri,api,db,ws,dep,term,scr ours
    class sqlite,att output
    class git,gh external
    class apij risk
```

| Part | Folder | What it does | Talks to |
| :--- | :--- | :--- | :--- |
| Desktop UI | `src/` | Command board, project workflow config, tabbed task detail (`Details`, `Plan`, `Updates`, `Git`, `Terminal`, `Screens`) in a side panel or full view, continuation/handoff prompt builder (`src/ticketUpdates.ts`) | Tauri commands |
| Tauri backend | `src-tauri/src/main.rs` | Native app, commands, menu, API startup | DB layer, API |
| HTTP API | `src-tauri/src/api.rs` | Local token-protected API for CLI/agents | DB layer, `api.json` |
| DB layer | `src-tauri/src/db.rs` | Schema/migrations, projects/status workflows, tasks/events, git history | SQLite, local git |
| CLI | `cli/` | Harness-agnostic task operations | HTTP API or SQLite |
| Workspace layer | `src-tauri/src/workspace.rs` | Finds a project's repos (from a `*.repos` manifest in a project path or its parent, else git project paths; worktrees grouped by git common dir) and traces a ticket ID across them: branches, commits, and which promotion stages (`dev`, `master`, ...) contain it. Also builds the project's promotion matrix (every ticket × stage) with one `git log` per stage per repo | Local git, manifest file |
| Ticket terminals | `src-tauri/src/terminal.rs`, `src/TerminalPanel.tsx` | One shell per ticket in a pseudo-terminal, started in the ticket's `repoPath` (else the first project folder that exists, else home) with `JEFECITO_TASK_ID`, `JEFECITO_PROJECT_ID`, `JEFECITO_BRANCH`, `JEFECITO_REPO` set, so a harness run there knows its ticket. Output streams as `terminal-output` events; the last 512 KB is kept so a reopened tab redraws. Shown in red in the diagram because it is a full shell with the user's rights: only the window can start one, never the HTTP API | OS pseudo-terminal, Tauri events |
| Screens | `src-tauri/src/screens.rs`, `src/ScreensPanel.tsx` | Before/after screenshots per ticket. Rows in `task_screens`; image files in `attachments/<ticket>/` beside the DB, deleted with their row or ticket. Added from the window (paste, drop, file picker), `POST /api/tasks/<id>/screens` (local `path` or base64 `data`) or `jefecito shot add` | DB layer, local files |
| Deployments | `src-tauri/src/deploy.rs` | Fills the `deployments` table (what commit is live per repo and environment) from GitHub Deployments via the `gh` CLI, from scripts via the API, or by hand; the promotion matrix turns them into 🚀 environment columns | `gh` CLI, DB layer, local git |

## Where to change what

| To change... | Look in | Notes |
| :--- | :--- | :--- |
| Board/detail UX, continuation prompts, bulk import & column migration | `src/App.tsx`, `src/ticketUpdates.ts`, `src/bulkImport.ts`, `src/workflowMigration.ts`, `src/styles.css` | Keep status rendering dynamic per project; keep Latest Updates & continuation prompt unified; support multi-format bulk import with staging preview & dedup; migrate affected tickets before removing/re-keying columns. |
| Left-rail scopes, Inbox triage, Epics view & swimlanes | `src/viewState.ts`, `src/InboxView.tsx`, `src/EpicsView.tsx`, `src/App.tsx` | Left rail separates **scopes** (`Inbox`, `Now`, `Epics`, `Tasks`, `Delivery`, `Archive`) from the header **layout** toggle (`Board \| List`) and **Epic swimlanes**. Status classification (`isTriageStatus`, `isNotStartedStatus`, `isBlockedStatus`, `isTerminalStatus`) is dynamic per project workflow. `Inbox` surfaces pending confirmation gates, blocked tickets, and untriaged items; `Now` shows strictly in-motion, claimed, or gated work. |
| Task/project workflow behavior | `src-tauri/src/db.rs`, `src-tauri/src/main.rs` | Update migrations/defaults carefully; DB is user-local. |
| Local API contract | `src-tauri/src/api.rs`, `cli/jefecito.py`, `src/api.ts` | Keep Tauri/API/CLI behavior aligned. |
| Git/branch history | `src-tauri/src/db.rs`, `src/App.tsx` | Degrade gracefully when repoPath is missing/invalid. |
| Cross-repo ticket trace, project repos | `src-tauri/src/workspace.rs`, `src/TicketTracePanel.tsx`, `src/ticketTrace.ts` | The manifest is read, never written. Repos are matched by ticket ID, not `task.repoPath`. Stage refs prefer `origin/<stage>`, so run a fetch for fresh results. |
| Promotion matrix (Graph view) | `src-tauri/src/workspace.rs` (`project_matrix`), `src/PromotionMatrix.tsx`, `src/matrixState.ts` | A cell is full only when every repo that touches the ticket *and* has that stage branch contains it; otherwise ◐. Ticket IDs are `PREFIX-` + 8 hex digits, prefixes from the project plus the manifest's `ticketPrefixes`. No prod column until deployments are tracked. |
| Epics (parent/child tickets) | `src-tauri/src/db.rs` (`check_parent`, `set_task_parent`, `list_children`, `next_task`), `cli/jefecito.py`, `src/epics.ts`, `src/EpicPanel.tsx` | `tasks.parent_id` + `position`; rules (same project, no cycles, max 3 levels) in `check_parent`, mirrored in the CLI. `childCount`/`childDone` are calculated in SQL (`TASK_SELECT`), never stored. `next` skips epics and parents. Graph rollup lives in `groupByEpic` (`src/matrixState.ts`). |
| Commit graph (Graph view) | `src-tauri/src/workspace.rs` (`project_graph`), `src/graphLayout.ts`, `src/CommitGraph.tsx`, `src/GraphView.tsx` | Backend returns commits in `--topo-order` with parents, refs and ticket IDs (subject, branch names, `Ref:` trailers), capped by `limit`. Lane layout is a pure function in `graphLayout.ts` (tested); keep rendering out of it. |
| In flight (Graph view, default tab) | `src/matrixState.ts` (`buildInFlight`, `ticketParts`), `src/InFlightView.tsx`, `src/GraphView.tsx` | Built on the promotion matrix, no new backend call. One row per ticket; each repo part sits at the furthest stage that has it (else Working/Review by status), and parts at the same station share one copy of the ticket. Shipped (`fullyPromoted`), cancelled and not-started tickets are hidden. Rescans every 30 s; boxes slide when `flightSignature` changes. Review/not-started detection matches status keys by name. |
| Deployments / prod column | `src-tauri/src/deploy.rs`, `db.rs` (`record_deployment`, `latest_deployments`), `workspace.rs` (env columns), `src/deployState.ts` | GitHub env names map via the manifest's `workspace.repos.<repo>.deployEnvironments` (glob patterns), else `*production*` → prod; previews ignored. Synced rows dedupe on (source, externalId); manual ones never do. SHAs must be resolved before `record_deployment`. `gh` uses the user's own login; never store tokens. |
| Ticket priority | `src-tauri/src/db.rs` (`normalize_priority`, `PRIORITY_ORDER_SQL`, `migrate_priorities`), `cli/jefecito.py` (`normalize_priority`), `src/priority.ts`, `src/PriorityBadge.tsx` | Stored as `urgent \| high \| normal \| low` (default `normal`). P0-P3 and synonyms (critical, medium, minor...) are accepted as input everywhere and converted; unknown values are rejected on write. Opening the app migrates old rows. Lists hide the Normal badge so only urgent/high/low stand out. Keep the alias lists in the three files in step. |
| Ticket terminal | `src-tauri/src/terminal.rs`, `src/TerminalPanel.tsx`, `src/terminalState.ts` | Sessions are keyed by ticket id and survive tab switches; all are killed on app exit. Events carry a byte `offset` so output that races the snapshot is not drawn twice (`chunksAfterSnapshot`). Windows ConPTY asks for the cursor position (`ESC[6n`) and waits for the answer before the shell starts: xterm.js answers it, and anything else driving the PTY must send `ESC[1;1R` in a single write. `JEFECITO_SHELL` overrides the shell (default `pwsh`, else Windows PowerShell; `$SHELL` on Unix). Keep terminal commands off `api.rs`. |
| Ticket screenshots | `src-tauri/src/screens.rs`, `cli/jefecito.py` (`cmd_shot`), `src/ScreensPanel.tsx`, `src/screensState.ts`, `.agents/skills/ux-screenshots/` | Only PNG/JPEG/GIF/WebP, recognised by their first bytes, up to 20 MB: a `path` sent to the API cannot be used to read other files. Ticket ids are filtered to safe characters before they become folder names. The window loads each image as a `data:` URL on demand. The CLI mirrors the schema and storage for its direct-DB fallback; keep both in step. |
| Ticket tab bar & full view | `src/TabStrip.tsx`, `src/tabStripState.ts`, `src/App.tsx` (`detailFull`), `src/styles.css` (`.detail-tabs`, `.detail-full`) | The 390px side panel cannot fit every tab, so the tab bar scrolls sideways on its own (thin scrollbar, mouse wheel, faded edges, selected tab kept in view); the rest of the panel never scrolls sideways. ⤢ in the ticket header switches the same panel to fill the window (z-index 45: under the palette and dialogs), so tabs, the running terminal and unsaved edits survive the switch. Esc leaves full view unless the terminal, a field or an overlay owns it (`escLeavesFullView`). |
| Terminal window & start with prompt | `src-tauri/src/terminal.rs` (`window_label`, `write_prompt`), `src-tauri/src/main.rs` (`open_terminal_window`, `write_ticket_prompt`), `src/TerminalWindow.tsx`, `src/main.tsx`, `src/terminalState.ts` | "Own window" opens a Tauri window labelled `terminal-<ticket>` that loads the same page; `main.tsx` reads the label and renders only the terminal, attached to the same running shell (output events go to every window). The `terminal-*` labels are in `capabilities/default.json`. "Start with ticket prompt" writes the ticket's Fresh / Continue / Coordinator prompt (the Copy menu texts) to `prompts/<ticket>.md` beside the DB and types `claude`, `codex` or `agy --mode auto -i` with a short single-quoted instruction to read that file: long multi-line prompts with quotes do not survive a Windows PowerShell 5.1 command line. |
| Resizable ticket panel | `src/panelWidth.ts`, `src/App.tsx` (`panelWidth`, `.detail-resizer`), `src/styles.css` (`--detail-w`) | Drag the panel's left edge (double-click resets to 390px). The width is a CSS variable on `.layout`, clamped to 320px..min(1000px, window - 540px) and saved in localStorage; below 1200px the panel stacks under the board and the handle hides. |
| Terminal preview on cards | `src-tauri/src/terminal.rs` (`tail_lines`, `tails`), `src-tauri/src/db.rs` (`projects.terminal_preview_lines`, `set_project_terminal_preview`), `src/App.tsx` (`.card-term`, board settings row) | Cards of tickets with a running terminal show its last N readable lines (colour/cursor codes stripped, progress-bar redraws collapsed). N is per board (default 3, 0 = off, max 12) in Board settings and saved at once. The board polls `terminal_tails` every 2s only while N > 0 and re-renders only when the text changed; clicking the preview opens the ticket's Terminal tab. |
| Terminal message composer | `src/TerminalPanel.tsx` (`.terminal-composer`), `src/terminalState.ts` (`presetPrompt`, `verificationPrompt`) | "Message" opens an editable box filled from a preset (Fresh, Continue, Coordinator: the Copy menu texts; Verify: check the work against the acceptance criteria and record pass/fail). With "Start with this message" ticked, the Claude / Antigravity / Codex buttons write the edited text to `prompts/<ticket>.md` and start the harness interactively with an instruction to read it; unticked they start it plain. |
| Live terminal status on the board | `src-tauri/src/terminal.rs` (`attention`, `detect_harness`, `process_table`, `TerminalTail`), `src/terminalState.ts` (`liveStatus`, `attentionSummary`), `src/App.tsx` (`.live-badge`, `.live-summary`) | Every 2s the board asks `terminal_tails` for each running terminal's state. **Harness**: the shallowest descendant of the ticket's shell whose executable (`claude`, `codex`, `agy`...) or node package path (`claude-code`, `@openai/codex`...) matches, read with `sysinfo`. **State**: `working` if it printed in the last 3s; otherwise `plan` / `waiting` when the last 15 lines contain plan or confirmation phrases (`Do you want to`, `[y/N]`, `1. Yes`, `plan mode`...), else `idle`; with no harness a quiet terminal is always `idle`. Cards show the badge, the board header counts "need you / plan ready / working / idle", and the ticket's Terminal tab shows it too. This is a heuristic read of the screen: a harness wording change can make a question show as idle. |
| Resume a harness session | `src/terminalState.ts` (`RESUME_LAUNCHERS`, `rememberHarness`, `lastHarness`), `src/TerminalPanel.tsx` | Shells live in the Jefecito process, so quitting or restarting Jefecito ends them (reloading the window does not). Harnesses keep their conversations on disk: "Resume previous session" types `claude --continue`, `codex resume --last` or `agy --mode auto --continue` in the ticket's folder; "…" opens the picker (`claude --resume`, `codex resume`) for folders shared by several tickets. The harness each ticket last ran is saved in localStorage from the live status poll and its Resume button is highlighted. |
| Terminal harness controls | `src/TerminalPanel.tsx` | One harness dropdown (defaults to the one the ticket last ran) drives **Start** (plain), **⟲ Resume** / **…** (continue or pick a previous conversation) and, in the message box, **Send to <harness>** (Ctrl+Enter) which starts it with the edited message. Replaces the per-harness buttons and the "Start with this message" checkbox. |
| Terminal look | `src/terminalState.ts` (`TERMINAL_THEME`, `TERMINAL_OPTIONS`), `src/TerminalPanel.tsx` | Matches VS Code's dark terminal: its 16-colour ANSI palette, minimum contrast ratio 4.5 (faint text is lifted), Cascadia Mono 13px with 1.2 line height, Unicode 11 character widths (`@xterm/addon-unicode11`) and GPU rendering (`@xterm/addon-webgl`, falling back to the DOM renderer). The shell already gets `TERM=xterm-256color` and `COLORTERM=truecolor`. |
| Ticket tab memory | `src/detailTabMemory.ts`, `src/App.tsx` (`chooseTab`) | Selecting a ticket opens the tab last chosen on that ticket (Details if none), saved in localStorage for the latest 300 tickets, so a terminal used on one ticket does not make every ticket open on Terminal. |
| Exact harness resume | `src-tauri/src/sessions.rs` (table `task_harness_sessions`), `src-tauri/src/terminal.rs` (`record_seen` on detection), `src/TerminalPanel.tsx`, `src/terminalState.ts` (`startCommand`, `resumeCommand`) | Harnesses save their own conversation history (`~/.claude/projects`, `~/.codex/sessions`, `~/.gemini/antigravity-cli/conversations`); Jefecito saves only which conversation belongs to which ticket. **Claude**: Jefecito picks the id at Start/Send (`--session-id`) and resumes with `--resume <id>`. **Codex**: the session file created after the start whose header `cwd` is the ticket folder → `codex resume <id>`. **Antigravity**: the conversation file created after the start that mentions the ticket id → `agy --conversation <id>`. Harnesses typed by hand are recorded when the process tree shows them. With no start on record, the recent conversation (last 14 days) that mentions the ticket most (≥3 times) is used and labelled a best match; with nothing, the folder's most recent. The dropdown defaults to the ticket's latest recorded harness. |
| UI screenshot rule in prompts | `src/ticketUpdates.ts` (`appendUiScreenshotRule`), `src-tauri/src/db.rs` (WORKFLOW.md export) | Agents work in other repos and never see this repo's `ux-screenshots` skill, so every agent prompt (Fresh, Continue, Handoff, Coordinator, and Verify through them) and the exported `.jefecito/WORKFLOW.md` carry the rule: capture before/after screens of any visible change and attach them with `jefecito shot add <id> <png> --before/--after`, or explain in a note why it could not be done. "Ref only" stays free of agent instructions. |
| Live board refresh | `src-tauri/src/db.rs` (`data_stamp`), `src/liveRefresh.ts`, `src/App.tsx` | Agents change tickets from their terminals through the CLI or local API, which the UI does not see. Every 3s the UI reads `data_stamp`: row count, highest rowid and latest `updated_at` of the board tables (tasks, events, projects, columns, paths, gates, plans, screens). When it changes the board reloads, keeping the selected ticket; while the user is typing in a form field (not the terminal) the reload waits until they leave it. |
| Board presets & feature switches | `src/boardPresets.ts` (`BOARD_PRESETS`, `BOARD_FEATURES`, `visibleDetailTabs`), `src-tauri/src/db.rs` (`projects.disabled_features`, `projects.board_preset`, `set_project_board`), `src/App.tsx` (`applyBoardPreset`, `applyPresetSettings`, `feat`) | A preset bundles columns, workflow rules (a `WORKFLOW_PRESETS` key or none), card terminal preview and switched-off features: **Ecosystem** (everything on, gate to prod), **Solo product** (no epics/plans, gate prod only), **Studies** (To study / This week / Working on / Revise / Submitted / Done; modules as epics, plans and git kept, no gates), **Personal todos** (Inbox/Today/Later/Done, no repos, agents, branches or gates). Chosen when creating a board, or applied in Board settings: rules and features save at once and the columns go through the usual Move Tickets review. Switches (epics, plans, git & delivery, terminal & agents, screenshots, gates) hide their tabs, views, card details and buttons; hidden views fall back to Tasks/Details. Applying copies; other boards are not affected. |
