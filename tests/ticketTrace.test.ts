import test from "node:test";
import assert from "node:assert/strict";
import { unevenStages } from "../src/ticketTrace.ts";
import type { StagePresence, TicketTrace } from "../src/types.ts";

const stage = (name: string, present: boolean, gitRef: string | null = `origin/${name}`): StagePresence =>
  ({ stage: name, gitRef, present, commitCount: present ? 1 : 0 });

const trace = (repos: Array<[string, StagePresence[]]>): TicketTrace => ({
  taskId: "PLA-1",
  scannedRepos: repos.length,
  warnings: [],
  repos: repos.map(([repo, stages]) => ({ repo, path: `/ws/${repo}`, branches: [], commits: [], stages })),
});

test("flags a stage reached in one repo but not another", () => {
  const out = unevenStages(trace([
    ["api", [stage("dev", true), stage("master", true)]],
    ["web", [stage("dev", true), stage("master", false)]],
  ]));
  assert.deepEqual(out, [{ stage: "master", presentIn: ["api"], missingIn: ["web"] }]);
});

test("is quiet when every repo is at the same stage", () => {
  assert.deepEqual(unevenStages(trace([
    ["api", [stage("dev", true), stage("master", false)]],
    ["web", [stage("dev", true), stage("master", false)]],
  ])), []);
});

test("ignores repos that do not have the stage branch at all", () => {
  assert.deepEqual(unevenStages(trace([
    ["api", [stage("dev", true), stage("main", true)]],
    ["iot", [stage("main", true), stage("dev", false, null)]],
  ])), []);
});
