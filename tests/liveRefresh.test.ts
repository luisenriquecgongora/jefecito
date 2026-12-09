import test from "node:test";
import assert from "node:assert/strict";
import { isEditingField, liveRefreshAction } from "../src/liveRefresh.ts";

test("the board reloads only when the data changed, and waits while the user types", () => {
  assert.equal(liveRefreshAction(null, "a", false), "none", "first reading");
  assert.equal(liveRefreshAction("a", "a", false), "none");
  assert.equal(liveRefreshAction("a", "b", false), "reload");
  assert.equal(liveRefreshAction("a", "b", true), "defer");
});

test("typing in a form field counts; typing in the terminal does not", () => {
  const el = (tagName: string, inTerminal = false, isContentEditable = false) => ({ tagName, isContentEditable, closest: (s: string) => (inTerminal && s === ".xterm" ? {} : null) });
  assert.ok(isEditingField(el("textarea")));
  assert.ok(isEditingField(el("INPUT")));
  assert.ok(isEditingField(el("select")));
  assert.ok(isEditingField(el("div", false, true)));
  assert.ok(!isEditingField(el("TEXTAREA", true)), "xterm's hidden input");
  assert.ok(!isEditingField(el("BUTTON")));
  assert.ok(!isEditingField(null));
});
