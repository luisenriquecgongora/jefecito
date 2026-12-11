import { test } from "node:test";
import assert from "node:assert/strict";
import { IMAGE_GAP, IMAGE_MAX_WIDTH, boardKey, contentBounds, needsSave, placeImages, saveLabel, screensToAdd } from "../src/boardState.ts";

test("the board key ignores file order and changes with content", () => {
  assert.equal(boardKey(5, ["b", "a"]), boardKey(5, ["a", "b"]));
  assert.notEqual(boardKey(5, ["a"]), boardKey(6, ["a"]));
  assert.notEqual(boardKey(5, ["a"]), boardKey(5, ["a", "b"]));
});

test("only a changed key needs a save", () => {
  assert.ok(needsSave(null, "1:"));
  assert.ok(!needsSave("1:", "1:"));
  assert.ok(needsSave("1:", "2:"));
});

test("content bounds cover arrows drawn right to left", () => {
  assert.equal(contentBounds([]), null);
  assert.deepEqual(contentBounds([{ x: 10, y: 10, width: 100, height: 50 }, { x: 300, y: 0, width: -50, height: 200 }]), { x: 10, y: 0, width: 290, height: 200 });
});

test("screenshots go in a row below the drawing, scaled down", () => {
  const boxes = placeImages({ x: 20, y: 0, width: 100, height: 100 }, [{ width: 960, height: 600 }, { width: 200, height: 100 }]);
  assert.deepEqual(boxes[0], { x: 20, y: 100 + IMAGE_GAP * 2, width: IMAGE_MAX_WIDTH, height: 300 });
  assert.deepEqual(boxes[1], { x: 20 + IMAGE_MAX_WIDTH + IMAGE_GAP, y: 100 + IMAGE_GAP * 2, width: 200, height: 100 });
  assert.deepEqual(placeImages(null, [{ width: 10, height: 10 }])[0], { x: 0, y: 0, width: 10, height: 10 });
});

test("screenshots already on the board are not added twice", () => {
  assert.deepEqual(screensToAdd([{ id: "s1" }, { id: "s2" }], ["s1", "other"]).map(s => s.id), ["s2"]);
});

test("save labels", () => {
  assert.equal(saveLabel({ kind: "idle" }), "");
  assert.equal(saveLabel({ kind: "saved", at: 1 }), "Saved");
  assert.equal(saveLabel({ kind: "error", message: "disk full" }), "Not saved: disk full");
});
