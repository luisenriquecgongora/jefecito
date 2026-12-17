import test from "node:test";
import assert from "node:assert/strict";
import { classrooms, outsideLayout, parcelTone, parkSpot, policeStation, postOffice, researchLab, skillInUse } from "../src/outside.ts";

test("the street and lots sit to the right of the floor, back to front", () => {
  const l = outsideLayout(20, 14);
  assert.ok(l.road.x0 > 20, "street starts past the floor");
  assert.deepEqual(l.lots.map(x => x.kind), ["university", "lab", "police", "post", "park"]);
  for (let i = 1; i < l.lots.length; i++) assert.ok(l.lots[i].z0 > l.lots[i - 1].z1, "lots do not overlap");
  assert.ok(l.lots[4].z1 <= l.z1 + 1e-9, "park ends at the front edge");
  assert.ok(l.maxX > l.lots[0].x1);
});

test("park spots stay inside the park", () => {
  const l = outsideLayout(10, 12);
  const park = l.lots[4];
  for (const [u, v] of [[0, 0], [1, 1], [0.5, 0.5]]) {
    const p = parkSpot(l, u, v);
    assert.ok(p.x > park.x0 && p.x < park.x1 && p.z > park.z0 && p.z < park.z1);
  }
});

test("open PRs become parcels, failing first; merged today count as delivered", () => {
  const now = Date.parse("2026-12-17T12:00:00Z");
  const r = postOffice({
    "JEF-1": { number: 5, repo: "web", state: "OPEN", draft: false, checks: "SUCCESS", updatedAt: "2026-12-17T10:00:00Z" },
    "JEF-2": { number: 7, repo: "api", state: "OPEN", draft: true, checks: "FAILURE", updatedAt: "2026-12-17T10:00:00Z" },
    "JEF-3": { number: 9, repo: "api", state: "MERGED", draft: false, checks: "SUCCESS", updatedAt: "2026-12-17T09:00:00Z" },
    "JEF-4": { number: 2, repo: "api", state: "MERGED", draft: false, checks: null, updatedAt: "2026-12-10T09:00:00Z" },
    "JEF-5": { number: 3, repo: "api", state: "CLOSED", draft: false, checks: null, updatedAt: "2026-12-17T09:00:00Z" },
  }, now);
  assert.deepEqual(r.parcels.map(p => [p.label, p.tone, p.draft]), [["api#7", "failing", true], ["web#5", "passing", false]]);
  assert.equal(r.open, 2);
  assert.equal(r.delivered, 1);
  assert.equal(parcelTone("PENDING"), "running");
  assert.equal(parcelTone(undefined), "none");
});

test("police: officers for waiting gates, alerts summed, unknown stays unknown", () => {
  assert.deepEqual(policeStation(6, [{ repo: "a", dependabot: 3, secrets: null }, { repo: "b", dependabot: 2, secrets: null }]), { officers: 4, gates: 6, dependabot: 5, secrets: null });
  assert.deepEqual(policeStation(0, null), { officers: 0, gates: 0, dependabot: null, secrets: null });
});

test("a worker using a skill is spotted from its terminal", () => {
  const skills = [{ name: "deploy", source: "project" }, { name: "deploy-check", source: "user" }, { name: "graphify", source: "user" }];
  assert.equal(skillInUse(["● Skill(deploy-check)", "  ⎿ Loading"], skills), "deploy-check");
  assert.equal(skillInUse(["Launching skill: graphify"], skills), "graphify");
  assert.equal(skillInUse(["npm run deploy"], skills), null, "a skill name without the word skill is not a skill use");
  assert.equal(skillInUse(["the skill to redeploy"], skills), null, "part of a word does not count");
});

test("classrooms: skills in use first, then the board's, then the user's", () => {
  const skills = [{ name: "b-user", source: "user" }, { name: "a-proj", source: "project" }, { name: "z-proj", source: "project" }, { name: "c-user", source: "user" }];
  assert.deepEqual(classrooms(skills, new Set(["c-user"]), 3).map(s => s.name), ["c-user", "a-proj", "z-proj"]);
});

test("the research lab shows the switch, today's budget and proposals waiting", () => {
  assert.equal(researchLab(null, 0).label, "🔬 Research lab · off");
  assert.equal(researchLab({ enabled: false, used: 0, budget: 3 }, 2).label, "🔬 Research lab · off · 2 to review");
  const on = researchLab({ enabled: true, used: 1, budget: 3 }, 1);
  assert.equal(on.label, "🔬 Research lab · on · 1/3 today · 1 to review");
  assert.deepEqual([on.on, on.used, on.budget, on.waiting], [true, 1, 3, 1]);
});
