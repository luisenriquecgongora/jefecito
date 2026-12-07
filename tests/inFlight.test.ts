import test from "node:test";
import assert from "node:assert/strict";
import { buildInFlight, flightSignature, isReviewStatus, ticketParts } from "../src/matrixState.ts";
import type { MatrixCell, MatrixRow, PromotionMatrix, Task } from "../src/types.ts";

const cell = (stage: string, presentIn: string[], expectedIn: string[]): MatrixCell => ({ stage, presentIn, expectedIn });
const row = (taskId: string, cells: MatrixCell[], branchIn: string[] = [], lastSeen = "2026-12-01"): MatrixRow => ({ taskId, branchIn, cells, lastSeen });
const task = (id: string, status: string, extra: Partial<Task> = {}): Task => ({ id, status, title: id, kind: "task", updatedAt: "2026-12-02", ...extra } as Task);
const matrix = (rows: MatrixRow[], stages = ["dev", "master", "prod"]): PromotionMatrix => ({
  projectId: "p", prefixes: ["PLA"], stages, environments: stages.includes("prod") ? ["prod"] : [], deployments: [], scannedRepos: 2, rows, warnings: [],
});
const meta: Record<string, { isDone?: boolean; isCancelled?: boolean }> = {
  backlog: {}, ready: {}, in_progress: {}, review: {}, done: { isDone: true }, cancelled: { isCancelled: true },
};
const build = (m: PromotionMatrix | null, tasks: Task[]) => buildInFlight(m, tasks, s => meta[s]);
const copiesOf = (m: PromotionMatrix | null, tasks: Task[]) =>
  Object.fromEntries(build(m, tasks).rows.map(r => [r.taskId, r.copies.map(c => `${c.station}:${c.parts.map(p => p.repo).join("+")}`)]));

test("stations are Working, Review, then the matrix stages in order", () => {
  assert.deepEqual(build(matrix([]), []).stations.map(s => s.key), ["working", "review", "dev", "master", "prod"]);
});

test("a split ticket gets one copy per station its parts reached", () => {
  const m = matrix([row("PLA-A", [
    cell("dev", ["api", "web"], ["api", "web", "worker"]),
    cell("master", ["api"], ["api", "web", "worker"]),
    cell("prod", ["api"], ["api", "web", "worker"]),
  ], ["worker"])]);
  assert.deepEqual(copiesOf(m, [task("PLA-A", "in_progress")])["PLA-A"], ["0:worker", "2:web", "4:api"]);
});

test("parts at the same station share one copy; branch parts follow the review status", () => {
  const m = matrix([row("PLA-B", [cell("dev", ["api", "web"], ["api", "web", "desktop"]), cell("master", [], ["api", "web", "desktop"]), cell("prod", [], ["api", "web"])], ["desktop"])]);
  assert.deepEqual(copiesOf(m, [task("PLA-B", "review")])["PLA-B"], ["1:desktop", "2:api+web"]);
});

test("shipped, cancelled and not-started tickets are hidden", () => {
  const m = matrix([
    row("PLA-S", [cell("dev", ["api"], ["api"]), cell("master", ["api"], ["api"]), cell("prod", ["api"], ["api"])]),
    row("PLA-X", [cell("dev", ["api"], ["api"]), cell("master", [], ["api"]), cell("prod", [], ["api"])]),
    row("PLA-D", [cell("dev", [], ["api"]), cell("master", [], ["api"]), cell("prod", [], ["api"])], ["api"]),
  ]);
  const ids = build(m, [task("PLA-S", "done"), task("PLA-X", "cancelled"), task("PLA-D", "done"), task("PLA-N", "backlog"), task("PLA-W", "in_progress")]).rows.map(r => r.taskId);
  assert.deepEqual(ids, ["PLA-W"], "only the started ticket with no git trace is shown");
});

test("done but not in prod is still in flight", () => {
  const m = matrix([row("PLA-M", [cell("dev", ["api"], ["api"]), cell("master", ["api"], ["api"]), cell("prod", [], ["api"])])]);
  assert.deepEqual(copiesOf(m, [task("PLA-M", "done")]), { "PLA-M": ["3:api"] });
});

test("a repo without a stage branch marks that stage n/a", () => {
  const parts = ticketParts(row("PLA-P", [cell("dev", ["api", "web"], ["api", "web"]), cell("master", ["api"], ["api", "web"]), cell("prod", [], ["api"])]), 0);
  assert.deepEqual(parts.map(p => [p.repo, p.station, p.stages.join(",")]), [["api", 3, "yes,yes,no"], ["web", 2, "yes,no,na"]]);
});

test("rows put the furthest-along tickets first; signature changes when a part moves", () => {
  const cells = (devIn: string[], masterIn: string[]) => [cell("dev", devIn, ["api"]), cell("master", masterIn, ["api"]), cell("prod", [], ["api"])];
  const before = build(matrix([row("PLA-1", cells(["api"], [])), row("PLA-2", cells(["api"], ["api"]))]), [task("PLA-1", "review"), task("PLA-2", "review")]);
  assert.deepEqual(before.rows.map(r => r.taskId), ["PLA-2", "PLA-1"]);
  const after = build(matrix([row("PLA-1", cells(["api"], ["api"]))]), [task("PLA-1", "review")]);
  assert.notEqual(flightSignature(before.rows[1]), flightSignature(after.rows[0]));
});

test("without a matrix, started tickets show by status; epics are skipped", () => {
  assert.deepEqual(copiesOf(null, [task("PLA-1", "in_progress"), task("PLA-2", "review"), task("PLA-E", "in_progress", { kind: "epic" })]), { "PLA-2": ["1:"], "PLA-1": ["0:"] });
  assert.equal(isReviewStatus("code_review"), true);
  assert.equal(isReviewStatus("in_progress"), false);
});
