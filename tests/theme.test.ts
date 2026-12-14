import test from "node:test";
import assert from "node:assert/strict";
import { nextTheme, parseThemePreference, resolveTheme } from "../src/theme.ts";

test("theme preference parsing falls back to light for missing or invalid values", () => {
  assert.equal(parseThemePreference(null), "light");
  assert.equal(parseThemePreference(undefined), "light");
  assert.equal(parseThemePreference("sepia"), "light");
  assert.equal(parseThemePreference("light"), "light");
  assert.equal(parseThemePreference("dark"), "dark");
  assert.equal(parseThemePreference("system"), "system");
});

test("theme resolution respects explicit choices and follows OS scheme in system mode", () => {
  assert.equal(resolveTheme("light", true), "light");
  assert.equal(resolveTheme("dark", false), "dark");
  assert.equal(resolveTheme("system", true), "dark");
  assert.equal(resolveTheme("system", false), "light");
});

test("nextTheme flips the active light/dark theme", () => {
  assert.equal(nextTheme("light"), "dark");
  assert.equal(nextTheme("dark"), "light");
});
