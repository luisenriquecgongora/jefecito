import test from "node:test";
import assert from "node:assert/strict";
import { planIsStale, planSaveBlocked } from "../src/planGuard.ts";

test("a plan loaded for another ticket is stale", () => {
  assert.equal(planIsStale("PLA-B", "PLA-A"), true, "opened B from a card chip while A's plan was loaded");
  assert.equal(planIsStale("PLA-B", null), true);
  assert.equal(planIsStale("PLA-A", "PLA-A"), false);
  assert.equal(planIsStale(null, "PLA-A"), false, "nothing open");
});

test("saving never writes one ticket's plan into another", () => {
  assert.match(planSaveBlocked("PLA-B", "PLA-A", "PLA-A") || "", /opened on PLA-A, not PLA-B/);
  assert.ok(planSaveBlocked("PLA-B", "PLA-B", "PLA-A"), "plan object still from A");
  assert.equal(planSaveBlocked("PLA-B", "PLA-B", "PLA-B"), null);
  assert.equal(planSaveBlocked("PLA-B", "PLA-B", null), null, "first plan on a ticket");
});
