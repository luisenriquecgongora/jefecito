import test from "node:test";
import assert from "node:assert/strict";
import {
  buildLatestUpdates,
  formatRelativeTime,
  formatTaskCopyText,
  isCommitLinkedToTask,
  parseTaskNoteEntries,
} from "../src/ticketUpdates.ts";
import type { GitCommit, Project, ProjectStatus, Task, TaskApproval, TaskEvent } from "../src/types.ts";

const STATUS_MAP: Record<string, ProjectStatus> = {
  ready: { key: "ready", label: "To Do", color: "#2F5DA9", description: "", position: 1, isDone: false, isCancelled: false, wipLimit: 0 },
  in_progress: { key: "in_progress", label: "In Progress", color: "#C2410C", description: "", position: 2, isDone: false, isCancelled: false, wipLimit: 0 },
  review: { key: "review", label: "Review", color: "#805AD5", description: "", position: 3, isDone: false, isCancelled: false, wipLimit: 0 },
  done: { key: "done", label: "Done", color: "#2F7A4F", description: "", position: 4, isDone: true, isCancelled: false, wipLimit: 0 },
};

const SAMPLE_PROJECT: Project = {
  id: "PRJ-1",
  name: "Jefecito",
  description: "Command board",
  ticketPrefix: "JEF",
  workflowPolicy: "- Run verify before merging to dev.\n- Confirm before master.",
  workflowMode: "auto_dev_confirm_prod",
  devBranch: "dev",
  protectedBranches: "main,master",
  createdAt: "2026-11-01T10:00:00Z",
  updatedAt: "2026-12-01T12:00:00Z",
  primaryPath: "/workspace/jefecito",
  paths: ["/workspace/jefecito"],
  statuses: Object.values(STATUS_MAP),
};

const SAMPLE_TASK: Task = {
  id: "JEF-99AA11BB",
  projectId: "PRJ-1",
  title: "Add continuation prompt and latest updates tab",
  description: "Enable structured agent handoff prompts with ticket progress.",
  status: "in_progress",
  priority: "P1",
  kind: "task",
  repoPath: "/workspace/jefecito",
  branch: "feat/JEF-99AA11BB-continuation-prompt",
  owner: "arturo",
  sourceHarness: "claude",
  sessionId: "sess-1",
  acceptance: "1. Continuation prompt includes updates.\n2. Ticket detail has Latest Updates tab.",
  notes: [
    "[2026-12-01T10:15:00Z] Added backend add_task_note command",
    "[2026-12-01T11:30:00Z] Resume point: wire Latest Updates tab into detail panel",
  ].join("\n"),
  claimedBy: "agent-a",
  leaseExpiresAt: null,
  createdAt: "2026-12-01T09:00:00Z",
  updatedAt: "2026-12-01T11:30:00Z",
  startedAt: "2026-12-01T09:30:00Z",
  completedAt: null,
};

const SAMPLE_EVENTS: TaskEvent[] = [
  {
    id: 4,
    taskId: "JEF-99AA11BB",
    eventType: "note",
    fromStatus: "in_progress",
    toStatus: "in_progress",
    actor: "agent-a",
    harness: "cli",
    note: "Resume point: wire Latest Updates tab into detail panel",
    createdAt: "2026-12-01T11:30:00Z",
  },
  {
    id: 3,
    taskId: "JEF-99AA11BB",
    eventType: "status_changed",
    fromStatus: "ready",
    toStatus: "in_progress",
    actor: "agent-a",
    harness: "cli",
    note: "",
    createdAt: "2026-12-01T09:30:00Z",
  },
  {
    id: 2,
    taskId: "JEF-99AA11BB",
    eventType: "gate_rejected",
    fromStatus: "in_progress",
    toStatus: "in_progress",
    actor: "user",
    harness: "ui",
    note: "gate=merge_prod branch=master Add unit tests first",
    createdAt: "2026-12-01T11:45:00Z",
  },
  {
    id: 1,
    taskId: "JEF-99AA11BB",
    eventType: "created",
    fromStatus: null,
    toStatus: "ready",
    actor: "user",
    harness: "ui",
    note: "",
    createdAt: "2026-12-01T09:00:00Z",
  },
];

const SAMPLE_COMMITS: GitCommit[] = [
  {
    hash: "abc1234567890",
    shortHash: "abc1234",
    author: "Dev",
    date: "2026-12-01T11:10:00Z",
    subject: "feat(db): [JEF-99AA11BB] log task note events and field diffs",
    refs: "HEAD -> feat/JEF-99AA11BB-continuation-prompt",
    branch: "feat/JEF-99AA11BB-continuation-prompt",
  },
  {
    hash: "fff9999999999",
    shortHash: "fff9999",
    author: "Other",
    date: "2026-12-01T08:00:00Z",
    subject: "chore: unrelated repo commit",
    refs: "",
    branch: "main",
  },
];

const SAMPLE_APPROVALS: TaskApproval[] = [
  {
    id: "APR-1111",
    taskId: "JEF-99AA11BB",
    projectId: "PRJ-1",
    gateKey: "merge_prod",
    targetBranch: "master",
    commitSha: "abc1234",
    status: "rejected",
    summary: "Ready for master merge",
    diffStat: "2 files changed",
    requestedBy: "agent-a",
    requestedHarness: "cli",
    decidedBy: "arturo",
    decisionNote: "Add unit tests before merging to master",
    createdAt: "2026-12-01T11:40:00Z",
    decidedAt: "2026-12-01T11:45:00Z",
  },
];

test("parseTaskNoteEntries parses timestamped and multiline notes", () => {
  const entries = parseTaskNoteEntries(
    "[2026-12-01T10:00:00Z] First line\ncontinuation line\n[2026-12-01T11:00:00Z] Second note",
  );
  assert.equal(entries.length, 2);
  assert.equal(entries[0].timestamp, "2026-12-01T10:00:00Z");
  assert.equal(entries[0].body, "First line\ncontinuation line");
  assert.equal(entries[1].body, "Second note");
});

test("buildLatestUpdates unifies events, notes, gates, and linked commits without duplicates", () => {
  const updates = buildLatestUpdates(
    SAMPLE_TASK,
    SAMPLE_EVENTS,
    SAMPLE_COMMITS,
    SAMPLE_APPROVALS,
    STATUS_MAP,
  );

  // Should sort newest first (gate rejection at 11:45 is first)
  assert.equal(updates[0].category, "gate");
  assert.match(updates[0].body, /Add unit tests before merging to master/);

  // Duplicate note present in both task.notes and events should appear only once
  const resumeMatches = updates.filter(u => u.body.includes("Resume point: wire Latest Updates tab"));
  assert.equal(resumeMatches.length, 1);

  // Older note only in task.notes should still be included
  assert.ok(updates.some(u => u.category === "note" && u.body.includes("Added backend add_task_note command")));

  // Only linked commit should appear, not unrelated main commit
  const commitItems = updates.filter(u => u.category === "commit");
  assert.equal(commitItems.length, 1);
  assert.equal(commitItems[0].badge, "abc1234");
});

test("formatTaskCopyText continuation mode includes updates, commits, gate feedback, and guardrails", () => {
  const text = formatTaskCopyText(SAMPLE_TASK, "continuation", {
    project: SAMPLE_PROJECT,
    statusMap: STATUS_MAP,
    events: SAMPLE_EVENTS,
    gitHistory: SAMPLE_COMMITS,
    approvals: SAMPLE_APPROVALS,
  });

  assert.match(text, /# CONTINUATION & HANDOFF PROMPT — JEF-99AA11BB/);
  assert.match(text, /Do NOT restart from scratch/);
  assert.match(text, /## 2\. Latest Updates & Progress So Far/);
  assert.match(text, /Moved To Do → In Progress/);
  assert.match(text, /Resume point: wire Latest Updates tab/);
  assert.match(text, /## 3\. Concrete Code & Git State/);
  assert.match(text, /abc1234/);
  assert.match(text, /## 4\. Approval Gates & Review Feedback/);
  assert.match(text, /Add unit tests before merging to master/);
  assert.match(text, /HARD STOP \(Human confirmation required\): main, master/);
  assert.match(text, /jefecito note JEF-99AA11BB --append/);
});

test("formatRelativeTime handles recent and invalid timestamps gracefully", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  assert.equal(formatRelativeTime("2026-12-01T11:59:40Z", now), "just now");
  assert.equal(formatRelativeTime("2026-12-01T11:45:00Z", now), "15m ago");
  assert.equal(formatRelativeTime("2026-12-01T09:00:00Z", now), "3h ago");
  assert.equal(formatRelativeTime("invalid", now), "");
});

test("every copy mode has a label, contents and use-when tooltip", async () => {
  const { COPY_MODE_INFO, copyModeTooltip } = await import("../src/ticketUpdates.ts");
  const modes = ["ref", "prompt", "continuation", "handoff", "coordinator"] as const;
  assert.deepEqual(Object.keys(COPY_MODE_INFO).sort(), [...modes].sort());
  for (const m of modes) {
    const tip = copyModeTooltip(m);
    assert.ok(tip.includes(COPY_MODE_INFO[m].label));
    assert.ok(tip.includes("Use when: "));
    assert.ok(tip.includes(COPY_MODE_INFO[m].label));
    assert.ok(COPY_MODE_INFO[m].useWhen.length > 20);
  }
});

test("formatTaskCopyText uses project review pipeline columns and warns against premature done", () => {
  const multiStatuses: ProjectStatus[] = [
    { key: "backlog", label: "Backlog", color: "#9AA3AD", description: "", position: 0, isDone: false, isCancelled: false, wipLimit: 0 },
    { key: "ready", label: "To Do", color: "#2F5DA9", description: "", position: 1, isDone: false, isCancelled: false, wipLimit: 0 },
    { key: "in_progress", label: "In Progress", color: "#C2410C", description: "", position: 2, isDone: false, isCancelled: false, wipLimit: 0 },
    { key: "blocked", label: "Blocked", color: "#B42318", description: "", position: 3, isDone: false, isCancelled: false, wipLimit: 0 },
    { key: "review_in_branch", label: "Review in Branch", color: "#805AD5", description: "", position: 4, isDone: false, isCancelled: false, wipLimit: 0 },
    { key: "review_in_local_dev", label: "Review in Local Dev", color: "#805AD5", description: "", position: 5, isDone: false, isCancelled: false, wipLimit: 0 },
    { key: "ready_to_prod_master_local", label: "Ready to Prod in Master Local", color: "#D97706", description: "", position: 6, isDone: false, isCancelled: false, wipLimit: 0 },
    { key: "review_in_production", label: "Review in Production", color: "#0284C7", description: "", position: 7, isDone: false, isCancelled: false, wipLimit: 0 },
    { key: "done", label: "Done", color: "#2F7A4F", description: "", position: 8, isDone: true, isCancelled: false, wipLimit: 0 },
  ];
  const multiMap = Object.fromEntries(multiStatuses.map(s => [s.key, s]));
  const multiProject: Project = { ...SAMPLE_PROJECT, statuses: multiStatuses };

  const promptText = formatTaskCopyText(SAMPLE_TASK, "prompt", {
    project: multiProject,
    statusMap: multiMap,
    events: [],
    gitHistory: [],
    approvals: [],
  });

  assert.match(promptText, /jefecito status JEF-99AA11BB review_in_branch/);
  assert.match(promptText, /jefecito status JEF-99AA11BB review_in_local_dev/);
  assert.match(promptText, /Do NOT run `jefecito done`/);
  assert.doesNotMatch(promptText, /When done:\s+jefecito done/);

  const coordText = formatTaskCopyText(SAMPLE_TASK, "coordinator", {
    project: multiProject,
    statusMap: multiMap,
    events: [],
    gitHistory: [],
    approvals: [],
  });
  assert.match(coordText, /jefecito status JEF-99AA11BB review_in_local_dev --harness <agent> --actor <agent>/);
});

test("usage limits and hand-offs show in the ticket's updates", () => {
  const ev = (id: number, eventType: string, note: string, harness: string): TaskEvent => ({
    id, taskId: SAMPLE_TASK.id, eventType, fromStatus: null, toStatus: null, actor: "jefecito", harness, note, createdAt: `2026-12-01T1${id}:00:00Z`,
  });
  const items = buildLatestUpdates(SAMPLE_TASK, [
    ev(2, "handoff", "Saved the Antigravity conversation (19 messages) for a hand-off: T-agy.md", "Antigravity"),
    ev(1, "limit_reached", "Antigravity stopped at a usage or rate limit", "Antigravity"),
  ], [], [], STATUS_MAP);
  const limit = items.find(i => i.id === "ev-1");
  const hand = items.find(i => i.id === "ev-2");
  assert.equal(limit?.title, "Usage limit reached");
  assert.equal(limit?.badge, "LIMIT");
  assert.equal(limit?.badgeTone, "danger");
  assert.equal(hand?.title, "Handed off");
  assert.match(hand?.body || "", /19 messages/);
});

test("branch base anchor commits are excluded from linked updates and continuation prompts", () => {
  const baseCommit: GitCommit = {
    hash: "0000000111111",
    shortHash: "0000000",
    author: "Main",
    date: "2026-12-01T08:00:00Z",
    subject: "chore: latest main commit",
    refs: "main",
    branch: SAMPLE_TASK.branch,
    isBase: true,
  };
  assert.equal(isCommitLinkedToTask(baseCommit, SAMPLE_TASK), false);
  const updates = buildLatestUpdates(SAMPLE_TASK, [], [baseCommit], [], STATUS_MAP);
  assert.equal(updates.filter(u => u.category === "commit").length, 0);
  const prompt = formatTaskCopyText(SAMPLE_TASK, "continuation", {
    project: SAMPLE_PROJECT,
    statusMap: STATUS_MAP,
    events: [],
    gitHistory: [baseCommit],
    approvals: [],
  });
  assert.doesNotMatch(prompt, /chore: latest main commit/);
  assert.match(prompt, /Linked commits: none detected/);
});
