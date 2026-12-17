import test from "node:test";
import assert from "node:assert/strict";
import { buildFactoryFloor, FACTORY_CORRIDOR_W, factoryJoinLayout, lineIsMoving, crateForPass, pointInPolygon } from "../src/factoryState.ts";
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

test("the corridor joins the Office's right edge to the Factory's left edge", () => {
  const join = factoryJoinLayout(12, 10, 8);
  assert.equal(join.x0, 6);
  assert.equal(join.x1, 6 + FACTORY_CORRIDOR_W);
  assert.equal(join.depth, 8);
});

test("the corridor takes the shallower room's depth and flags the step on the deeper side", () => {
  const officeDeeper = factoryJoinLayout(12, 14, 8);
  assert.deepEqual([officeDeeper.depth, officeDeeper.officeStep, officeDeeper.factoryStep], [8, true, false]);
  const factoryDeeper = factoryJoinLayout(12, 9, 11.2);
  assert.deepEqual([factoryDeeper.depth, factoryDeeper.officeStep, factoryDeeper.factoryStep], [9, false, true]);
  const same = factoryJoinLayout(12, 9, 9);
  assert.deepEqual([same.officeStep, same.factoryStep], [false, false]);
});

test("a repo's conveyor moves only while it carries tickets", () => {
  assert.equal(lineIsMoving({ crates: [] }), false, "idle repo: belt stands still");
  assert.equal(lineIsMoving({ crates: [{ layer: "cloud" } as any] }), true, "a ticket on origin/* still counts");
  assert.equal(lineIsMoving({ crates: [{ layer: "ground" } as any] }), true);
});

test("moving packets take turns showing each crate's real ticket", () => {
  const crates = ["A", "B", "C"];
  assert.deepEqual([0, 0.9, 1.2, 2.5, 3, 7.1].map(n => crateForPass(crates, n)), ["A", "A", "B", "C", "A", "B"]);
  assert.equal(crateForPass([], 4), undefined);
});
