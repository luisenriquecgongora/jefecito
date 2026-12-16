import test from "node:test";
import assert from "node:assert/strict";
import { groupVersions, latestVersion, previousVersion, versionLabel } from "../src/planVersions.ts";
import { diffLines, diffStats, foldUnchanged } from "../src/planDiff.ts";

const v = (id: number, major: number, minor: number): any => ({ id, taskId: "T", major, minor, reason: "", author: "a", harness: "cli", createdAt: "", chars: 1 });

test("versions group into plans with their amendments nested", () => {
  const list = [v(5, 2, 0), v(1, 1, 0), v(3, 1, 2), v(2, 1, 1), v(6, 2, 1)];
  const groups = groupVersions(list);
  assert.deepEqual(groups.map(g => g.major), [1, 2]);
  assert.equal(groups[0].base?.id, 1);
  assert.deepEqual(groups[0].amendments.map(versionLabel), ["Amend 1.1", "Amend 1.2"]);
  assert.equal(groups[0].latest.id, 3);
  assert.equal(groups[1].latest.id, 6);
  assert.equal(latestVersion(list)?.id, 6);
  assert.equal(previousVersion(list, 5)?.id, 3, "Plan 2 compares with the last amendment of Plan 1");
  assert.equal(previousVersion(list, 1), null);
  assert.deepEqual(groupVersions([]), []);
  assert.equal(latestVersion([]), null);
});

test("an amendment with no base plan still gets its own group", () => {
  const groups = groupVersions([v(9, 3, 1)]);
  assert.equal(groups[0].base, null);
  assert.equal(groups[0].amendments.length, 1);
});

test("the diff marks added and removed lines in reading order", () => {
  const d = diffLines("# Plan\n- a\n- b\n- c", "# Plan\n- a\n- B\n- c\n- d");
  assert.deepEqual(d.map(l => l.kind === "skip" ? "skip" : `${l.kind}:${l.text}`), ["same:# Plan", "same:- a", "del:- b", "add:- B", "same:- c", "add:- d"]);
  assert.deepEqual(diffStats(d), { added: 2, removed: 1 });
  assert.deepEqual(diffStats(diffLines("x", "x")), { added: 0, removed: 0 });
});

test("long unchanged stretches fold into one skip line", () => {
  const a = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n");
  const b = a.replace("line 10", "line ten");
  const folded = foldUnchanged(diffLines(a, b), 2);
  assert.deepEqual(folded.map(l => l.kind === "skip" ? `skip ${l.count}` : l.kind), ["skip 8", "same", "same", "del", "add", "same", "same", "skip 7"]);
});

test("embedded images and huge plans stay cheap to show", () => {
  const img = `![shot](data:image/png;base64,${"A".repeat(5000)})`;
  const d = diffLines("x", `x\n${img}`);
  assert.equal(d[1].kind === "add" && d[1].text, "![shot](embedded image)");
  const big = Array.from({ length: 3000 }, (_, i) => `l${i}`);
  const changed = [...big]; changed[1500] = "changed";
  const out = diffLines(big.join("\n"), changed.join("\n"));
  assert.deepEqual(diffStats(out), { added: 1, removed: 1 });
});
