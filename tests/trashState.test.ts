import test from "node:test";
import assert from "node:assert/strict";
import { trashAge } from "../src/trashState.ts";

test("trashAge says how long ago a ticket was deleted", () => {
  const now = Date.parse("2026-12-17T12:00:00Z");
  assert.equal(trashAge("2026-12-17T11:59:40Z", now), "deleted just now");
  assert.equal(trashAge("2026-12-17T11:55:00Z", now), "deleted 5 min ago");
  assert.equal(trashAge("2026-12-17T09:00:00Z", now), "deleted 3 h ago");
  assert.equal(trashAge("2026-12-15T12:00:00Z", now), "deleted 2 d ago");
  assert.equal(trashAge("not a date", now), "deleted");
});
