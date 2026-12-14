import test from "node:test";
import assert from "node:assert/strict";
import { findCommentMatch, formatPlanCommentsPrompt, formatTerminalReviewLine, openPlanComments } from "../src/planComments.ts";
import type { PlanComment } from "../src/types.ts";

const makeComment = (over: Partial<PlanComment> = {}): PlanComment => ({
  id: "PC-11223344",
  taskId: "JEF-AAAA1111",
  quote: "use SQLite",
  prefix: "We should ",
  suffix: " for local storage",
  section: "Architecture",
  body: "Switch this to WAL mode with an index.",
  status: "open",
  author: "user",
  createdAt: "2026-12-14T12:00:00Z",
  resolvedAt: null,
  ...over,
});

test("findCommentMatch disambiguates repeated quotes using prefix and suffix", () => {
  const doc = "First we use SQLite for caching. Later: We should use SQLite for local storage.";
  const match = findCommentMatch(doc, {
    quote: "use SQLite",
    prefix: "We should ",
    suffix: " for local storage",
  });
  assert.ok(match);
  assert.equal(doc.slice(match.start, match.end), "use SQLite");
  assert.equal(match.start, doc.lastIndexOf("use SQLite"));
  assert.equal(findCommentMatch(doc, { quote: "missing phrase", prefix: "", suffix: "" }), null);
});

test("formatPlanCommentsPrompt includes only open comments with CLI instructions", () => {
  const open = makeComment();
  const resolved = makeComment({ id: "PC-99999999", quote: "old note", body: "done", status: "resolved" });
  assert.equal(openPlanComments([open, resolved]).length, 1);

  const prompt = formatPlanCommentsPrompt("JEF-AAAA1111", [open, resolved]);
  assert.match(prompt, /1 review comment/);
  assert.match(prompt, /PC-11223344/);
  assert.match(prompt, /Architecture/);
  assert.match(prompt, /"use SQLite"/);
  assert.match(prompt, /Switch this to WAL mode/);
  assert.doesNotMatch(prompt, /PC-99999999/);
  assert.match(prompt, /jefecito plan JEF-AAAA1111 --file/);
  assert.match(prompt, /jefecito plan-comments JEF-AAAA1111 --resolve-all/);
  assert.equal(formatPlanCommentsPrompt("JEF-AAAA1111", [resolved]), "");
});

test("formatTerminalReviewLine builds a single-line instruction for running harnesses", () => {
  const line = formatTerminalReviewLine("JEF-AAAA1111", 3);
  assert.equal(line.includes("\n"), false);
  assert.match(line, /3 open review comments/);
  assert.match(line, /jefecito plan-comments JEF-AAAA1111/);
  assert.match(line, /--resolve-all/);
});
