import test from "node:test";
import assert from "node:assert/strict";
import {
  cycleThemePreference,
  nextTheme,
  parseThemePreference,
  resolveDayPhase,
  resolveDayPhaseForPref,
  resolveTheme,
} from "../src/theme.ts";

test("theme preference parsing falls back to light for missing or invalid values", () => {
  assert.equal(parseThemePreference(null), "light");
  assert.equal(parseThemePreference(undefined), "light");
  assert.equal(parseThemePreference("sepia"), "light");
  assert.equal(parseThemePreference("light"), "light");
  assert.equal(parseThemePreference("dark"), "dark");
  assert.equal(parseThemePreference("live"), "live");
  assert.equal(parseThemePreference("system"), "system");
});

test("resolveDayPhase maps 24h clock hours across all six circadian phases", () => {
  assert.equal(resolveDayPhase(6.0), "dawn");
  assert.equal(resolveDayPhase(9.5), "morning");
  assert.equal(resolveDayPhase(14.0), "day");
  assert.equal(resolveDayPhase(18.25), "golden");
  assert.equal(resolveDayPhase(20.0), "dusk");
  assert.equal(resolveDayPhase(23.0), "night");
  assert.equal(resolveDayPhase(3.5), "night");
});

test("theme resolution respects explicit choices, OS scheme, and Live time of day", () => {
  assert.equal(resolveTheme("light", true), "light");
  assert.equal(resolveTheme("dark", false), "dark");
  assert.equal(resolveTheme("system", true), "dark");
  assert.equal(resolveTheme("system", false), "light");

  const morning = new Date(2026, 5, 1, 9, 30);
  const dusk = new Date(2026, 5, 1, 20, 0);
  assert.equal(resolveTheme("live", true, morning), "light");
  assert.equal(resolveDayPhaseForPref("live", morning), "morning");
  assert.equal(resolveTheme("live", false, dusk), "dark");
  assert.equal(resolveDayPhaseForPref("live", dusk), "dusk");
  assert.equal(resolveDayPhaseForPref("dark", dusk), null);
});

test("nextTheme flips light/dark and cycleThemePreference rotates light -> dark -> live", () => {
  assert.equal(nextTheme("light"), "dark");
  assert.equal(nextTheme("dark"), "light");
  assert.equal(cycleThemePreference("light"), "dark");
  assert.equal(cycleThemePreference("dark"), "live");
  assert.equal(cycleThemePreference("live"), "light");
  assert.equal(cycleThemePreference("system"), "live");
});
