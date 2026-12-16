import test from "node:test";
import assert from "node:assert/strict";
import { edgeFades, escLeavesFullView, scrollToReveal, tabRenameTarget, wheelScroll } from "../src/tabStripState.ts";

test("fades only the edges that hide tabs", () => {
  assert.deepEqual(edgeFades(0, 530, 366), { left: false, right: true });
  assert.deepEqual(edgeFades(80, 530, 366), { left: true, right: true });
  assert.deepEqual(edgeFades(164, 530, 366), { left: true, right: false });
  assert.deepEqual(edgeFades(0, 300, 366), { left: false, right: false }, "everything fits");
});

test("a vertical wheel scrolls sideways and stops at the ends", () => {
  assert.equal(wheelScroll(0, 100, 0, 530, 366), 100);
  assert.equal(wheelScroll(0, 100, 100, 530, 366), 64, "clamped to the right end");
  assert.equal(wheelScroll(0, 100, 164, 530, 366), 0, "at the end: let the panel scroll");
  assert.equal(wheelScroll(0, -50, 0, 530, 366), 0, "at the start: let the panel scroll");
  assert.equal(wheelScroll(-40, 10, 100, 530, 366), -40, "a sideways trackpad swipe wins");
  assert.equal(wheelScroll(0, 100, 0, 300, 366), 0, "nothing to scroll");
});

test("reveals the selected tab with a margin, and leaves visible tabs alone", () => {
  assert.equal(scrollToReveal(450, 80, 0, 366), 450 + 80 + 24 - 366, "tab past the right edge");
  assert.equal(scrollToReveal(10, 60, 120, 366), 0, "tab past the left edge, clamped to 0");
  assert.equal(scrollToReveal(200, 80, 100, 366), 100, "already visible");
});

test("Esc leaves full view only when nothing else owns it", () => {
  assert.equal(escLeavesFullView({ inTerminal: false, inEditable: false, overlayOpen: false }), true);
  assert.equal(escLeavesFullView({ inTerminal: true, inEditable: false, overlayOpen: false }), false, "vim / claude need Esc");
  assert.equal(escLeavesFullView({ inTerminal: false, inEditable: true, overlayOpen: false }), false);
  assert.equal(escLeavesFullView({ inTerminal: false, inEditable: false, overlayOpen: true }), false);
});

test("an inline tab rename saves only a new, non-blank name", () => {
  assert.equal(tabRenameTarget("  Jefecito HQ ", "Jefecito"), "Jefecito HQ");
  assert.equal(tabRenameTarget("Jefecito\n  HQ", "Jefecito"), "Jefecito HQ", "whitespace collapses");
  assert.equal(tabRenameTarget("Jefecito", "Jefecito"), null, "unchanged");
  assert.equal(tabRenameTarget("   ", "Jefecito"), null, "blank keeps the old name");
});
