import test from "node:test";
import assert from "node:assert/strict";
import { clampRailWidth, DEFAULT_RAIL_WIDTH, MAX_RAIL_WIDTH, MIN_RAIL_WIDTH, parseSavedRailWidth, railWidthFromPointer } from "../src/railWidth.ts";

test("the rail stays between its minimum and maximum width", () => {
  assert.equal(clampRailWidth(50), MIN_RAIL_WIDTH);
  assert.equal(clampRailWidth(1000), MAX_RAIL_WIDTH);
  assert.equal(clampRailWidth(222.4), 222);
  assert.equal(clampRailWidth(NaN), DEFAULT_RAIL_WIDTH);
});

test("dragging measures from the layout's left edge", () => {
  assert.equal(railWidthFromPointer(250, 0), 250);
  assert.equal(railWidthFromPointer(300, 100), 200);
  assert.equal(railWidthFromPointer(10, 0), MIN_RAIL_WIDTH);
});

test("a saved width is reused; nothing or garbage gives the default", () => {
  assert.equal(parseSavedRailWidth("260"), 260);
  assert.equal(parseSavedRailWidth(null), DEFAULT_RAIL_WIDTH);
  assert.equal(parseSavedRailWidth("wide"), DEFAULT_RAIL_WIDTH);
  assert.equal(parseSavedRailWidth("9999"), MAX_RAIL_WIDTH);
});
