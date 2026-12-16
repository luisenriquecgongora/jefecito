import test from "node:test";
import assert from "node:assert/strict";
import { clampDockWidth, DEFAULT_DOCK_WIDTH, dockWidthFromKey, dockWidthFromPointer, MIN_DOCK_WIDTH, parseSavedDockWidth } from "../src/priorityDockWidth.ts";

test("the dock stays between its minimum and 45% of the window (max 640)", () => {
  assert.equal(clampDockWidth(100, 1600), MIN_DOCK_WIDTH);
  assert.equal(clampDockWidth(400, 1600), 400);
  assert.equal(clampDockWidth(900, 1600), 640);
  assert.equal(clampDockWidth(600, 1000), 450, "45% of a 1000px window");
  assert.equal(clampDockWidth(600, 300), MIN_DOCK_WIDTH, "tiny window still gets the minimum");
  assert.equal(clampDockWidth(NaN, 1600), DEFAULT_DOCK_WIDTH);
});

test("dragging the left edge sets the width from the window's right edge", () => {
  assert.equal(dockWidthFromPointer(1200, 1600), 400);
  assert.equal(dockWidthFromPointer(1590, 1600), MIN_DOCK_WIDTH);
  assert.equal(dockWidthFromPointer(0, 1600), 640);
});

test("a saved width is reused, garbage falls back to the default", () => {
  assert.equal(parseSavedDockWidth("420", 1600), 420);
  assert.equal(parseSavedDockWidth("abc", 1600), DEFAULT_DOCK_WIDTH);
  assert.equal(parseSavedDockWidth(null, 1600), DEFAULT_DOCK_WIDTH);
  assert.equal(parseSavedDockWidth("900", 1000), 450, "clamped to this window");
});

test("arrow keys on the handle resize in 16px steps; Home resets", () => {
  assert.equal(dockWidthFromKey("ArrowLeft", 300, 1600), 316);
  assert.equal(dockWidthFromKey("ArrowRight", 300, 1600), 284);
  assert.equal(dockWidthFromKey("ArrowRight", MIN_DOCK_WIDTH, 1600), MIN_DOCK_WIDTH);
  assert.equal(dockWidthFromKey("Home", 500, 1600), DEFAULT_DOCK_WIDTH);
  assert.equal(dockWidthFromKey("Enter", 300, 1600), null);
});
