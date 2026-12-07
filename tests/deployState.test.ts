import test from "node:test";
import assert from "node:assert/strict";
import { deploymentsByCommit } from "../src/deployState.ts";
import type { Deployment } from "../src/types.ts";

const dep = (environment: string, commitSha: string, deployedAt: string): Deployment => ({
  id: "D", projectId: "P", repo: "api", environment, commitSha, deployedAt, source: "manual", externalId: "", actor: "", url: "", note: "", createdAt: "",
});

test("newest deployment per environment is live; older ones are history", () => {
  const hashes = ["aaaa1111bbbb", "cccc2222dddd"];
  const m = deploymentsByCommit([
    dep("prod", "aaaa1111", "2026-12-07"),      // newest prod: live
    dep("staging", "cccc2222dddd", "2026-12-06"), // newest staging: live
    dep("prod", "CCCC2222", "2026-12-01"),      // older prod, uppercase SHA prefix
    dep("prod", "eeee3333", "2026-11-01"),      // commit not loaded: ignored
  ], hashes);
  assert.deepEqual(m.get("aaaa1111bbbb"), [{ env: "prod", at: "2026-12-07", source: "manual", live: true }]);
  assert.deepEqual(m.get("cccc2222dddd")?.map(d => [d.env, d.live]), [["staging", true], ["prod", false]]);
  assert.equal(m.size, 2);
});
