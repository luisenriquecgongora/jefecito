import test from "node:test";
import assert from "node:assert/strict";
import {
  detectInputFormat,
  evaluateBulkDrafts,
  parseBulkTickets,
} from "../src/bulkImport.ts";
import type { ProjectStatus, Task } from "../src/types.ts";

const STATUSES: ProjectStatus[] = [
  { key: "backlog", label: "Backlog", color: "#9AA3AD", description: "", position: 0, isDone: false, isCancelled: false, wipLimit: 0 },
  { key: "ready", label: "To Do", color: "#2F5DA9", description: "", position: 1, isDone: false, isCancelled: false, wipLimit: 0 },
  { key: "in_progress", label: "In Progress", color: "#C2410C", description: "", position: 2, isDone: false, isCancelled: false, wipLimit: 0 },
  { key: "review", label: "Review", color: "#805AD5", description: "", position: 3, isDone: false, isCancelled: false, wipLimit: 0 },
  { key: "done", label: "Done", color: "#2F7A4F", description: "", position: 4, isDone: true, isCancelled: false, wipLimit: 0 },
];

const OPTS = {
  defaultStatus: "ready",
  defaultPriority: "normal" as const,
  defaultRepoPath: "/repo/app",
  statuses: STATUSES,
};

function makeExistingTask(id: string, title: string): Task {
  return {
    id,
    projectId: "PRJ-1",
    title,
    description: "",
    status: "ready",
    priority: "normal",
    kind: "task",
    repoPath: "",
    branch: "",
    owner: "",
    sourceHarness: "ui",
    sessionId: "",
    acceptance: "",
    notes: "",
    claimedBy: "",
    leaseExpiresAt: null,
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
    startedAt: null,
    completedAt: null,
  };
}

test("parses Markdown checklist with inline priority, done status, and indented sub-bullets", () => {
  const md = `
# Sprint 14
- [ ] [P0] Fix auth token refresh deadlock
  - Inspect middleware retry loop
  - AC: Zero deadlocks under 50 concurrent requests
- [x] Ship onboarding banner (P3)
- [ ] Add CSV importer [status:review]
`;
  const res = parseBulkTickets(md, OPTS);
  assert.equal(res.detectedFormat, "list");
  assert.equal(res.drafts.length, 3);

  assert.equal(res.drafts[0].title, "Fix auth token refresh deadlock");
  assert.equal(res.drafts[0].priority, "urgent");
  assert.equal(res.drafts[0].status, "ready");
  assert.match(res.drafts[0].description, /Inspect middleware retry loop/);
  assert.match(res.drafts[0].acceptance, /Zero deadlocks/);

  assert.equal(res.drafts[1].title, "Ship onboarding banner");
  assert.equal(res.drafts[1].priority, "low");
  assert.equal(res.drafts[1].status, "done");

  assert.equal(res.drafts[2].title, "Add CSV importer");
  assert.equal(res.drafts[2].status, "review");
});

test("auto-detects CSV with fuzzy header & enum mapping including quoted commas", () => {
  const csv = [
    'Summary,Urgency,Stage,Details',
    '"Fix billing, retry logic",Urgent,In QA,"Handles 429, 503 responses"',
    'Refactor footer,Low,Completed,Clean up CSS',
  ].join("\n");

  assert.equal(detectInputFormat(csv), "csv");
  const res = parseBulkTickets(csv, OPTS);
  assert.equal(res.detectedFormat, "csv");
  assert.equal(res.drafts.length, 2);

  assert.equal(res.drafts[0].title, "Fix billing, retry logic");
  assert.equal(res.drafts[0].priority, "urgent");
  assert.equal(res.drafts[0].status, "review");
  assert.equal(res.drafts[0].description, "Handles 429, 503 responses");

  assert.equal(res.drafts[1].title, "Refactor footer");
  assert.equal(res.drafts[1].priority, "low");
  assert.equal(res.drafts[1].status, "done");
});

test("parses JSON array or wrapped tasks object", () => {
  const json = JSON.stringify({
    tasks: [
      { summary: "Build search index", priority: "high", status: "doing" },
      "Write smoke test",
    ],
  });
  const res = parseBulkTickets(json, OPTS);
  assert.equal(res.detectedFormat, "json");
  assert.equal(res.drafts.length, 2);
  assert.equal(res.drafts[0].title, "Build search index");
  assert.equal(res.drafts[0].priority, "high");
  assert.equal(res.drafts[0].status, "in_progress");
  assert.equal(res.drafts[1].title, "Write smoke test");
  assert.equal(res.drafts[1].priority, "normal");
});

test("evaluateBulkDrafts detects both existing project duplicates and intra-batch duplicates", () => {
  const res = parseBulkTickets(
    [
      "- Fix OAuth callback",
      "- Add dark mode",
      "- add   dark mode",
    ].join("\n"),
    OPTS,
  );
  const existing = [makeExistingTask("JEF-1111AAAA", "Fix oauth callback")];
  const summary = evaluateBulkDrafts(res.drafts, existing);

  assert.equal(summary.duplicateCount, 2);
  assert.equal(summary.rowsById[res.drafts[0].rowId].duplicateExistingId, "JEF-1111AAAA");
  assert.equal(summary.rowsById[res.drafts[1].rowId].isDuplicate, false);
  assert.equal(summary.rowsById[res.drafts[2].rowId].duplicateInBatch, true);
});
