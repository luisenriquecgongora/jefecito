import test from "node:test";
import assert from "node:assert/strict";
import { describeAttach, timeAgo } from "../src/screensState.ts";

const now = new Date("2026-12-10T12:00:00Z");

test("says how an image was added in the app, and that it was you", () => {
  const text = describeAttach({ createdBy: "user", harness: "ui-paste", createdAt: "2026-12-10T09:00:00Z" }, now);
  assert.match(text, /^Pasted in the app by you · .+ · 3 h ago$/);
  assert.match(describeAttach({ createdBy: "user", harness: "ui-new-task", createdAt: "2026-12-10T11:59:40Z" }, now), /Attached when the ticket was created by you .* just now$/);
});

test("agents are named with their harness", () => {
  assert.match(describeAttach({ createdBy: "agent", harness: "cli", createdAt: "2026-12-08T12:00:00Z" }, now), /^Added by agent via the CLI · .+ · 2 d ago$/);
  assert.match(describeAttach({ createdBy: "agent", harness: "claude", createdAt: "2026-12-10T11:30:00Z" }, now), /^Added by agent via claude · .+ · 30 min ago$/);
});

test("old shots and bad dates still read", () => {
  assert.match(describeAttach({ createdBy: "user", harness: "ui", createdAt: "" }, now), /^Added in the app by you$/);
  assert.equal(timeAgo(new Date("nope"), now), "");
});
