# App modes: Light and Advanced

Ticket: JEF-5FB04E34. Status: all four phases built (this branch).

## The problem

Jefecito started as a command board for coding agents. A board now shows repos, branches,
terminals, live agent status, gates, a commit graph and screenshots. Someone who only wants
to manage tasks (a to-do list, a study plan, a content calendar) does not need any of that,
and seeing it makes the app look harder than it is.

Board presets (`src/boardPresets.ts`) already switch features off **per board**. That is not
enough on its own:

- The top bar and side rail stay the same on every board (repo filter, Paths, Delivery).
- A person who never codes has to switch the same features off on each board they create.
- The opposite person (advanced user) wants *more* on screen, like how much of each AI
  harness's context and usage limit is left.

So the switch has to live at the **app** level, above the board.

## What other tools do (state of the art)

| Pattern | Where it is used | What we take from it |
| :--- | :--- | :--- |
| **Progressive disclosure**: show the common things first, put the rare ones one step away | Nielsen Norman Group guidance; most settings screens | Light is the first screen; Advanced is one click away, never hidden for good |
| **Multi-layer interfaces**: a few named levels, each a superset of the one below | Shneiderman, *Promoting universal usability with multi-layer interface design* (2003) | Two named levels, Light ⊂ Advanced, instead of dozens of checkboxes |
| **Training wheels**: block advanced functions for beginners until they are ready | Carroll & Carrithers (1984) | Light keeps data intact; switching to Advanced shows everything again |
| **Adaptable beats adaptive**: let the person choose; do not rearrange the UI automatically | Findlater & McGrenere (2004); McGrenere's personal Word study (2002) | The user picks the mode; we never switch it for them |
| **Feature toggles per space** | ClickUp "ClickApps", Linear team settings (Cycles, Triage), Jira team- vs company-managed projects, Trello Power-Ups | Already done per board (board presets); the app mode sits on top |
| **Profiles / workspaces** | VS Code profiles and Zen mode, JetBrains distraction-free mode, Photoshop and Blender workspaces | One switch changes the chrome, not the data |
| **Simplified UI for non-experts** | Microsoft 365 simplified ribbon, phone "Easy mode" launchers | Fewer buttons, bigger targets, plain words ("Task board", not "command board") |

The common lesson: **few named levels, chosen by the user, that only hide things and never
delete them**.

## How the modes stack

```mermaid
flowchart LR
    M["App mode<br/>(per device)"]:::input --> V["boardView<br/>withAppMode()"]:::ours
    B["Board features<br/>(per board, saved in DB)"]:::input --> V
    V --> R{"feat(key)"}:::gate
    R -->|on| S["Tabs, views, card details,<br/>buttons shown"]:::output
    R -->|off| H["Hidden; views fall back<br/>to Tasks / Details"]:::output

    classDef ours fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
    classDef input fill:#ede9fe,stroke:#7c3aed,color:#3b0764
    classDef gate fill:#fef9c3,stroke:#ca8a04,color:#713f12
    classDef output fill:#dcfce7,stroke:#16a34a,color:#14532d
```

Legend: purple = inputs, blue = our code, yellow = the decision, green = what the person sees.

A feature shows only when **both** the board and the mode allow it. Switching modes never
writes to the database, so a board keeps its own settings.

## What each mode shows

```mermaid
flowchart TB
    subgraph L["Light: task management"]
      L1["Inbox · Now · Epics · Tasks · Archive"]:::output
      L2["Ticket tabs: Details · Plan · Updates · Screens (images)"]:::output
      L3["Search, epic filter, + Task, + Bulk, Settings"]:::output
    end
    subgraph A["Advanced: everything the board allows"]
      A1["Everything in Light"]:::output
      A2["Delivery view, repo filter, Paths"]:::ours
      A3["Git · Terminal tabs, live agent badges"]:::ours
      A4["Approval gates"]:::gate
      A5["AI usage panel in the rail"]:::ours
    end
    L --> A

    classDef ours fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
    classDef input fill:#ede9fe,stroke:#7c3aed,color:#3b0764
    classDef gate fill:#fef9c3,stroke:#ca8a04,color:#713f12
    classDef output fill:#dcfce7,stroke:#16a34a,color:#14532d
```

Legend: green = shown in both modes, blue = developer tools (Advanced only), yellow =
approval gates (Advanced only).

## Phases

| # | What | Status |
| :--- | :--- | :--- |
| 1 | App mode switch: Light / Advanced toggle beside the brand and in the palette; Light hides Git & delivery, Terminal & agents, Gates, the repo filter and Paths on every board. Stored per device; default Advanced so nothing changes for current users. | **Built** (`src/appMode.ts`) |
| 2 | **AI usage panel** in the left rail (Advanced only): one row per harness (Claude, Codex, Gemini/Antigravity) with running sessions, context used by the active session (% of window) and the usage-limit state (5-hour / weekly when the harness reports it, "at limit" from the terminal tail we already parse). Click a row to jump to its ticket terminal. | **Built** (`src-tauri/src/usage.rs`, `src/aiUsage.ts`, `src/AiUsagePanel.tsx`) |
| 3 | **First-run choice**: "How will you use Jefecito?" with *Just tasks* (Light) and *Tasks with coding agents* (Advanced), shown until a mode is stored on this device. Preset cards say which mode they suit (no Git & delivery → Light), and board settings offer a one-click switch when the board suits the other mode; the app never switches by itself. | **Built** |
| 4 | **Light polish**: "task board" and "Search tasks…" (no ids or repos), roomier cards, columns and views, bigger top-bar buttons, and below 800 px the rail becomes a scrolling row of views instead of disappearing. | **Built** (`modeCopy`, `.mode-light` in `styles.css`) |

### Phase 2 data sources (read-only, local)

```mermaid
flowchart LR
    CC["Claude Code transcripts<br/>~/.claude/projects/*.jsonl<br/>(per-message token usage)"]:::external --> U["usage.rs<br/>(new, read-only)"]:::ours
    CX["Codex sessions<br/>~/.codex/sessions<br/>(token_count + rate_limits events)"]:::external --> U
    TT["Terminal tails we already read<br/>(limit / working / idle)"]:::input --> U
    U --> P["AI usage panel<br/>(rail, Advanced only)"]:::output

    classDef ours fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
    classDef input fill:#ede9fe,stroke:#7c3aed,color:#3b0764
    classDef output fill:#dcfce7,stroke:#16a34a,color:#14532d
    classDef external fill:#f3f4f6,stroke:#6b7280,color:#374151
```

How phase 2 is built:

- `src-tauri/src/usage.rs` takes each ticket's latest harness session from `task_harness_sessions`
  (the same table Resume uses), finds its file with the existing transcript helpers, and reads
  only the **last 512 KB** of it.
- Claude: context in use = the last assistant message's input + cache-creation + cache-read +
  output tokens. Claude Code does not write the window size or its 5-hour / weekly limits to
  disk, so the panel shows the token count with no percentage, and "at limit" comes from
  the terminal.
- Codex: the last `token_count` event gives tokens, `model_context_window` (so a %), and
  `rate_limits.primary/secondary` (used %, window, reset time) when Codex reports them.
- Antigravity: no usage on disk; terminal state only.
- The panel polls every 60 s while it is visible, and only in Advanced mode on boards with
  Terminal & agents on.

Legend: grey = files written by other tools, purple = data we already have, blue = new code,
green = what the person sees. The panel only reads these files; it sends nothing anywhere.
Numbers a harness does not report are shown as "—", never guessed.

## Decisions taken (phase 1)

- **Per device, not per board**: the mode describes the person at this computer, the board
  features describe the work. Stored in localStorage (`jefecito.appMode`).
- **Default Advanced**: existing users see no change until they pick Light.
- **Light keeps Plans, Epics and images (Screens tab)**: all are useful for plain task
  management, and anyone may want to attach a picture to a ticket; boards can still switch
  them off.
- **Asked on first run**: the first launch on a device shows "How will you use Jefecito?" before the board, and the answer is stored. Existing installs have no stored mode either, so they are asked once too; nothing else about their boards changes.
- **Board settings show the board's own switches**, with a note when Light hides some of
  them, so turning a box on never looks broken.
