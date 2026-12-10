import test from "node:test";
import assert from "node:assert/strict";
import { priorityKey, priorityLabel, priorityRank, showPriorityBadge } from "../src/priority.ts";
import { normalizePriority, parseBulkTickets } from "../src/bulkImport.ts";

test("P-codes and synonyms map to the word keys", () => {
  assert.equal(priorityKey("P0"), "urgent");
  assert.equal(priorityKey(" critical "), "urgent");
  assert.equal(priorityKey("p1"), "high");
  assert.equal(priorityKey("Medium"), "normal");
  assert.equal(priorityKey("P3"), "low");
  assert.equal(priorityKey("urgent"), "urgent");
  assert.equal(priorityKey("whenever"), null);
});

test("rank sorts urgent first and treats unknown as normal", () => {
  const sorted = ["low", "weird", "urgent", "P1"].sort((a, b) => priorityRank(a) - priorityRank(b));
  assert.deepEqual(sorted, ["urgent", "P1", "weird", "low"]);
});

test("labels and the quiet badge rule", () => {
  assert.equal(priorityLabel("P0"), "Urgent");
  assert.equal(priorityLabel("normal"), "Normal");
  assert.equal(showPriorityBadge("normal"), false);
  assert.equal(showPriorityBadge("P2"), false);
  assert.equal(showPriorityBadge("high"), true);
});

test("bulk import accepts word tags and old P-codes", () => {
  assert.deepEqual(normalizePriority("P1", "normal"), { value: "high", matched: true });
  assert.deepEqual(normalizePriority("nope", "normal"), { value: "normal", matched: false });
  const opts = { defaultStatus: "ready", defaultPriority: "normal" as const, defaultRepoPath: "", statuses: [{ key: "ready", label: "Ready" }] as any };
  const res = parseBulkTickets("- [ ] [urgent] Fix login\n- [ ] Tidy docs (low)\n- [ ] P1: Add retry", opts as any);
  assert.deepEqual(res.drafts.map(d => [d.title, d.priority]), [["Fix login", "urgent"], ["Tidy docs", "low"], ["Add retry", "high"]]);
});
