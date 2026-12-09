import test from "node:test";
import assert from "node:assert/strict";
import { clampPanelWidth, DEFAULT_PANEL_WIDTH, MIN_PANEL_WIDTH, parseSavedWidth, widthFromPointer } from "../src/panelWidth.ts";

test("panel width stays between the minimum and what leaves the board usable", () => {
  assert.equal(clampPanelWidth(200, 1480), MIN_PANEL_WIDTH);
  assert.equal(clampPanelWidth(700, 1480), 700);
  assert.equal(clampPanelWidth(1400, 1480), 940, "window 1480 - 540 for rail and board");
  assert.equal(clampPanelWidth(1400, 2600), 1000, "never wider than 1000");
  assert.equal(clampPanelWidth(500, 700), MIN_PANEL_WIDTH, "tiny window: the minimum still wins");
  assert.equal(clampPanelWidth(NaN, 1480), DEFAULT_PANEL_WIDTH);
});

test("dragging measures from the layout's right edge", () => {
  assert.equal(widthFromPointer(1000, 1480, 1480), 480);
  assert.equal(widthFromPointer(1470, 1480, 1480), MIN_PANEL_WIDTH);
});

test("saved widths are restored and clamped; garbage falls back to the default", () => {
  assert.equal(parseSavedWidth("600", 1480), 600);
  assert.equal(parseSavedWidth("5000", 1480), 940);
  assert.equal(parseSavedWidth(null, 1480), DEFAULT_PANEL_WIDTH);
  assert.equal(parseSavedWidth("wide", 1480), DEFAULT_PANEL_WIDTH);
});
