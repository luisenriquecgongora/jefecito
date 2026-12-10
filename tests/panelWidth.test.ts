import test from "node:test";
import assert from "node:assert/strict";
import { clampPanelHeight, clampPanelWidth, DEFAULT_PANEL_WIDTH, defaultPanelHeight, heightFromPointer, MIN_PANEL_HEIGHT, MIN_PANEL_WIDTH, parseSavedHeight, parseSavedWidth, widthFromPointer } from "../src/panelWidth.ts";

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

test("a narrower left rail leaves room for a wider panel", () => {
  assert.equal(clampPanelWidth(1400, 1480, 140), 980, "1480 - 140 rail - 360 board");
  assert.equal(clampPanelWidth(1400, 1480, 360), 760, "a wide rail takes room from the panel");
  assert.equal(widthFromPointer(500, 1147, 1147, 140), 647, "the user's ~1147px window");
  assert.equal(parseSavedWidth("900", 1147, 180), 607);
});

test("the stacked panel's height stays between its minimum and what leaves some board", () => {
  assert.equal(defaultPanelHeight(600), 240);
  assert.equal(clampPanelHeight(50, 600), MIN_PANEL_HEIGHT);
  assert.equal(clampPanelHeight(900, 600), 460, "600 - 140 kept for the board");
  assert.equal(clampPanelHeight(NaN, 600), 240);
  assert.equal(clampPanelHeight(300, 200), MIN_PANEL_HEIGHT, "tiny window: the minimum still wins");
});

test("dragging the stacked panel measures from the layout's bottom edge", () => {
  assert.equal(heightFromPointer(300, 700, 600), 400);
  assert.equal(heightFromPointer(690, 700, 600), MIN_PANEL_HEIGHT);
});

test("saved heights are restored and clamped; garbage falls back to 40%", () => {
  assert.equal(parseSavedHeight("300", 600), 300);
  assert.equal(parseSavedHeight("5000", 600), 460);
  assert.equal(parseSavedHeight("tall", 600), 240);
});
