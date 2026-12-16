import test from "node:test";
import assert from "node:assert/strict";
import { ageLabel, branchKind, buildBranchTree } from "../src/branchTree.ts";
import type { BranchInfo } from "../src/types.ts";

const NOW = Date.parse("2026-12-16T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();
const br = (name: string, over: Partial<BranchInfo> = {}): BranchInfo => ({
  name, gitRef: name, local: true, remote: false, head: "abc1234", subject: "s", lastCommitAt: daysAgo(1),
  ahead: 1, behind: 0, mergedInto: [], isStage: false, forkSha: "f", forkAt: daysAgo(2), tickets: [], ...over,
});

test("branches are stage, merged, active or dead", () => {
  assert.equal(branchKind(br("dev", { isStage: true }), "master", NOW), "stage");
  assert.equal(branchKind(br("a", { ahead: 0 }), "master", NOW), "merged", "nothing the trunk lacks");
  assert.equal(branchKind(br("b", { mergedInto: ["dev", "master"] }), "master", NOW), "merged");
  assert.equal(branchKind(br("c", { mergedInto: ["dev"] }), "master", NOW), "active", "in dev only is still open work");
  assert.equal(branchKind(br("d", { lastCommitAt: daysAgo(45) }), "master", NOW), "dead");
  assert.equal(branchKind(br("e", { lastCommitAt: daysAgo(45) }), "master", NOW, 60), "active", "threshold is adjustable");
  assert.equal(branchKind(br("f", { lastCommitAt: "" }), "master", NOW), "active", "unknown date is not called dead");
});

test("ages read short", () => {
  assert.equal(ageLabel(daysAgo(0.2), NOW), "today");
  assert.equal(ageLabel(daysAgo(3), NOW), "3d");
  assert.equal(ageLabel(daysAgo(21), NOW), "3w");
  assert.equal(ageLabel(daysAgo(120), NOW), "4mo");
  assert.equal(ageLabel(daysAgo(800), NOW), "2y");
  assert.equal(ageLabel("nope", NOW), "");
});

test("the tree lists stages, then active, dead and merged, newest fork first, and counts every kind", () => {
  const data = {
    trunk: "master",
    branches: [
      br("old-merged", { ahead: 0, forkAt: daysAgo(50) }),
      br("dead-one", { lastCommitAt: daysAgo(90), forkAt: daysAgo(95) }),
      br("active-old", { forkAt: daysAgo(10) }),
      br("dev", { isStage: true }),
      br("active-new", { forkAt: daysAgo(1), tickets: ["JEF-1"] }),
    ],
  };
  const m = buildBranchTree(data, NOW);
  assert.deepEqual(m.rows.map(r => r.name), ["dev", "active-new", "active-old", "dead-one", "old-merged"]);
  assert.deepEqual(m.counts, { stage: 1, active: 2, dead: 1, merged: 1 });
  assert.equal(m.rows[3].age, "3mo");
  const onlyDead = buildBranchTree(data, NOW, new Set(["dead"]));
  assert.deepEqual(onlyDead.rows.map(r => r.name), ["dead-one"]);
  assert.equal(onlyDead.counts.merged, 1, "counts ignore the filter");
});
