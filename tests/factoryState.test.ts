import test from "node:test";
import assert from "node:assert/strict";
import { buildFactoryFloor, pointInPolygon } from "../src/factoryState.ts";
import type { PromotionMatrix, Task } from "../src/types.ts";

const makeTask = (id: string, title: string, status = "in_progress"): Task => ({
  id,
  projectId: "P1",
  title,
  description: "",
  status,
  priority: "normal",
  kind: "task",
  repoPath: "",
  branch: "",
  owner: "",
  sourceHarness: "ui",
  sessionId: "",
  acceptance: "",
  notes: "",
  claimedBy: "",
  createdAt: "2026-12-14T10:00:00Z",
  updatedAt: "2026-12-14T10:00:00Z",
});

test("buildFactoryFloor creates parallel repo lines, separates local vs cloud layers, and links split tickets", () => {
  const matrix: PromotionMatrix = {
    projectId: "P1",
    prefixes: ["JEF"],
    stages: ["dev", "main", "prod"],
    environments: ["prod"],
    deployments: [],
    repos: [
      { name: "api", path: "/api", localStages: ["dev", "main"], remoteStages: ["dev", "main", "prod"] },
      { name: "web", path: "/web", localStages: ["dev", "main"], remoteStages: ["dev", "main", "prod"] },
    ],
    scannedRepos: 2,
    warnings: [],
    rows: [
      {
        // Split multi-repo ticket: in api it reached Cloud origin/main (synced), in web it is only in Local dev (unpushed)!
        taskId: "JEF-1111AAAA",
        branchIn: ["api", "web"],
        lastSeen: "2026-12-14T12:00:00Z",
        cells: [
          { stage: "dev", presentIn: ["api", "web"], expectedIn: ["api", "web"], localPresentIn: ["api", "web"], remotePresentIn: ["api"] },
          { stage: "main", presentIn: ["api"], expectedIn: ["api", "web"], localPresentIn: ["api"], remotePresentIn: ["api"] },
          { stage: "prod", presentIn: [], expectedIn: ["api", "web"], localPresentIn: [], remotePresentIn: [] },
        ],
      },
      {
        // Shipped everywhere: hidden unless showShipped=true
        taskId: "JEF-2222BBBB",
        branchIn: [],
        lastSeen: "2026-12-13T12:00:00Z",
        cells: [
          { stage: "dev", presentIn: ["api"], expectedIn: ["api"], localPresentIn: ["api"], remotePresentIn: ["api"] },
          { stage: "main", presentIn: ["api"], expectedIn: ["api"], localPresentIn: ["api"], remotePresentIn: ["api"] },
          { stage: "prod", presentIn: ["api"], expectedIn: ["api"], localPresentIn: [], remotePresentIn: ["api"] },
        ],
      },
    ],
  };

  const tasks = [makeTask("JEF-1111AAAA", "Split checkout flow"), makeTask("JEF-2222BBBB", "Old shipped ticket", "done")];
  const floor = buildFactoryFloor(matrix, tasks, {});

  assert.equal(floor.lines.length, 2);
  assert.equal(floor.counts.splitTickets, 1);
  assert.equal(floor.counts.unpushed, 1);
  assert.equal(floor.counts.inCloud, 1);
  assert.equal(floor.counts.shipped, 1);
  assert.equal(floor.splitLinks.length, 1);

  const apiCrate = floor.crates.find(c => c.taskId === "JEF-1111AAAA" && c.repo === "api")!;
  const webCrate = floor.crates.find(c => c.taskId === "JEF-1111AAAA" && c.repo === "web")!;
  assert.equal(apiCrate.stationKey, "main");
  assert.equal(apiCrate.layer, "cloud");
  assert.equal(apiCrate.parity, "synced");
  assert.equal(webCrate.stationKey, "dev");
  assert.equal(webCrate.layer, "ground");
  assert.equal(webCrate.parity, "local_only");

  // With showShipped=true, shipped ticket appears on the Cloud prod pad
  const withShipped = buildFactoryFloor(matrix, tasks, {}, { showShipped: true });
  const prodCrate = withShipped.crates.find(c => c.taskId === "JEF-2222BBBB")!;
  assert.equal(prodCrate.stationKey, "prod");
  assert.equal(prodCrate.layer, "cloud");
});

test("belt clicks hit inside the belt's screen quad only", () => {
  const diamond = [{ x: 0, y: -10 }, { x: 20, y: 0 }, { x: 0, y: 10 }, { x: -20, y: 0 }];
  assert.equal(pointInPolygon(0, 0, diamond), true);
  assert.equal(pointInPolygon(15, 0, diamond), true);
  assert.equal(pointInPolygon(15, 8, diamond), false, "outside a slanted edge");
  assert.equal(pointInPolygon(0, 0, []), false);
});
