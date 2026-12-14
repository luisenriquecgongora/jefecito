import test from "node:test";
import assert from "node:assert/strict";
import { resolveDeskPersona } from "../src/officePersonas.ts";

test("resolveDeskPersona adapts character species to ticket topic and harness in mixed mode", () => {
  const bug = resolveDeskPersona("JEF-1", "Fix crash on startup", "bug", "Claude", "#D97742", "#FDE68A", "mixed");
  assert.equal(bug.species, "ghost");

  const ui = resolveDeskPersona("JEF-2", "Update 3D pixel theme colors", "task", "Antigravity", "#6366F1", "#38BDF8", "mixed");
  assert.equal(ui.species, "cat");

  const emiliano = resolveDeskPersona("JEF-3", "Implement helper", "task", "Emiliano", "#14B8A6", "#99F6E4", "mixed");
  assert.equal(emiliano.species, "robot");
  assert.equal(emiliano.label, "Emiliano Bot");

  const plan = resolveDeskPersona("JEF-4", "Research architecture plan", "task", "Claude", "#D97742", "#FDE68A", "mixed");
  assert.ok(plan.species === "wizard" || plan.species === "owl");
});

test("resolveDeskPersona varies human hairstyles and skin tones in humans-only mode", () => {
  const seenStyles = new Set<string>();
  const seenSkins = new Set<string>();
  for (let i = 0; i < 16; i++) {
    const p = resolveDeskPersona(`JEF-100${i}`, "Regular feature", "task", "Codex", "#10B981", "#A7F3D0", "humans");
    assert.equal(p.species, "human");
    seenStyles.add(p.hairStyle);
    seenSkins.add(p.skin);
  }
  assert.ok(seenStyles.size >= 3, "should vary hairstyles across desks");
  assert.ok(seenSkins.size >= 3, "should vary skin tones across desks");
});
