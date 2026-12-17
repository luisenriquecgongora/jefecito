import type {
  CopyMode,
  GitCommit,
  Project,
  ProjectStatus,
  Task,
  TaskApproval,
  TaskEvent,
  TicketUpdateCategory,
  TicketUpdateItem,
} from "./types";

export interface ParsedNoteEntry {
  timestamp: string;
  body: string;
}

export interface CopyPromptContext {
  project?: Project | null;
  statusMap: Record<string, ProjectStatus>;
  events: TaskEvent[];
  gitHistory: GitCommit[];
  approvals: TaskApproval[];
}

export function slugify(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30);
}

export function formatRelativeTime(iso?: string | null, nowMs: number = Date.now()): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  const diffSec = Math.round((nowMs - ms) / 1000);
  if (diffSec < 45) return "just now";
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  const diffMon = Math.round(diffDay / 30);
  if (diffMon < 12) return `${diffMon}mo ago`;
  return `${Math.round(diffDay / 365)}y ago`;
}

function normalizeForDedup(text: string): string {
  return text.replace(/^\[[^\]]+\]\s*/, "").replace(/\s+/g, " ").trim().toLowerCase();
}

function toEpoch(iso?: string | null): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

function truncateText(text: string, maxChars: number): { text: string; truncated: boolean } {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return { text: trimmed, truncated: false };
  return { text: trimmed.slice(0, Math.max(0, maxChars - 1)).trimEnd() + "…", truncated: true };
}

export function parseTaskNoteEntries(notes: string, fallbackTimestamp = ""): ParsedNoteEntry[] {
  const raw = (notes || "").trim();
  if (!raw) return [];
  const lines = raw.split(/\r?\n/);
  const tsPattern = /^\[(\d{4}-\d{2}-\d{2}T[^\]]+)\]\s*(.*)$/;
  const entries: ParsedNoteEntry[] = [];
  let current: ParsedNoteEntry | null = null;

  for (const line of lines) {
    const match = line.match(tsPattern);
    if (match) {
      if (current && current.body.trim()) {
        entries.push({ timestamp: current.timestamp, body: current.body.trim() });
      }
      current = { timestamp: match[1].trim(), body: match[2] || "" };
    } else if (current) {
      current.body = current.body ? `${current.body}\n${line}` : line;
    } else if (line.trim()) {
      current = { timestamp: fallbackTimestamp, body: line };
    }
  }
  if (current && current.body.trim()) {
    entries.push({ timestamp: current.timestamp, body: current.body.trim() });
  }
  return entries;
}

export function isCommitLinkedToTask(commit: GitCommit, task: Task): boolean {
  if (commit.isBase) return false;
  const idLower = task.id.toLowerCase();
  const subject = (commit.subject || "").toLowerCase();
  const refs = (commit.refs || "").toLowerCase();
  if (subject.includes(idLower) || refs.includes(idLower)) return true;
  const taskBranch = (task.branch || "").trim();
  if (taskBranch && commit.branch === taskBranch) return true;
  return false;
}

function statusLabel(statusMap: Record<string, ProjectStatus>, key?: string | null): string {
  if (!key) return "-";
  return statusMap[key]?.label || key;
}

export function buildLatestUpdates(
  task: Task,
  events: TaskEvent[],
  gitHistory: GitCommit[],
  approvals: TaskApproval[],
  statusMap: Record<string, ProjectStatus>,
): TicketUpdateItem[] {
  const items: TicketUpdateItem[] = [];
  const taskApprovals = approvals.filter(a => a.taskId === task.id);
  const hasRichApprovals = taskApprovals.length > 0;
  const seenNoteNorms = new Set<string>();

  // 1. Structured task events from SQLite
  let lastEmptyUpdateEpoch = 0;
  for (const ev of events) {
    const type = (ev.eventType || "").toLowerCase();
    const noteText = (ev.note || "").trim();

    if (hasRichApprovals && (type === "gate_requested" || type === "gate_approved" || type === "gate_rejected")) {
      continue;
    }

    if (type === "status_changed") {
      const fromLbl = statusLabel(statusMap, ev.fromStatus);
      const toLbl = statusLabel(statusMap, ev.toStatus);
      const toMeta = ev.toStatus ? statusMap[ev.toStatus] : undefined;
      const badgeTone = toMeta?.isDone
        ? "success"
        : toMeta?.isCancelled
          ? "neutral"
          : ev.toStatus === "blocked"
            ? "danger"
            : "accent";
      items.push({
        id: `ev-${ev.id}`,
        category: "status",
        title: `Moved ${fromLbl} → ${toLbl}`,
        body: noteText,
        actor: ev.actor || "user",
        harness: ev.harness || "ui",
        timestamp: ev.createdAt,
        badge: toLbl,
        badgeTone,
      });
      if (noteText) seenNoteNorms.add(normalizeForDedup(noteText));
    } else if (type === "note") {
      const cleaned = noteText.replace(/^\[[^\]]+\]\s*/, "").trim() || noteText;
      if (cleaned) seenNoteNorms.add(normalizeForDedup(cleaned));
      items.push({
        id: `ev-${ev.id}`,
        category: "note",
        title: "Progress note",
        body: cleaned,
        actor: ev.actor || "user",
        harness: ev.harness || "ui",
        timestamp: ev.createdAt,
        badge: "NOTE",
        badgeTone: "info",
      });
    } else if (type === "limit_reached" || type === "handoff") {
      const limit = type === "limit_reached";
      items.push({
        id: `ev-${ev.id}`,
        category: "note",
        title: limit ? "Usage limit reached" : "Handed off",
        body: noteText,
        actor: ev.actor || "jefecito",
        harness: ev.harness || "",
        timestamp: ev.createdAt,
        badge: limit ? "LIMIT" : "HAND-OFF",
        badgeTone: limit ? "danger" : "accent",
      });
    } else if (type === "claimed") {
      items.push({
        id: `ev-${ev.id}`,
        category: "claim",
        title: `Claimed by ${ev.actor || "agent"}`,
        body: noteText,
        actor: ev.actor || "agent",
        harness: ev.harness || "cli",
        timestamp: ev.createdAt,
        badge: "CLAIMED",
        badgeTone: "accent",
      });
    } else if (type === "created") {
      items.push({
        id: `ev-${ev.id}`,
        category: "created",
        title: "Ticket created",
        body: ev.toStatus ? `Initial status: ${statusLabel(statusMap, ev.toStatus)}` : noteText,
        actor: ev.actor || "user",
        harness: ev.harness || "ui",
        timestamp: ev.createdAt,
        badge: "CREATED",
        badgeTone: "neutral",
      });
    } else if (type === "gate_requested" || type === "gate_approved" || type === "gate_rejected") {
      const tone = type === "gate_approved" ? "success" : type === "gate_rejected" ? "danger" : "warn";
      const label = type === "gate_approved" ? "Gate approved" : type === "gate_rejected" ? "Changes requested" : "Gate requested";
      items.push({
        id: `ev-${ev.id}`,
        category: "gate",
        title: label,
        body: noteText,
        actor: ev.actor || "user",
        harness: ev.harness || "ui",
        timestamp: ev.createdAt,
        badge: type === "gate_approved" ? "APPROVED" : type === "gate_rejected" ? "REJECTED" : "PENDING",
        badgeTone: tone,
      });
    } else {
      // Collapse rapid legacy empty "updated" events to keep the feed high-signal
      const ep = toEpoch(ev.createdAt);
      if (!noteText && lastEmptyUpdateEpoch && Math.abs(lastEmptyUpdateEpoch - ep) < 60_000) {
        continue;
      }
      if (!noteText) lastEmptyUpdateEpoch = ep;
      items.push({
        id: `ev-${ev.id}`,
        category: "update",
        title: noteText ? "Ticket updated" : "Fields edited",
        body: noteText,
        actor: ev.actor || "user",
        harness: ev.harness || "ui",
        timestamp: ev.createdAt,
        badge: "UPDATE",
        badgeTone: "neutral",
      });
    }
  }

  // 2. Work log / notes parsed from task.notes (deduplicated against note events)
  const noteEntries = parseTaskNoteEntries(task.notes, task.updatedAt || task.createdAt);
  noteEntries.forEach((entry, idx) => {
    const norm = normalizeForDedup(entry.body);
    if (!norm || seenNoteNorms.has(norm)) return;
    seenNoteNorms.add(norm);
    items.push({
      id: `note-${idx}-${entry.timestamp || "na"}`,
      category: "note",
      title: "Work log entry",
      body: entry.body,
      actor: task.claimedBy || task.owner || "user",
      harness: task.sourceHarness || "notes",
      timestamp: entry.timestamp || task.updatedAt || task.createdAt,
      badge: "NOTE",
      badgeTone: "info",
    });
  });

  // 3. Rich approval gates (pending / approved / rejected with reviewer feedback)
  for (const ap of taskApprovals) {
    const status = (ap.status || "pending").toLowerCase();
    const target = ap.targetBranch || ap.gateKey;
    const isApproved = status === "approved";
    const isRejected = status === "rejected";
    const bodyParts: string[] = [];
    if (ap.summary?.trim()) bodyParts.push(ap.summary.trim());
    if (ap.decisionNote?.trim()) {
      bodyParts.push(`${isRejected ? "Feedback" : "Decision note"}: ${ap.decisionNote.trim()}`);
    }
    items.push({
      id: `gate-${ap.id}`,
      category: "gate",
      title: isApproved
        ? `Gate approved → ${target}`
        : isRejected
          ? `Changes requested → ${target}`
          : `Approval gate pending → ${target}`,
      body: bodyParts.join("\n"),
      actor: (isApproved || isRejected ? ap.decidedBy : ap.requestedBy) || "user",
      harness: isApproved || isRejected ? "ui" : ap.requestedHarness || "cli",
      timestamp: (isApproved || isRejected ? ap.decidedAt : ap.createdAt) || ap.createdAt,
      meta: [ap.gateKey, ap.commitSha ? `sha ${ap.commitSha}` : ""].filter(Boolean).join(" · "),
      badge: isApproved ? "APPROVED" : isRejected ? "CHANGES" : "PENDING",
      badgeTone: isApproved ? "success" : isRejected ? "danger" : "warn",
    });
  }

  // 4. Linked git commits (matching ticket ID or on the task's branch)
  const linkedCommits = gitHistory.filter(c => isCommitLinkedToTask(c, task));
  for (const c of linkedCommits) {
    const sha = c.shortHash || c.short_hash || (c.hash ? c.hash.slice(0, 7) : "");
    items.push({
      id: `git-${c.hash}-${c.branch}`,
      category: "commit",
      title: c.subject || "(commit)",
      body: "",
      actor: c.author || "git",
      harness: "git",
      timestamp: c.date || "",
      meta: [c.branch ? `⎇ ${c.branch}` : "", c.refs || ""].filter(Boolean).join(" · "),
      badge: sha || "COMMIT",
      badgeTone: "info",
    });
  }

  items.sort((a, b) => {
    const diff = toEpoch(b.timestamp) - toEpoch(a.timestamp);
    if (diff !== 0) return diff;
    return a.id.localeCompare(b.id);
  });

  return items;
}

/** UI changes must leave before/after screenshots on the ticket, so reviewers can see them. */
export function appendUiScreenshotRule(lines: string[], t: Task) {
  lines.push(
    "",
    "UI Changes: Before/After Screenshots (required when anything visible changes):",
    "- Before editing UI (pages, components, styles, layout, copy), capture the current screen; after the change, capture the same screen in the same state and size.",
    "- Run the app locally and capture with whatever you have: a browser automation tool (Playwright/Chrome), the app's own screenshot script, or the OS screenshot tool. Save PNGs outside the repo; never commit them.",
    `- Attach them to the ticket:  jefecito shot add ${t.id} <before.png> --before --caption "<screen + state>"`,
    `                              jefecito shot add ${t.id} <after.png> --after --caption "<screen + state>"`,
    `- Check what is attached:     jefecito shot list ${t.id}`,
    "- If the UI cannot be run or captured, say so and why in the ticket note instead of skipping silently.",
  );
}

/** Plans live on the ticket (Plan tab), so people and the next agent find them without the chat. */
export function appendPlanRule(lines: string[], t: Task) {
  lines.push(
    "",
    "Plans: Save to the Ticket (required whenever you write a plan, proposal or design):",
    `- Store it in the ticket's Plan tab, not only in chat or a repo file:  jefecito plan ${t.id} --file <plan.md> --reason "<why>"   (or --file - to read stdin)`,
    "- Update it there whenever the plan changes; a plan kept in a repo doc is copied to the Plan tab too.",
    "- Every save is kept as a version, shown with its reason. Always say why it changed (--reason). A correction or addition to the current plan: add --amend (Amend 1.1, 1.2...). A different approach or a rewrite: add --new-version (Plan 2, Plan 3).",
    `- Check what is stored:        jefecito plan ${t.id} --raw`,
  );
}

/**
 * Research room: when a person turned the board's curiosity switch on, agents may write down ideas
 * beyond the ticket as proposals. Proposals only: no code, branches or merges for them.
 */
export function appendCuriosityRule(lines: string[], p?: Project | null) {
  if (!p?.curiosityEnabled) return;
  const topics = (p.curiosityTopics || "").split("\n").map(x => x.trim()).filter(Boolean);
  lines.push(
    "",
    "Research Room (curiosity switch is on for this board):",
    "- If you notice something worth exploring beyond this ticket, file it as a proposal instead of doing it:",
    `  jefecito propose "<title>" -d "<why, what you saw, how to check it>" --project ${p.id}`,
    `- Proposals only: never start, branch, commit or merge for one. A person reviews it in the Research lab. At most ${p.curiosityBudget ?? 3} per day on this board; a refusal means the budget is used up.`,
  );
  if (topics.length) lines.push(`- Topics this board cares about: ${topics.join("; ")}`);
}

/** Steps (nodes) on the ticket: agents work through them in order and tick them off, so progress shows on the card. */
export function appendStepRule(lines: string[], t: Task) {
  const total = t.stepCount || 0;
  lines.push("", "Steps: Work Step by Step (shown as nodes on the ticket and card):");
  if (total > 0) {
    lines.push(
      `- This ticket has ${total} step${total === 1 ? "" : "s"} (${t.stepDone || 0} done). Read them first:  jefecito step list ${t.id}`,
      "- Do them in order. Mark each one as you go:  jefecito step start <ST-id>   then   jefecito step done <ST-id> --note \"what changed\"",
    );
  } else {
    lines.push(`- For work with several parts, add the steps before you start:  jefecito step add ${t.id} "<step>"`);
    lines.push("- Mark each one as you go:  jefecito step start <ST-id>   then   jefecito step done <ST-id> --note \"what changed\"");
  }
  lines.push("- Skip a step that turned out unnecessary (jefecito step skip <ST-id> --note \"why\"); add steps you discover.");
}

function appendWorkflowGuardrails(lines: string[], t: Task, p?: Project | null) {
  const protBranches = (p?.protectedBranches || "")
    .split(",")
    .map(s => s.trim())
    .filter(Boolean);
  const hasPolicy = Boolean(p?.workflowPolicy?.trim() || protBranches.length || p?.devBranch?.trim());
  if (!hasPolicy) return;
  lines.push("", "Project Workflow & Autonomy Guardrails:");
  if (p?.devBranch?.trim()) {
    lines.push(`- Autonomous integration branch: ${p.devBranch.trim()}`);
  }
  if (protBranches.length) {
    lines.push(`- HARD STOP (Human confirmation required): ${protBranches.join(", ")}`);
    lines.push(`- Before merging/pushing to [${protBranches.join(", ")}], run:`);
    lines.push(`  jefecito gate request ${t.id} --gate merge_prod --branch ${protBranches[0]} --summary "summary + verification"`);
    lines.push(`  Then STOP and wait for explicit human approval in Jefecito (verify via: jefecito gate check ${t.id} --branch ${protBranches[0]}).`);
  }
  if (p?.workflowPolicy?.trim()) {
    lines.push("- Project rules:");
    for (const ruleLine of p.workflowPolicy.trim().split("\n")) {
      lines.push(`  ${ruleLine}`);
    }
  }
}

function categoryTag(category: TicketUpdateCategory): string {
  switch (category) {
    case "status": return "STATUS";
    case "note": return "NOTE";
    case "commit": return "COMMIT";
    case "gate": return "GATE";
    case "claim": return "CLAIM";
    case "created": return "CREATED";
    default: return "UPDATE";
  }
}

function orderedProjectStatuses(ctx: CopyPromptContext): ProjectStatus[] {
  const list = ctx.project?.statuses?.length
    ? ctx.project.statuses
    : Object.values(ctx.statusMap || {});
  return [...list].sort((a, b) => a.position - b.position || a.key.localeCompare(b.key));
}

function intermediateReviewStatuses(statuses: ProjectStatus[]): ProjectStatus[] {
  const inProgPos = statuses.find(s => s.key === "in_progress")?.position ?? -1;
  const donePos = statuses.find(s => s.isDone || s.key === "done")?.position ?? Number.MAX_SAFE_INTEGER;
  return statuses.filter(
    s =>
      s.position > inProgPos &&
      s.position < donePos &&
      !s.isDone &&
      !s.isCancelled &&
      s.key !== "blocked",
  );
}

function buildStatusCompletionLines(
  taskId: string,
  ctx: CopyPromptContext,
  opts: { prefix?: string; extraFlags?: string } = {},
): string[] {
  const pre = opts.prefix ?? "- ";
  const flags = opts.extraFlags ? ` ${opts.extraFlags}` : "";
  const statuses = orderedProjectStatuses(ctx);
  const reviewCols = intermediateReviewStatuses(statuses);

  if (reviewCols.length >= 2) {
    const first = reviewCols[0];
    const devCol = reviewCols.find(s => /dev/i.test(s.key) || /\bdev\b/i.test(s.label));
    const last = reviewCols[reviewCols.length - 1];
    const pipeline = reviewCols.map(s => `${s.key} (${s.label})`).join(" -> ");
    const out: string[] = [
      `${pre}Board review pipeline: ${pipeline} -> done`,
      `${pre}When ready on branch: jefecito status ${taskId} ${first.key}${flags} --note "summary of changes & verification"`,
    ];
    if (devCol && devCol.key !== first.key) {
      out.push(
        `${pre}When integrated in dev: jefecito status ${taskId} ${devCol.key}${flags} --note "summary of changes & verification"`,
      );
    }
    out.push(
      `${pre}Do NOT run \`jefecito done\` while work is only on a branch or dev — \`done\` is only after \`${last.key}\` (${last.label}).`,
    );
    return out;
  }

  if (reviewCols.length === 1) {
    const only = reviewCols[0];
    const cmd = only.key === "review" ? `jefecito review ${taskId}` : `jefecito status ${taskId} ${only.key}`;
    return [
      `${pre}Ready for review: ${cmd}${flags} --note "summary of changes & verification"`,
      `${pre}Only when accepted/complete: jefecito done ${taskId}${flags} --note "summary of changes & verification"`,
    ];
  }

  return [
    `${pre}When done:     jefecito done ${taskId}${flags} --note "summary of changes & verification"`,
  ];
}

function formatContinuationPrompt(t: Task, ctx: CopyPromptContext): string {
  const p = ctx.project;
  const folder = t.repoPath || p?.primaryPath || "";
  const branchName = t.branch || `feat/${t.id}-${slugify(t.title)}`;
  const statusLbl = statusLabel(ctx.statusMap, t.status);
  const updates = buildLatestUpdates(t, ctx.events, ctx.gitHistory, ctx.approvals, ctx.statusMap);
  const nonCommitUpdates = updates.filter(u => u.category !== "commit");
  const linkedCommits = ctx.gitHistory.filter(c => isCommitLinkedToTask(c, t));
  const taskApprovals = ctx.approvals.filter(a => a.taskId === t.id);

  const lines: string[] = [
    `# CONTINUATION & HANDOFF PROMPT — ${t.id}`,
    "",
    `You are resuming work in progress on Jefecito ticket ${t.id}: ${t.title}.`,
    "Do NOT restart from scratch or re-litigate completed work. First ground yourself in the current repo/git state and the latest updates below, then continue cleanly from the latest checkpoint.",
    "",
    "## 1. Objective & Task Metadata",
    `- Ticket ID: ${t.id}`,
    `- Title: ${t.title}`,
    `- Current Status: ${statusLbl} (${t.status})`,
    `- Priority: ${t.priority}`,
    `- Project: ${p?.name || t.projectId}`,
    `- Repo / Folder (cwd): ${folder || "(none - confirm correct project folder in current workspace)"}`,
    `- Target Branch: ${branchName}`,
  ];

  if (t.claimedBy || t.sourceHarness) {
    lines.push(`- Claimed By / Harness: ${t.claimedBy || "(unassigned)"} / ${t.sourceHarness || "manual"}`);
  }
  lines.push(`- Last Updated: ${t.updatedAt || t.createdAt}`);
  if (t.description?.trim()) {
    lines.push(`- Description:\n  ${t.description.trim().replace(/\r?\n/g, "\n  ")}`);
  }
  if (t.acceptance?.trim()) {
    lines.push(`- Acceptance Criteria (Definition of Done):\n  ${t.acceptance.trim().replace(/\r?\n/g, "\n  ")}`);
  }

  lines.push("", "## 2. Latest Updates & Progress So Far");
  const latestUpdate = updates[0];
  if (latestUpdate) {
    const detail = latestUpdate.body ? ` — ${truncateText(latestUpdate.body.replace(/\s+/g, " "), 220).text}` : "";
    lines.push(`- Latest update: [${latestUpdate.timestamp || "recent"}] [${categoryTag(latestUpdate.category)}] ${latestUpdate.title}${detail}`);
  } else {
    lines.push("- No prior updates logged yet.");
  }

  const timelineSlice = nonCommitUpdates.slice(0, 12);
  if (timelineSlice.length > 0) {
    lines.push("- Recent ticket activity (newest first):");
    for (const item of timelineSlice) {
      const bodyPreview = item.body ? ` — ${truncateText(item.body.replace(/\s+/g, " "), 200).text}` : "";
      const actorStr = [item.actor, item.harness].filter(Boolean).join("/");
      lines.push(`  - [${item.timestamp || "-"}] [${categoryTag(item.category)}] ${item.title}${actorStr ? ` (${actorStr})` : ""}${bodyPreview}`);
    }
    if (nonCommitUpdates.length > timelineSlice.length) {
      lines.push(`  - ... (${nonCommitUpdates.length - timelineSlice.length} older updates omitted; run \`jefecito show ${t.id}\` for full history)`);
    }
  }

  if (t.notes?.trim()) {
    const bounded = truncateText(t.notes, 1600);
    lines.push("", "- Work Log / Notes (decisions, findings, blockers, resume points):");
    for (const noteLine of bounded.text.split(/\r?\n/)) {
      lines.push(`  ${noteLine}`);
    }
    if (bounded.truncated) {
      lines.push(`  (truncated; run \`jefecito show ${t.id}\` for complete notes)`);
    }
  }

  lines.push(
    "",
    "## 3. Concrete Code & Git State",
    `- Branch: ${branchName}`,
    `- Repo: ${folder || "(confirm folder)"}`,
  );
  if (linkedCommits.length > 0) {
    lines.push("- Linked / branch commits (newest first):");
    for (const c of linkedCommits.slice(0, 8)) {
      const sha = c.shortHash || c.short_hash || (c.hash ? c.hash.slice(0, 7) : "");
      lines.push(`  - ${sha} (${c.date || "-"}, ${c.author}, ${c.branch}): ${c.subject}`);
    }
    if (linkedCommits.length > 8) {
      lines.push(`  - ... (${linkedCommits.length - 8} more commits on branch)`);
    }
  } else {
    lines.push("- Linked commits: none detected in local git log yet.");
  }
  lines.push("- Grounding check before editing: run `git status`, `git diff --stat`, and `git log -n 5 --oneline` in the target repo.");

  if (taskApprovals.length > 0) {
    lines.push("", "## 4. Approval Gates & Review Feedback");
    for (const ap of taskApprovals.slice(0, 5)) {
      const shaInfo = ap.commitSha ? ` sha=${ap.commitSha}` : "";
      lines.push(`- [${ap.status.toUpperCase()}] ${ap.gateKey} -> ${ap.targetBranch || "(branch)"}${shaInfo}: ${ap.summary || "(no summary)"}`);
      if (ap.decisionNote?.trim()) {
        lines.push(`  Human feedback (${ap.decidedBy || "reviewer"}): ${ap.decisionNote.trim()}`);
      }
    }
  }

  appendWorkflowGuardrails(lines, t, p);
  appendPlanRule(lines, t);
  appendStepRule(lines, t);
  appendCuriosityRule(lines, p);
  appendUiScreenshotRule(lines, t);

  lines.push(
    "",
    "## Continuation Protocol & Immediate Next Steps",
    `1. Inspect current git/workspace state in ${folder || "[confirm project folder]"} and review the latest updates & commits above.`,
    "2. Identify remaining gaps against the Acceptance Criteria, open blockers, or review feedback.",
    "3. Continue implementation cleanly from the latest checkpoint without redoing completed work.",
    `4. Commit standard: <type>(<scope>): [${t.id}] <imperative description> (trailer: Ref: ${t.id}).`,
    "5. Run project verification/tests and confirm all checks pass before concluding.",
    "6. Keep Jefecito updated with concrete evidence:",
    `   - Progress update: jefecito note ${t.id} --append --note "what changed + verification evidence"`,
    `   - If blocked:      jefecito block ${t.id} --note "exact blocker & what was tried"`,
    ...buildStatusCompletionLines(t.id, ctx, { prefix: "   - " }),
    `   - If stopping early: jefecito note ${t.id} --append --note "Resume point: <exact next step & files>"`,
    `   - Live full state: jefecito show ${t.id}`,
  );

  return lines.join("\n");
}

/** Label, contents and best use of each copy mode, shown as tooltips/hints in the task detail. */
export const COPY_MODE_INFO: Record<CopyMode, { label: string; contains: string; useWhen: string }> = {
  ref: {
    label: "Copy: ref only",
    contains: "Ticket facts only: ID, title, description, status, priority, project, repo, branch, acceptance, notes. No agent instructions.",
    useWhen: "Pasting the ticket for a person: chat, PR description, commit body, review comment, or a quick lookup.",
  },
  prompt: {
    label: "Copy: prompt",
    contains: "Ticket facts plus coding-agent instructions: folder, branch and commit standards, workflow guardrails, and the jefecito start/block/done commands.",
    useWhen: "Starting a fresh agent session (Claude Code, Codex, Cursor...) on a ticket nobody has worked on yet.",
  },
  continuation: {
    label: "Copy: continuation prompt",
    contains: "Resume brief: objective, latest updates and progress, linked commits, gate feedback, and an instruction not to restart from scratch.",
    useWhen: "Picking up a ticket already in progress: after a context reset, a crashed session, or switching to another agent.",
  },
  handoff: {
    label: "Copy: prompt + reference",
    contains: "Everything in \"prompt\" plus a reference block (task ID, project, folder, status, and `jefecito show` to fetch the latest details).",
    useWhen: "Handing the ticket to another agent or teammate who should look up its current state themselves.",
  },
  coordinator: {
    label: "Copy: coordinator full",
    contains: "Everything in \"prompt + reference\" plus the claim/note/block/done procedure with --harness/--actor and the recent event log.",
    useWhen: "An orchestrator or long-running agent that must claim the ticket and keep Jefecito updated with progress notes across sessions.",
  },
};

export function copyModeTooltip(mode: CopyMode): string {
  const info = COPY_MODE_INFO[mode];
  return `${info.label}\n\nContains: ${info.contains}\n\nUse when: ${info.useWhen}`;
}

export function formatTaskCopyText(t: Task, mode: CopyMode, ctx: CopyPromptContext): string {
  if (mode === "continuation") {
    return formatContinuationPrompt(t, ctx);
  }

  const p = ctx.project;
  const folder = t.repoPath || p?.primaryPath || "";
  const branchName = t.branch || `feat/${t.id}-${slugify(t.title)}`;
  const lines: string[] = [
    `Jefecito task: ${t.id}`,
    `Title: ${t.title}`,
  ];
  if (t.preferredHarness) {
    lines.push(`Assigned Harness: ${t.preferredHarness}${t.preferredModel ? ` (${t.preferredModel})` : ""}`);
  }
  if (t.description) lines.push(`Description: ${t.description}`);
  lines.push(
    `Status: ${statusLabel(ctx.statusMap, t.status)}`,
    `Priority: ${t.priority}`,
    `Project: ${p?.name || t.projectId}`,
    `Project folder: ${p?.primaryPath || "(none)"}`,
    `Repo/folder: ${folder || "(none - confirm correct project folder in current workspace)"}`,
    `Branch: ${branchName}`,
  );
  if (t.acceptance) lines.push(`Acceptance: ${t.acceptance}`);
  if (t.notes) lines.push(`Notes: ${t.notes}`);
  if (mode === "ref") return lines.join("\n");

  lines.push(
    "",
    "Prompt for coding agent:",
    `Work on Jefecito task ${t.id}: ${t.title}.`,
    `Use folder/cwd: ${folder || "[confirm correct folder]"}. If inside current workspace, use it as project location.`,
    `Git branch standard: ${branchName}`,
    `Commit message standard: <type>(<scope>): [${t.id}] <imperative description>`,
    `Commit footer trailer: Ref: ${t.id}`,
  );

  appendWorkflowGuardrails(lines, t, p);
  appendPlanRule(lines, t);
  appendStepRule(lines, t);
  appendCuriosityRule(lines, p);
  appendUiScreenshotRule(lines, t);

  lines.push(
    "",
    "Ticket Status Updates (run via terminal as you progress):",
    `- When starting: jefecito start ${t.id}`,
    `- If blocked:    jefecito block ${t.id} --note "reason"`,
    `- Sub-tickets:   jefecito add "<title>" --parent ${t.id} --assign-harness emiliano --assign-model <model>  (route simple/boilerplate subtasks to Emiliano local models, or agy/opencode/claude/codex to conserve cloud quota)`,
    ...buildStatusCompletionLines(t.id, ctx, { prefix: "- " }),
    "",
    "Read task details, implement/fix, run relevant verification, and report what changed."
  );

  if (mode === "handoff" || mode === "coordinator") {
    lines.push(
      "",
      "Reference/context:",
      `- Task ID: ${t.id}`,
      `- Project: ${p?.name || t.projectId}`,
      `- Folder: ${folder || "(confirm)"}`,
      `- Status/Priority: ${t.status} / ${t.priority}`,
      `- Latest details: jefecito show ${t.id}`,
    );
  }
  if (mode === "coordinator") {
    const recent = ctx.events.slice(0, 8).map(ev => `- ${ev.createdAt} ${ev.eventType} ${ev.actor}/${ev.harness}${ev.note ? ": " + ev.note : ""}`);
    lines.push(
      "",
      "Coordinator procedure (update Jefecito, not just terminal):",
      `- Claim/start: jefecito claim ${t.id} --harness <agent> --actor <agent> && jefecito start ${t.id} --harness <agent> --actor <agent>`,
      `- Progress note: jefecito note ${t.id} --append --harness <agent> --actor <agent> --note "analysis/progress..."`,
      `- Blocked: jefecito block ${t.id} --harness <agent> --actor <agent> --note "reason"`,
      ...buildStatusCompletionLines(t.id, ctx, { prefix: "- ", extraFlags: "--harness <agent> --actor <agent>" }),
      "- Record in task notes: theme/scope, analysis/findings, files changed, commands/tests run, screenshots/artifacts paths, open risks, next step.",
      "- If task stops/resumes: add a note with current state and resume point before ending session.",
    );
    if (recent.length) {
      lines.push("", "Recent events:", ...recent);
    }
  }
  return lines.join("\n");
}
