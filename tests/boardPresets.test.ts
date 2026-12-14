import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_FEATURES, BOARD_PRESETS, featureEnabled, findPreset, presetSummary, visibleDetailTabs } from "../src/boardPresets.ts";

test("every preset has one done and one cancelled column, unique keys and positions", () => {
  for (const bp of BOARD_PRESETS) {
    const keys = bp.columns.map(c => c.key);
    assert.equal(new Set(keys).size, keys.length, bp.key);
    assert.equal(bp.columns.filter(c => c.isDone).length, 1, `${bp.key} done`);
    assert.equal(bp.columns.filter(c => c.isCancelled).length, 1, `${bp.key} cancelled`);
    assert.deepEqual(bp.columns.map(c => c.position), bp.columns.map((_, i) => i));
    for (const f of bp.disabledFeatures) assert.ok(BOARD_FEATURES.some(x => x.key === f), f);
  }
});

test("presets go from everything on to a plain to-do list", () => {
  assert.deepEqual(findPreset("ecosystem")!.disabledFeatures, []);
  assert.equal(findPreset("ecosystem")!.workflow, "auto_dev_confirm_prod");
  const todos = findPreset("todos")!;
  assert.equal(todos.workflow, null);
  assert.equal(todos.terminalPreviewLines, 0);
  assert.deepEqual(todos.columns.map(c => c.label), ["Inbox", "Today", "Later", "Done", "Dropped"]);
  assert.equal(findPreset("nope"), undefined);
});

test("switched-off features hide their ticket tabs", () => {
  assert.deepEqual(visibleDetailTabs(null), ["details", "plan", "updates", "git", "terminal", "screens", "board"]);
  assert.deepEqual(visibleDetailTabs({ disabledFeatures: findPreset("todos")!.disabledFeatures }), ["details", "updates"]);
  assert.ok(!featureEnabled({ disabledFeatures: ["git"] }, "git"));
  assert.ok(featureEnabled({ disabledFeatures: ["git"] }, "terminal"));
  assert.ok(featureEnabled(undefined, "gates"));
});

test("the studies preset keeps epics for modules and drops merge gates", () => {
  const st = findPreset("studies")!;
  assert.ok(st.columns.some(c => c.key === "submitted" && !c.isDone), "submitted work is not done until feedback");
  assert.deepEqual(st.disabledFeatures, ["gates"]);
  assert.equal(st.workflow, null);
  assert.ok(visibleDetailTabs({ disabledFeatures: st.disabledFeatures }).includes("plan"));
});

test("the settings bar names the preset and counts the features that are on", () => {
  assert.equal(presetSummary({ boardPreset: "studies", disabledFeatures: ["gates"] }), "Studies · 6 of 7 features on");
  assert.equal(presetSummary({ boardPreset: "", disabledFeatures: [] }), "None · 7 of 7 features on");
  assert.equal(presetSummary({ boardPreset: "gone", disabledFeatures: ["epics", "plan"] }), "None · 5 of 7 features on");
  assert.equal(presetSummary(null), "None · 7 of 7 features on");
});

test("the solo preset drops epics while keeping plans and agent tools", () => {
  const solo = findPreset("solo")!;
  assert.deepEqual(solo.disabledFeatures, ["epics"]);
  assert.equal(solo.workflow, "fast_prototype");
  assert.ok(visibleDetailTabs({ disabledFeatures: solo.disabledFeatures }).includes("plan"));
  assert.ok(!featureEnabled({ disabledFeatures: solo.disabledFeatures }, "epics"));
});

test("the content calendar goes from ideas to published, with campaigns as epics and no repos", () => {
  const cc = findPreset("content")!;
  assert.deepEqual(cc.columns.map(c => c.label), ["Ideas", "Drafting", "Review", "Scheduled", "Published", "Dropped"]);
  assert.ok(cc.columns.find(c => c.key === "scheduled" && !c.isDone), "scheduled is not published yet");
  assert.equal(cc.workflow, null);
  assert.deepEqual(visibleDetailTabs({ disabledFeatures: cc.disabledFeatures }), ["details", "updates", "terminal", "screens", "board"]);
  assert.ok(featureEnabled({ disabledFeatures: cc.disabledFeatures }, "epics"));
});
