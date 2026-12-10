# Workflow diagram: how work moves from a branch to production

Ticket: JEF-B9D4DD80. Status: proposal, nothing built yet.

## The problem

On boards that involve programming, the way work moves is spread across five places:

| Today | Where it lives | What it says |
| :--- | :--- | :--- |
| Integration branch | Project config `devBranch` | "agents merge here on their own" |
| Protected branches | Project config `protectedBranches` (a comma list) | "ask a human before merging here" |
| Agent rules | Project config `workflowPolicy` (free text) | the same rules again, as prose |
| Stages per repo | Workspace manifest `defaultStages` / `stages`, `deployEnvironments` | promotion order and which deploy is "prod" |
| Board columns | Project statuses, e.g. *Review in Branch*, *Review in Local Dev*, *Ready to Prod* | where a card sits |

Nobody can see the whole process in one place, the five can disagree, and GitHub's own
branch protection is a sixth, separate truth. The ask: **one diagram that shows the process,
built from one setting that is configurable**.

## What other tools do

| Tool | How it shows or sets the process | Take from it |
| :--- | :--- | :--- |
| **Azure DevOps release pipelines** | A left-to-right diagram of stages; each stage has *pre- and post-deployment approvals* and *gates* drawn as icons on its edges | The picture to aim for: stations left to right, rules drawn on the arrows |
| **GitHub** | Branch protection / rulesets (required reviews, required checks, no force-push) and Environments with required reviewers | Rules are the real enforcement, but there is no diagram: we draw it and check against it |
| **GitLab** | Protected branches, merge-request approval rules, environments with deployment approvals, pipeline graph | Same rules, plus a live pipeline graph |
| **Linear** | GitHub automation per team: branch pushed → *In Progress*, PR opened → *In Review*, merged to `main` → *Done*; rules per target branch | Board columns follow git events instead of being moved by hand |
| **Jira** | Workflow editor (statuses and transitions as a diagram, with conditions); development panel with branches and PRs | The workflow is a diagram you can edit |
| **Git flow / GitHub flow / trunk-based** | Well-known branch diagrams (feature → develop → main, release and hotfix branches) | Offer them as presets |
| **Vercel / Netlify** | Every branch gets a preview; merge to the production branch deploys | "Preview" and "production" are stations too |

Lesson: **stations left to right, rules on the arrows, presets for the common flows,
and a check against what GitHub really enforces**.

## Proposal: one Delivery workflow per repo

Each **repo** gets its own structured **workflow**: an ordered list of *stations* and the
*rule* on each arrow between them (decided 2026-12-10: repos differ, for example a library
with no production, or a backend that deploys from `master`). Everything else is generated
from it or checked against it.

```mermaid
flowchart LR
    L["Local branch<br/>feat/ID-slug<br/>(your machine)"]:::station -->|push · auto| R["Remote branch<br/>origin/feat/…"]:::station
    R -->|"PR + checks pass · auto (agent)"| D["dev<br/>integration"]:::station
    D -->|"Jefecito gate: human approves"| M["main<br/>protected"]:::gated
    M -->|"deploy · auto (Vercel/Render)"| P["production"]:::output

    classDef station fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
    classDef gated fill:#fef9c3,stroke:#ca8a04,color:#713f12
    classDef output fill:#dcfce7,stroke:#16a34a,color:#14532d
```

Legend: blue = branch stations, yellow = a station only a human can let work into,
green = where users get it. Arrow text = the rule.

### The model

| Part | Fields | Example |
| :--- | :--- | :--- |
| Station | name, kind (`local`, `remote-branch`, `branch`, `environment`), branch pattern or environment name, linked board column | `dev` · branch · column *Review in Local Dev* |
| Arrow (transition) | how it happens (`push`, `pull request`, `merge`, `deploy`), who may do it (`agent`, `human`), what must pass first (checks, reviews, a Jefecito gate), approvers | `dev → main` · merge · human · gate `merge_prod` |
| Repo | which repo the workflow belongs to (path, as the workspace manifest names it) | `api-takient` |

Stored per repo in the DB. A project keeps a **default preset** that a repo starts from
when it is first seen; after that each repo's workflow is its own, and editing one never
changes another. The workspace manifest's `stages` / `deployEnvironments` seed the first
version.

### Built from what exists, so nobody starts blank

```mermaid
flowchart LR
    A["devBranch"]:::input --> W["Delivery workflow<br/>(new model)"]:::ours
    B["protectedBranches"]:::input --> W
    C["manifest stages +<br/>deployEnvironments"]:::input --> W
    E["Board columns"]:::input --> W
    W --> V["Workflow diagram<br/>(Delivery view)"]:::output
    W --> G["Agent rules in every brief<br/>(replaces free text)"]:::output
    W --> K{"Check against GitHub<br/>rulesets"}:::gate

    classDef ours fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
    classDef input fill:#ede9fe,stroke:#7c3aed,color:#3b0764
    classDef gate fill:#fef9c3,stroke:#ca8a04,color:#713f12
    classDef output fill:#dcfce7,stroke:#16a34a,color:#14532d
```

Legend: purple = today's settings, blue = the new model, green = what it drives,
yellow = the drift check.

## Phases

| # | What | Why first |
| :--- | :--- | :--- |
| 1 | **Read-only Workflow diagram** as its own **Workflow** item in the left bar (Advanced, boards with Git on): **one row per repo** in the project (or a repo picker when there are many). Stations and rules are *derived* from today's settings and each repo's manifest stages; no new config yet. Shows local vs remote, each branch, gates and deploys. | Shows the process immediately, from data we already have |
| 2 | **Live overlay**: on each station, how many tickets are there now (from the promotion matrix and In flight), gates waiting for approval (glow, click to approve), last deploy per environment. | Turns the picture into a control panel |
| 3 | **Editor and presets**, per repo: in Board settings › Workflow, pick a repo, then add / remove / reorder stations, set the rule on each arrow, map stations to columns. Presets: *Agents to dev, human to main* (today's default), *GitHub flow*, *Git flow*, *Trunk-based*, *Confirm every merge*. Agent briefs and the exported policy are **generated** from the model instead of free text. | One place to change the process |
| 4 | **Check and follow git**: compare the model with GitHub branch protection / rulesets via `gh` and show drift ("main needs approval here, but GitHub does not protect it"); optionally install a local pre-push hook for protected branches; move cards on their own when a PR opens or a merge lands (Linear-style; decided), never into Done or Archive, logged in the ticket's Updates. | Makes the diagram true, not just drawn |

## What Jefecito can and cannot enforce

- **Can**: agents read the rules in every brief; Jefecito gates block agents until a human
  approves; a local pre-push hook can stop pushes to protected branches from this machine.
- **Cannot**: stop someone pushing from another machine or the GitHub web UI. That is
  GitHub's job (rulesets). Phase 4 shows when GitHub and Jefecito disagree, and can offer
  the `gh` command to fix it, run only with your OK.

## Open decisions for you

1. ~~Name and place~~: **decided, its own "Workflow" item in the left bar** (Advanced, boards
   with Git & delivery on), not a mode inside Delivery.
2. ~~Moving cards on git events~~: **decided, cards move on their own** to the next column
   when a PR opens or a merge lands (each station's linked column says where), with an entry
   in the ticket's Updates saying which git event moved it. **Automatic moves stop before
   Done**: closing or archiving a ticket is always a person's action, because a ticket that
   silently leaves the board is hard to find and recover. A merge to production moves the card
   at most to the last review column. The building work is tracked in another ticket.

3. ~~Per-repo differences~~: **decided, one workflow per repo** (project keeps a default preset
   new repos start from).
