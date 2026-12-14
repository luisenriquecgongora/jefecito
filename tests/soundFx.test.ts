import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SOUND_SETTINGS, detectSoundEvents, parseSoundSettings } from "../src/soundFx.ts";

test("parseSoundSettings defaults to subtle mode and validates stored fields", () => {
  const def = parseSoundSettings(null);
  assert.equal(def.mode, "subtle");
  assert.equal(def.events.finished, true);
  assert.equal(def.events.approval, true);

  const custom = parseSoundSettings(JSON.stringify({ mode: "retro", volume: 0.8, onlyUnfocused: true, events: { finished: false } }));
  assert.equal(custom.mode, "retro");
  assert.equal(custom.volume, 0.8);
  assert.equal(custom.onlyUnfocused, true);
  assert.equal(custom.events.finished, false);
  assert.equal(custom.events.waiting, true);

  assert.deepEqual(parseSoundSettings("not json"), DEFAULT_SOUND_SETTINGS);
});

test("detectSoundEvents fires only on genuine state transitions and skips initial load", () => {
  const s1 = { terminalStates: { A: "working" as const, B: "idle" as const }, pendingGateIds: [], doneTaskIds: [] };
  assert.deepEqual(detectSoundEvents(null, s1), []);

  // A finishes (working -> idle), B hits waiting, new gate G1 appears
  const s2 = { terminalStates: { A: "idle" as const, B: "waiting" as const }, pendingGateIds: ["G1"], doneTaskIds: ["T9"] };
  assert.deepEqual(detectSoundEvents(s1, s2), ["approval", "waiting", "finished"]);

  // Repeating the same snapshot produces no duplicate sounds
  assert.deepEqual(detectSoundEvents(s2, s2), []);

  // Limit takes top priority
  const s3 = { terminalStates: { A: "limit" as const, B: "plan" as const }, pendingGateIds: ["G1"], doneTaskIds: ["T9"] };
  assert.deepEqual(detectSoundEvents(s2, s3), ["limit", "plan"]);
});
