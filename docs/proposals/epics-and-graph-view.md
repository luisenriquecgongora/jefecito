# Proposal: Epics (parent/child tickets) and a Graph view

Status: **implemented** (2026-12-07). This is the design record; section 7 says what shipped and how it differs. For how the code works today, start at `docs/ARCHITECTURE.md`.

Two requests:

1. A big ticket (a whole feature) should hold many smaller tasks, like a Jira epic.
2. Next to **Board** and **List**, a **Graph** view should show git history like `git log --graph`. It should also show which tickets are only on a branch and which have reached `dev`, `master` or `prod`, following the project's own branch setup.

Colors follow the palette in `docs/ARCHITECTURE.md`: blue = our code, purple = inputs, yellow = rules/decisions, green = stored results, grey = external, red = risks.

---

## 1. What exists today

| Area | Today | Gap |
| :--- | :--- | :--- |
| `tasks` table (`src-tauri/src/db.rs`) | Flat. `kind` column exists (default `task`) but nothing reads it. | Tasks cannot link to each other. |
| Projects | `dev_branch`, `protected_branches` (`main,master,prod`), gates in `task_approvals` | Branches have no **order**. Jefecito can't tell that `dev → master → prod` is a promotion chain. |
| Git | `git_history(task_id)` runs `git log` for each guessed branch and returns a flat list | Reads one task at a time. No parent hashes, no graph, no "is this in prod?" check. |
| Commit linking | The `prepare-commit-msg` hook adds `[JEF-…]` to the subject and a `Ref: JEF-…` trailer | Not parsed yet. This is the key to linking commits back to tickets. |
| Views (`src/App.tsx:82`) | `board \| list \| now \| inbox \| archive` | No `graph`. |

Problems found in the data:

- A ticket's `repoPath` can point at a workspace folder that **is not a git repo**. Its Git tab is empty, and a graph would be empty too.
- A project path can hold two names joined by a comma, which is not a valid path.
- A product is often a **folder of repos**, not one repo. Jefecito has to read several repos per project (see section 7).

---

## 2. How other tools do this

| Tool | Hierarchy model | Where is my change? |
| :--- | :--- | :--- |
| **Jira** (2023+) | Fixed levels: Epic › Story/Task/Bug › Sub-task. The old "Epic Link" field was replaced by a single `parent` field. Premium adds levels above epics. | "Development" panel (branches, commits, PRs) plus "Deployments" by environment, fed by CI events |
| **Linear** | Any issue can have sub-issues (`parentId`). Projects and milestones group issues across teams. Progress rolls up automatically. | Branch/PR auto-link via ID in branch name. Status moves automatically on PR open/merge. Releases track what shipped. |
| **GitHub Issues** | Sub-issues (GA 2025, up to 8 levels) plus Issue Types (Epic/Feature/Task). Parent shows a progress bar. | PR "closes #" links. Environments/deployments on the repo. |
| **Azure DevOps** | Epic › Feature › Story › Task, configurable per process | Work item shows the "Deployment" stages (dev/stage/prod) it reached through release pipelines |
| **Shortcut** | Objectives › Epics › Stories | Git integration, story workflow driven by PR state |
| **GitKraken / VS Code Git Graph** | n/a | Lane-based commit graph, branch and tag labels, "contained in" per commit |

Takeaways for Jefecito:

1. **Use one `parent_id` with typed kinds, not fixed tables.** Linear, GitHub and modern Jira all use a single parent field. The "epic" is just a `kind`, and progress is calculated, not stored.
2. **Calculate progress from the children's statuses.** Don't make people update epics by hand.
3. **Answer "where is my change?" per ticket, not per commit.** Azure DevOps and Jira show a stage strip on the ticket. A raw commit graph is useful for exploring, but a **promotion matrix** (rows = tickets, columns = stages) answers the actual question at a glance.
4. **The link is the ticket ID in commits.** We already write it (hook plus `Ref:` trailer), so we only need to parse it.
5. **Squash merges and cherry-picks break "is ancestor of".** Linear and Jira fall back to matching the ticket ID in the target branch's history. We should do the same.

---

## 3. Epics design

### 3.1 Data model

```mermaid
erDiagram
    projects ||--o{ tasks : has
    tasks ||--o{ tasks : "parent_id (children)"
    tasks ||--o{ task_events : logs
    tasks ||--o{ task_links : "blocks / relates (phase 2)"
    tasks {
        TEXT id PK
        TEXT parent_id "NEW, nullable, FK tasks.id"
        TEXT kind "epic | story | task | bug | subtask"
        INTEGER position "NEW, order inside parent"
    }
```

- Migration: `ALTER TABLE tasks ADD COLUMN parent_id TEXT` and `position INTEGER NOT NULL DEFAULT 0`, plus `CREATE INDEX idx_tasks_parent ON tasks(parent_id)`. This is additive, and existing rows stay top-level.
- Rules in `db.rs` (one place, so UI, API and CLI all get them):
  - No cycles: walk up the ancestors before setting a parent.
  - Parent and child must be in the same project.
  - Maximum depth of 3 (epic › task › subtask), as a project setting.
  - Deleting an epic **detaches** its children (`parent_id = NULL`) and does not cascade. Child tickets are never deleted silently.
- Progress is calculated with no stored counter: `done = children whose status isDone`, `cancelled` excluded from the total.

### 3.2 Behavior for agents (this is where Jefecito differs from Jira)

```mermaid
flowchart LR
    E["Epic JEF-1A2B3C4D<br/>kind=epic"] --> C1["JEF-…01 API endpoints"]
    E --> C2["JEF-…02 data migration"]
    E --> C3["JEF-…03 checkout UI"]
    N{"jefecito next"} -->|leaf tasks only| C1
    N -->|leaf tasks only| C2
    A1["Agent A (claude)"] -.claim.-> C1
    A2["Agent B (codex)"] -.claim.-> C2
    C1 & C2 & C3 -->|all done| R["Epic auto-suggests Review/Done"]

    classDef ours fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
    classDef input fill:#ede9fe,stroke:#7c3aed,color:#3b0764
    classDef gate fill:#fef9c3,stroke:#ca8a04,color:#713f12
    classDef output fill:#dcfce7,stroke:#16a34a,color:#14532d
    class E,C1,C2,C3 ours
    class A1,A2 input
    class N gate
    class R output
```

- **Epics can't be claimed.** `next_task` skips rows that have children or `kind=epic`. Agents work on leaf tasks, and several can work in parallel.
- `jefecito next --epic JEF-1A2B3C4D` limits the queue to one epic.
- **Epic status is derived but not forced.** It moves to the first in-progress status when any child starts. When all children are done, it *suggests* the done status, and a human confirms, because epics often have loose ends.
- **Decomposition:** a "Split into sub-tasks" action reuses the existing bulk-import staging (`src/bulkImport.ts`) with `parentId` set. The existing `coordinator` copy mode gets a "decompose this epic into tasks, output as markdown list" prompt. The agent writes the plan, and the human reviews it in staging before anything is created.

### 3.3 Surface changes

| Layer | Change |
| :--- | :--- |
| `db.rs` | `parent_id`, `position`, cycle/depth guard, `list_children`, `task_tree`, `set_parent`, `next_task` skips epics, progress in `Task` DTO (`childCount`, `childDone`) |
| `main.rs` / `api.rs` | Commands/endpoints: `set_task_parent`, `list_children`, `?parentId=` filter |
| CLI | `add --parent JEF-…`, `list --parent`, `tree JEF-…`, `next --epic`, `move JEF-x --parent JEF-y` |
| UI card | Epic chip on child cards, progress bar on epic cards, "Epic" filter in toolbar |
| UI detail | New **Children** tab: ordered list, inline add, drag to reorder, progress |
| UI board | Optional **swimlanes by epic** toggle (Jira-style rows) |

### 3.4 Example: what an epic becomes

Illustrative. The real split should come from the decompose prompt and your review.

| # | Child of "Checkout redesign" | Notes |
| :--- | :--- | :--- |
| 1 | Spike: payment provider options | Decide this before building. It affects every later task. |
| 2 | API: new order and payment endpoints | |
| 3 | Data migration for saved carts | |
| 4 | UI: new checkout flow | |
| 5 | Rollout behind a feature flag, then remove the old flow | |

---

## 4. Graph view design

### 4.1 Configuration: the promotion chain

Add one ordered setting to the project: **stages**. Each stage maps an environment to a git ref.

| Preset | Stages (in order) |
| :--- | :--- |
| Git-flow | `branch` → `dev` → `master` → `prod` |
| GitHub flow | `branch` → `main` → `prod` (tag `v*`) |
| Trunk-based | `branch` → `main` → `release/*` |
| Custom | free list; each stage = branch name **or** tag glob |

This adds `promotion_stages` to projects (JSON: `[{key, label, ref, kind: "branch"|"tag"}]`), filled in from existing `dev_branch` plus `protected_branches` so current projects work without changes. Stages that are missing locally are greyed out, not shown as errors.

### 4.2 Backend: one command, computed per repo

```mermaid
flowchart LR
    UI["Graph view<br/>src/App.tsx"] -->|invoke git_graph| CMD["git_graph(projectId, repo, limit)<br/>main.rs → db.rs"]
    CMD --> LOG["git log --all --topo-order<br/>%H %P %an %aI %s %D %(trailers:key=Ref)"]
    CMD --> STG["per stage: git rev-list ref<br/>(reachable set, capped)"]
    CMD --> SQ{"squash / cherry-pick<br/>fallback: ticket ID grep on stage ref"}
    LOG --> REPO["Project repo(s)"]
    STG --> REPO
    CMD --> OUT["commits + parents + ticketIds<br/>+ per-ticket stage matrix"]
    OUT --> CACHE["cache keyed by<br/>git for-each-ref signature"]

    classDef ours fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
    classDef gate fill:#fef9c3,stroke:#ca8a04,color:#713f12
    classDef output fill:#dcfce7,stroke:#16a34a,color:#14532d
    classDef external fill:#f3f4f6,stroke:#6b7280,color:#374151
    class UI,CMD ours
    class LOG,STG,REPO external
    class SQ gate
    class OUT,CACHE output
```

- Ticket IDs are taken from the `[JEF-…]` subject prefix, the `Ref:` trailer, and the branch name, using the project's prefix regex.
- "Ticket is in stage X" means at least one of its commits is reachable from X's ref. If none is, Jefecito searches X's history for the ticket ID, which catches squash merges, and marks the result as *matched by ID*.
- The command is async so the UI never freezes, history is capped (default 400 commits), and results are cached until refs change.
- It degrades gracefully: a missing or invalid repo path returns an empty result with a reason, as `git_history` does today.

### 4.3 UI: two sub-modes under one **Graph** button

**A. Promotion matrix (default).** This answers "what is where".

```
Ticket          Title                        branch   dev   master   prod
JEF-1A2B3C4D ▸  Checkout redesign (epic 3/5)   ●       ●      ◐       ○
  JEF-…01       API endpoints                  ●       ●      ●       ○ ⏳ gate pending
  JEF-…02       Data migration                 ●       ○      ○       ○
JEF-1A2B        Bulk import fixes              ●       ●      ●       ●
● present   ◐ partially (some children)   ○ not yet   ⏳ approval pending (task_approvals)
```

- Epics roll up: an epic is "in prod" only when all of its children are.
- Each cell links to the commit. A pending gate in `task_approvals` shows as ⏳, so this view also becomes the place to approve promotions.

**B. Commit graph.** This is the `git log --graph` view.

- Lanes are drawn as SVG in React. The standard layout walks commits in topo order and assigns each one a column, reusing a column once its branch ends (the same method as VS Code Git Graph). No new dependency is needed; `@gitgraph/react` is unmaintained.
- Branch and tag labels appear on commits, and stage refs get stage colors.
- Ticket chips appear on commits, and clicking one opens the ticket detail.
- Filters: one ticket or epic only (others dimmed), one repo when the project has several paths.

---

## 5. Rollout (pilot, then expand)

| Phase | Scope | Size |
| :--- | :--- | :--- |
| 1 | Epics backend: migration, guards, CLI/API, `next` skips epics, tests | S–M |
| 2 | Epics UI: chip, progress, Children tab, split-into-subtasks via bulk staging | M |
| 3 | Graph backend + **Promotion matrix** + stage config (presets) | M |
| 4 | Commit graph SVG lanes + filters | M–L |
| 5 (later) | `task_links` (blocks/relates), swimlanes by epic, CI/deploy events feeding stages | — |

Pilot on one real multi-repo project with one real epic, then expand.

## 6. Risks

| Risk | Mitigation |
| :--- | :--- |
| Commits without a ticket ID are invisible in the matrix | The hook already adds IDs. The graph still shows them as "unlinked", and the matrix footer counts them. |
| Large repos are slow | Cap the commit count, cache by ref signature, run async |
| Squash/rebase merges lose ancestry | Fallback to ticket ID grep, shown as *matched by ID* |
| Multi-repo projects (a folder of repos) | Graph per repo with a selector. The matrix merges all repos for a ticket. |
| Epic deletion | Detach children, never cascade |

---

---

## 7. What shipped

The order changed once it was clear that one product usually spans several repos: repos had to become part of the project before the Graph view could work.

| Phase | Shipped | Where |
| :--- | :--- | :--- |
| 1 | **Repos per project**: read from a vcstool-style `*.repos` manifest (JSON form) next to the project paths, else from the git project paths; worktrees grouped with their repo. Ticket trace across repos ("Across repos" in the Git tab). | `src-tauri/src/workspace.rs` |
| 2 | **Promotion matrix** (Graph → default mode): ticket × stage across repos, ◐ for half-promoted tickets. | `project_matrix`, `src/PromotionMatrix.tsx` |
| 3 | **Epics**: `parent_id`, rules in `db.rs`, `next` skips epics, Epic section in Details, Graph rollup. | `db.rs`, `src/EpicPanel.tsx` |
| 4 | **Commit graph** (Graph → second mode): SVG lanes, ticket chips, focus on a ticket or epic. | `project_graph`, `src/graphLayout.ts` |
| 5 | **Deployments**: a `deployments` table fed by GitHub Deployments (via `gh`), scripts (API/CLI) and a manual button; deployed environments become 🚀 columns in the matrix. | `src-tauri/src/deploy.rs` |

Differences from the design above: stages come from the manifest or project branches (no `promotion_stages` column yet), and prod comes from recorded deployments instead of a branch or tag. `task_links` and swimlanes by epic are still open.
