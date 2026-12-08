import test from "node:test";
import assert from "node:assert/strict";
import { firstImageFile, formatBytes, groupScreens, pairRows } from "../src/screensState.ts";
import type { TaskScreen } from "../src/types.ts";

const shot = (id: string, kind: string, createdAt: string): TaskScreen => ({
  id, taskId: "T", kind, caption: "", fileName: `${id}.png`, mime: "image/png", bytes: 1, createdBy: "a", harness: "cli", createdAt,
});

test("groups by kind, oldest first, and compares only with both sides", () => {
  const g = groupScreens([shot("A2", "after", "2"), shot("B1", "before", "1"), shot("A1", "after", "1"), shot("O", "other", "0")]);
  assert.deepEqual(g.before.map(s => s.id), ["B1"]);
  assert.deepEqual(g.after.map(s => s.id), ["A1", "A2"]);
  assert.deepEqual(g.other.map(s => s.id), ["O"]);
  assert.equal(g.compare, true);
  assert.equal(groupScreens([shot("A", "after", "1")]).compare, false);
});

test("pairs before and after shots row by row", () => {
  const rows = pairRows(groupScreens([shot("B1", "before", "1"), shot("A1", "after", "1"), shot("A2", "after", "2")]));
  assert.deepEqual(rows.map(([b, a]) => [b?.id ?? null, a?.id ?? null]), [["B1", "A1"], [null, "A2"]]);
});

test("finds the first image among clipboard items", () => {
  const file = { name: "x.png" } as unknown as File;
  const items = [
    { kind: "string", type: "text/plain", getAsFile: () => null },
    { kind: "file", type: "image/png", getAsFile: () => file },
  ];
  assert.equal(firstImageFile(items), file);
  assert.equal(firstImageFile([{ kind: "file", type: "application/pdf", getAsFile: () => file }]), null);
});

test("formats sizes", () => {
  assert.equal(formatBytes(500), "500 B");
  assert.equal(formatBytes(2048), "2 KB");
  assert.equal(formatBytes(3 * 1024 * 1024), "3.0 MB");
});
