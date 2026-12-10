import test from "node:test";
import assert from "node:assert/strict";
import { closeAction } from "../src/closeTicket.ts";
import type { ProjectStatus, TaskEvent } from "../src/types.ts";

const col = (key: string, position: number, extra: Partial<ProjectStatus> = {}): ProjectStatus => ({
  key, label: key[0].toUpperCase() + key.slice(1), color: "#000", description: "", position, isDone: false, isCancelled: false, wipLimit: 0, ...extra,
});
const STATUSES = [col("ready", 0), col("in_progress", 1), col("review", 2), col("done", 3, { isDone: true }), col("cancelled", 4, { isCancelled: true })];
const moved = (id: number, from: string, to: string): TaskEvent => ({
  id, taskId: "T", eventType: "status_changed", fromStatus: from, toStatus: to, actor: "user", harness: "ui", note: "", createdAt: `2026-12-10T1${id}:00:00Z`,
});

test("an open ticket offers Close, which moves it to the Done column", () => {
  const a = closeAction("review", STATUSES, []);
  assert.equal(a?.label, "✓ Close ticket");
  assert.equal(a?.status, "done");
});

test("a closed ticket offers Reopen back to the column it came from", () => {
  const a = closeAction("done", STATUSES, [moved(1, "in_progress", "review"), moved(2, "ready", "done"), moved(3, "review", "done")]);
  assert.equal(a?.label, "↺ Reopen");
  assert.equal(a?.status, "review");
});

test("reopen without history goes to the first open column; cancelled reopens too", () => {
  assert.equal(closeAction("done", STATUSES, [])?.status, "ready");
  assert.equal(closeAction("cancelled", STATUSES, [])?.label, "↺ Reopen");
});

test("boards without a Done column show no close button", () => {
  assert.equal(closeAction("ready", STATUSES.filter(s => !s.isDone), []), null);
});
