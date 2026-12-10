import test from "node:test";
import assert from "node:assert/strict";
import { ageLabel, daysSince, feedTab, feedText, isStuck, isUnread, loadFeedSeen, prChip, saveFeedSeen, shortBranch } from "../src/cardSignals.ts";

const pr = (p: any) => ({ repo: "jefecito", number: 56, title: "t", state: "OPEN", draft: false, url: "u", branch: "feat/x", checks: null, updatedAt: "", ...p });

test("the branch chip shows the PR and its checks", () => {
  assert.equal(prChip(undefined, ""), null);
  assert.deepEqual(prChip(undefined, "feat/card-screen-thumbs")?.text, "⎇ card-screen-thumbs");
  assert.equal(prChip(pr({ checks: "FAILURE" }), "")!.tone, "fail");
  assert.equal(prChip(pr({ checks: "FAILURE" }), "")!.text, "#56 ✗ CI");
  assert.equal(prChip(pr({ checks: "PENDING" }), "")!.tone, "pending");
  assert.equal(prChip(pr({ checks: "SUCCESS" }), "")!.tone, "ok");
  assert.equal(prChip(pr({ state: "MERGED", checks: "FAILURE" }), "")!.tone, "merged", "merged beats old checks");
  assert.equal(prChip(pr({ state: "CLOSED" }), "")!.tone, "closed");
  assert.equal(prChip(pr({ draft: true }), "")!.tone, "draft");
  assert.equal(shortBranch("feat/a-very-long-branch-name-indeed"), "a-very-long-branch-na…");
});

test("ages in days, weeks and months", () => {
  const now = Date.parse("2026-12-10T12:00:00Z");
  assert.equal(daysSince("2026-12-07T11:00:00Z", now), 3);
  assert.equal(daysSince(null, now), 0);
  assert.equal(daysSince("2027-01-01T00:00:00Z", now), 0, "future clamps to 0");
  assert.deepEqual([ageLabel(3), ageLabel(20), ageLabel(90)], ["3d", "2w", "3mo"]);
});

test("stuck: active column, quiet for 3 days, no terminal", () => {
  const st = (key: string, position: number, extra: any = {}) => ({ key, label: key, color: "", description: "", position, isDone: false, isCancelled: false, wipLimit: 0, ...extra });
  const statuses = [st("backlog", 0), st("in_progress", 1), st("done", 2, { isDone: true }), st("cancelled", 3, { isCancelled: true })];
  const now = Date.parse("2026-12-10T12:00:00Z");
  const t = (status: string, last: string) => ({ status, lastActivityAt: last, updatedAt: last });
  assert.equal(isStuck(t("in_progress", "2026-12-06T00:00:00Z"), statuses, now, false), true);
  assert.equal(isStuck(t("in_progress", "2026-12-09T00:00:00Z"), statuses, now, false), false, "recent activity");
  assert.equal(isStuck(t("in_progress", "2026-12-01T00:00:00Z"), statuses, now, true), false, "a terminal is running");
  assert.equal(isStuck(t("backlog", "2026-11-01T00:00:00Z"), statuses, now, false), false, "the first column is a waiting room");
  assert.equal(isStuck(t("done", "2026-11-01T00:00:00Z"), statuses, now, false), false);
  assert.equal(isStuck({ ...t("in_progress", "2026-11-01T00:00:00Z"), archivedAt: "x" }, statuses, now, false), false);
});

test("feed unread marks, text and tabs", () => {
  const m = new Map<string, string>();
  const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
  assert.equal(loadFeedSeen(s, "P"), 0);
  saveFeedSeen(s, "P", 42);
  assert.equal(loadFeedSeen(s, "P"), 42);
  assert.equal(isUnread({ id: 43 }, 42, new Set()), true);
  assert.equal(isUnread({ id: 43 }, 42, new Set([43])), false);
  assert.equal(isUnread({ id: 40 }, 42, new Set()), false);
  const item = (eventType: string, p: any = {}) => ({ id: 1, taskId: "T", eventType, fromStatus: null, toStatus: null, actor: "", harness: "", note: "", createdAt: "", taskTitle: "", ...p });
  assert.equal(feedText(item("status_changed", { toStatus: "in_progress" }), k => k === "in_progress" ? "In progress" : k), "moved to In progress");
  assert.equal(feedText(item("gate_requested", { note: "merge to master" }), k => k), "asks for approval: merge to master");
  assert.deepEqual(["plan", "screen", "note", "status_changed"].map(feedTab), ["plan", "screens", "updates", "details"]);
});
