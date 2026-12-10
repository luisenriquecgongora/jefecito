import test from "node:test";
import assert from "node:assert/strict";
import { cardThumbIds, loadCardScreens, saveCardScreens, thumbSize, THUMB_MAX } from "../src/screenThumbs.ts";

const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };

test("cards show their screenshot, with a before only when it is a real pair", () => {
  assert.equal(cardThumbIds({}, "compare"), null, "no screenshots, no thumbnail");
  assert.equal(cardThumbIds({ cardScreenId: "A" }, "off"), null);
  assert.deepEqual(cardThumbIds({ cardScreenId: "A", beforeScreenId: "B" }, "compare"), { main: "A", before: "B" });
  assert.deepEqual(cardThumbIds({ cardScreenId: "A", beforeScreenId: "B" }, "thumb"), { main: "A", before: null }, "thumbnail mode never fades");
  assert.deepEqual(cardThumbIds({ cardScreenId: "B", beforeScreenId: "B" }, "compare"), { main: "B", before: null }, "only a before: nothing to compare");
});

test("the setting is per board and defaults to before -> after", () => {
  const s = store();
  assert.equal(loadCardScreens(s, "PRJ-1"), "compare");
  saveCardScreens(s, "PRJ-1", "off");
  assert.equal(loadCardScreens(s, "PRJ-1"), "off");
  assert.equal(loadCardScreens(s, "PRJ-2"), "compare");
  s.setItem("jefecito.cardScreens.PRJ-3", "huge");
  assert.equal(loadCardScreens(s, "PRJ-3"), "compare", "garbage falls back");
});

test("thumbnails fit the box, keep their shape and are never enlarged", () => {
  assert.deepEqual(thumbSize(1920, 1080), { width: THUMB_MAX, height: 135 });
  assert.deepEqual(thumbSize(800, 1600), { width: 120, height: THUMB_MAX });
  assert.deepEqual(thumbSize(100, 50), { width: 100, height: 50 });
  assert.deepEqual(thumbSize(0, 0), { width: THUMB_MAX, height: THUMB_MAX });
});
