import test from "node:test";
import assert from "node:assert/strict";
import { archiveAction, archivableIds, archivePrompt, collapseFinishedColumn, DONE_COLUMN_LIMIT, newestFinishedFirst } from "../src/doneColumn.ts";

const card = (id: string, completedAt: string | null, archivedAt: string | null = null) => ({
  id,
  completedAt,
  updatedAt: "2026-01-01T00:00:00Z",
  archivedAt,
});

test("finished cards sort newest first, falling back to updatedAt", () => {
  const sorted = newestFinishedFirst([
    card("A", "2026-12-01T00:00:00Z"),
    card("B", null),
    card("C", "2026-12-09T00:00:00Z"),
  ]);
  assert.deepEqual(sorted.map(t => t.id), ["C", "A", "B"]);
});

test("a long finished column shows the last N and counts the rest", () => {
  const items = Array.from({ length: 25 }, (_, i) => card(`T${i}`, `2026-12-${String(i + 1).padStart(2, "0")}T00:00:00Z`));
  const folded = collapseFinishedColumn(items, false);
  assert.equal(folded.shown.length, DONE_COLUMN_LIMIT);
  assert.equal(folded.hiddenCount, 25 - DONE_COLUMN_LIMIT);
  assert.equal(folded.shown[0].id, "T24", "most recent first");

  const all = collapseFinishedColumn(items, true);
  assert.equal(all.shown.length, 25);
  assert.equal(all.hiddenCount, 0);
});

test("a short finished column is not collapsed", () => {
  const folded = collapseFinishedColumn([card("A", null), card("B", null)], false);
  assert.equal(folded.shown.length, 2);
  assert.equal(folded.hiddenCount, 0);
});

test("the Archive button only sends cards still on the board", () => {
  assert.deepEqual(archivableIds([card("A", null), card("B", null, "2026-12-10T00:00:00Z")]), ["A"]);
});

test("the confirm text says nothing is deleted and names the column", () => {
  const text = archivePrompt(3, "Done");
  assert.match(text, /3 tickets in "Done"/);
  assert.match(text, /restored/);
  assert.match(archivePrompt(1, "Done"), /1 ticket in/);
});

test("the header archives one finished ticket and restores an archived one", () => {
  assert.equal(archiveAction({ archivedAt: null }, false), null, "open tickets cannot be archived");
  assert.equal(archiveAction({ archivedAt: null }, true)?.archive, true);
  const restore = archiveAction({ archivedAt: "2026-12-10T00:00:00Z" }, true);
  assert.equal(restore?.archive, false);
  assert.match(restore?.label || "", /Restore/);
});

test("archiving says it stops the tickets' terminals", () => {
  assert.match(archivePrompt(2, "Done"), /terminals are stopped/);
  assert.match(archiveAction({ archivedAt: null }, true)?.hint || "", /stop its terminal/);
});
