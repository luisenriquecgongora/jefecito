import { test } from "node:test";
import assert from "node:assert/strict";
import { LIGHT_HIDDEN_FEATURES, parseAppMode, showsDevChrome, withAppMode } from "../src/appMode.ts";
import { BOARD_FEATURES, featureEnabled, visibleDetailTabs } from "../src/boardPresets.ts";

test("unknown or missing mode falls back to advanced", () => {
  assert.equal(parseAppMode(null), "advanced");
  assert.equal(parseAppMode("weird"), "advanced");
  assert.equal(parseAppMode("light"), "light");
});

test("advanced keeps the board's own features", () => {
  assert.deepEqual(withAppMode({ disabledFeatures: ["epics"] }, "advanced"), { disabledFeatures: ["epics"] });
  assert.deepEqual(withAppMode(null, "advanced"), { disabledFeatures: [] });
});

test("light hides dev features on top of the board's choices, without duplicates", () => {
  const v = withAppMode({ disabledFeatures: ["epics", "git"] }, "light");
  assert.ok(!featureEnabled(v, "epics"));
  for (const f of LIGHT_HIDDEN_FEATURES) assert.ok(!featureEnabled(v, f), f);
  assert.equal(new Set(v.disabledFeatures).size, v.disabledFeatures.length);
  assert.ok(featureEnabled(withAppMode({}, "light"), "plan"));
});

test("light mode ticket tabs are details, plan and updates", () => {
  assert.deepEqual(visibleDetailTabs(withAppMode({}, "light")), ["details", "plan", "updates", "screens", "board"]);
});

test("light hidden features are real board features", () => {
  for (const f of LIGHT_HIDDEN_FEATURES) assert.ok(BOARD_FEATURES.some(x => x.key === f), f);
});

test("dev chrome shows only in advanced", () => {
  assert.equal(showsDevChrome("advanced"), true);
  assert.equal(showsDevChrome("light"), false);
});

test("first run asks for a mode until one is stored", async () => {
  const { needsModeChoice, MODE_CHOICES } = await import("../src/appMode.ts");
  assert.equal(needsModeChoice(null), true);
  assert.equal(needsModeChoice(""), true);
  assert.equal(needsModeChoice("light"), false);
  assert.equal(needsModeChoice("advanced"), false);
  assert.deepEqual(MODE_CHOICES.map(c => c.key), ["light", "advanced"]);
});

test("presets without Git suggest Light, the rest Advanced", async () => {
  const { suggestedMode } = await import("../src/appMode.ts");
  const { findPreset } = await import("../src/boardPresets.ts");
  assert.equal(suggestedMode(findPreset("todos")), "light");
  assert.equal(suggestedMode(findPreset("ecosystem")), "advanced");
  assert.equal(suggestedMode(findPreset("studies")), "advanced");
  assert.equal(suggestedMode(null), "advanced");
});

test("light uses plain words; advanced keeps the developer wording", async () => {
  const { modeCopy } = await import("../src/appMode.ts");
  assert.equal(modeCopy("light").subtitle, "task board");
  assert.ok(!/id|repo/.test(modeCopy("light").searchPlaceholder));
  assert.equal(modeCopy("advanced").subtitle, "command board");
  assert.match(modeCopy("advanced").searchPlaceholder, /repo/);
});
