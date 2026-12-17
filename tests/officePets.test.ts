import test from "node:test";
import assert from "node:assert/strict";
import { greetArrival, newPet, petGoal, petRoomFor, stepPet, type PetDesk } from "../src/officePets.ts";

const room = petRoomFor(14, 10, false);
const night = petRoomFor(14, 10, true);
const desk = (over: Partial<PetDesk>): PetDesk => ({ taskId: "JEF-1", title: "Fix login", x: 1, z: 1, occupied: true, needsYou: false, busy: false, quietSecs: 0, ...over });
const always = (v: number) => () => v;

test("at night both pets go to bed", () => {
  assert.equal(petGoal("dog", [desk({ needsYou: true })], night).activity, "sleep");
  assert.equal(petGoal("cat", [], night).activity, "sleep");
});

test("the dog keeps a stuck worker company first", () => {
  const g = petGoal("dog", [desk({ taskId: "A", busy: true }), desk({ taskId: "B", title: "Deploy", needsYou: true })], room, always(0.9));
  assert.equal(g.activity, "comfort");
  assert.equal(g.targetId, "B");
  assert.match(g.label, /Byte keeps Deploy company/);
});

test("with nobody stuck the dog visits, begs in the kitchen, or wanders", () => {
  const desks = [desk({ busy: true })];
  assert.equal(petGoal("dog", desks, room, always(0.1)).activity, "visit");
  assert.equal(petGoal("dog", desks, room, always(0.4)).activity, "kitchen");
  assert.equal(petGoal("dog", desks, room, always(0.9)).activity, "wander");
  assert.equal(petGoal("dog", [], room, always(0.1)).activity, "kitchen", "nobody to visit");
});

test("the cat sits on a busy keyboard, naps on quiet desks, or suns by the window", () => {
  const busy = desk({ taskId: "BUSY", busy: true, quietSecs: 5 });
  const quiet = desk({ taskId: "QUIET", quietSecs: 600 });
  assert.equal(petGoal("cat", [busy, quiet], room, always(0.1)).activity, "keyboard");
  const nap = petGoal("cat", [busy, quiet], room, always(0.5));
  assert.equal(nap.activity, "nap");
  assert.equal(nap.targetId, "QUIET");
  assert.equal(petGoal("cat", [busy, quiet], room, always(0.8)).activity, "window");
  assert.equal(petGoal("cat", [desk({ needsYou: true, quietSecs: 900 })], room, always(0.5)).activity, "window", "no nap on a desk waiting for you");
});

test("pets walk to their goal, stay, then decide again", () => {
  let dog = newPet("dog", room);
  assert.equal(dog.activity, "sleep");
  dog = stepPet(dog, 2, [desk({ needsYou: true })], room, always(0.9));
  assert.equal(dog.activity, "comfort");
  assert.ok(dog.walking);
  for (let i = 0; i < 200 && dog.walking; i++) dog = stepPet(dog, 0.1, [desk({ needsYou: true })], room, always(0.9));
  assert.equal(dog.walking, false, "arrived");
  assert.ok(Math.abs(dog.x - 1.75) < 1e-9 && Math.abs(dog.z - 1.55) < 1e-9);
  const stay = stepPet(dog, 1, [desk({ needsYou: true })], room, always(0.9));
  assert.equal(stay.activity, "comfort");
  assert.ok(stay.dwell < dog.dwell);
});

test("a pet leaves a desk that no longer fits (answered, busy again, or gone)", () => {
  let dog = newPet("dog", room);
  dog = { ...stepPet(dog, 2, [desk({ needsYou: true })], room, always(0.9)), walking: false };
  const answered = stepPet(dog, 0.1, [desk({ needsYou: false, busy: true })], room, always(0.9));
  assert.notEqual(answered.activity, "comfort");
  let cat = { ...newPet("cat", room), activity: "nap" as const, targetId: "JEF-1", dwell: 20, walking: false };
  cat = stepPet(cat, 0.1, [], room, always(0.8));
  assert.equal(cat.activity, "window", "desk gone");
});

test("night sends an awake pet to bed; the dog greets arrivals and the cat ignores them", () => {
  const dog = { ...newPet("dog", room), activity: "wander" as const, dwell: 10 };
  assert.equal(stepPet(dog, 0.1, [], night).activity, "sleep");
  const greeting = greetArrival(dog, room, "Fix login");
  assert.equal(greeting.activity, "greet");
  assert.match(greeting.label, /greet Fix login/);
  const cat = newPet("cat", room);
  assert.equal(greetArrival(cat, room, "x"), cat);
  assert.equal(greetArrival(dog, night, "x"), dog, "nobody greets at night");
});

test("with a park across the street the dog goes for walks there", () => {
  const room = { ...petRoomFor(12, 10, false), park: { x0: 30, x1: 34, z0: 2, z1: 5 } };
  const g = petGoal("dog", [], room, () => 0.6);
  assert.equal(g.activity, "walk");
  assert.ok(g.x > 30 && g.x < 34 && g.z > 2 && g.z < 5, "the spot is inside the park");
  assert.notEqual(petGoal("dog", [], petRoomFor(12, 10, false), () => 0.6).activity, "walk", "no park, no walk");
});
