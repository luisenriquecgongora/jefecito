import test from "node:test";
import assert from "node:assert/strict";
import { avatarForHarness, buildOfficeTower, FLOOR_HEIGHT, inferDeskActivity } from "../src/officeState.ts";
import { computeFitCamera, hitTestDesks, hitTestFloors, isoProject } from "../src/officeIso.ts";
import type { Project, Task } from "../src/types.ts";
import type { TerminalTail } from "../src/terminalState.ts";

const makeProject = (id: string, name: string): Project => ({
  id,
  name,
  description: "",
  ticketPrefix: "JEF",
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  paths: [],
  statuses: [
    { key: "backlog", label: "Backlog", color: "#9AA3AD", description: "", position: 0, isDone: false, isCancelled: false, wipLimit: 0 },
    { key: "in_progress", label: "Doing", color: "#C2410C", description: "", position: 1, isDone: false, isCancelled: false, wipLimit: 0 },
    { key: "done", label: "Done", color: "#2F7A4F", description: "", position: 2, isDone: true, isCancelled: false, wipLimit: 0 },
  ],
});

const makeTask = (id: string, projectId: string, status: string, title = id): Task => ({
  id,
  projectId,
  title,
  description: "",
  status,
  priority: "normal",
  kind: "task",
  repoPath: "",
  branch: "",
  owner: "",
  sourceHarness: "cli",
  sessionId: "",
  acceptance: "",
  notes: "",
  claimedBy: "",
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
});

test("avatarForHarness maps each known harness to its distinct character style", () => {
  assert.equal(avatarForHarness("Claude").key, "claude");
  assert.equal(avatarForHarness("Codex").key, "codex");
  assert.equal(avatarForHarness("Antigravity").key, "antigravity");
  assert.equal(avatarForHarness("OpenCode").key, "opencode");
  assert.equal(avatarForHarness("Grok").key, "grok");
  assert.equal(avatarForHarness(null).key, "shell");
});

test("buildOfficeTower stacks one floor per board, orders desks by urgency, and flags floor alerts", () => {
  const projects = [makeProject("P1", "Jefecito"), makeProject("P2", "Tornamesa")];
  const tasks = [
    makeTask("JEF-1", "P1", "in_progress", "Working ticket"),
    makeTask("JEF-2", "P1", "in_progress", "Waiting ticket"),
    makeTask("JEF-3", "P1", "in_progress", "Reserved desk ticket"),
    makeTask("JEF-4", "P1", "backlog", "Backlog hidden"),
    makeTask("TOR-1", "P2", "in_progress", "Limit ticket"),
  ];
  const tails: Record<string, TerminalTail> = {
    "JEF-1": { lines: ["compiling..."], state: "working", quietSecs: 0, harness: "Claude" },
    "JEF-2": { lines: ["Approve? [y/N]"], state: "waiting", quietSecs: 12, harness: "OpenCode" },
    "TOR-1": { lines: ["Usage limit reached"], state: "limit", quietSecs: 20, harness: "Antigravity" },
  };

  const tower = buildOfficeTower(projects, tasks, tails, ["JEF-1", "JEF-2", "TOR-1"], true);
  assert.equal(tower.length, 2);
  assert.equal(tower[0].floorLabel, "F1");
  assert.equal(tower[0].y, 0);
  assert.equal(tower[1].floorLabel, "F2");
  assert.equal(tower[1].y, FLOOR_HEIGHT);
  assert.equal(tower[0].width, tower[1].width, "tower floors share a uniform footprint");

  // Floor 1: stable desk order by taskId (never shuffles seats on transient working/waiting/idle flips); backlog is omitted.
  assert.deepEqual(tower[0].desks.map(d => d.taskId), ["JEF-1", "JEF-2", "JEF-3"]);
  assert.equal(tower[0].counts.occupied, 2);
  assert.equal(tower[0].counts.reserved, 1);
  assert.equal(tower[0].alert, "waiting");

  // Flipping JEF-1 from working -> idle keeps the exact same permanent desk coordinates.
  const flipped = buildOfficeTower(
    projects,
    tasks,
    { ...tails, "JEF-1": { ...tails["JEF-1"], state: "idle" } },
    ["JEF-1", "JEF-2", "TOR-1"],
    true,
  );
  assert.deepEqual(flipped[0].desks.map(d => d.taskId), ["JEF-1", "JEF-2", "JEF-3"]);
  assert.equal(flipped[0].desks[0].x, tower[0].desks[0].x);
  assert.equal(flipped[0].desks[0].z, tower[0].desks[0].z);

  // Floor 2: limit alert bubbles up.
  assert.equal(tower[1].alert, "limit");
  assert.equal(tower[1].desks[0].avatar.key, "antigravity");

  // With includeReserved=false, only occupied desks appear (in stable taskId order).
  const occupiedOnly = buildOfficeTower(projects, tasks, tails, ["JEF-1", "JEF-2", "TOR-1"], false);
  assert.deepEqual(occupiedOnly[0].desks.map(d => d.taskId), ["JEF-1", "JEF-2"]);

  // Unarchived Done tickets rest at their desk with done=true; archived Done tickets leave the desk
  // (even if a stale terminal tail lingers) and hang out in the Kitchen/Arcade lounge instead!
  const withDoneAndArchived = buildOfficeTower(
    [projects[0]],
    [
      ...tasks.filter(t => t.projectId === "P1"),
      makeTask("JEF-5", "P1", "done", "Finished ticket resting"),
      { ...makeTask("JEF-6", "P1", "done", "Archived ticket"), archivedAt: "2026-12-14T10:00:00Z" },
    ],
    { ...tails, "JEF-6": { lines: ["stale output"], state: "idle", quietSecs: 30, harness: "Claude" } },
    ["JEF-1", "JEF-2", "JEF-6"],
    true,
  );
  const doneDesk = withDoneAndArchived[0].desks.find(d => d.taskId === "JEF-5");
  assert.equal(doneDesk?.done, true);
  assert.equal(doneDesk?.occupied, false);
  assert.equal(withDoneAndArchived[0].counts.done, 1);
  assert.equal(withDoneAndArchived[0].desks.some(d => d.taskId === "JEF-6"), false);
  assert.equal(withDoneAndArchived[0].lounge.some(g => g.taskId === "JEF-6"), true);

  // Tickets still in To Do (ready / to_do) stay out of the worker area unless an agent is actively working.
  const projWithPlanning: Project = {
    ...projects[0],
    statuses: [
      { key: "backlog", label: "Backlog", color: "#9AA3AD", description: "", position: 0, isDone: false, isCancelled: false, wipLimit: 0 },
      { key: "ready", label: "To Do", color: "#9AA3AD", description: "", position: 1, isDone: false, isCancelled: false, wipLimit: 0 },
      { key: "planning", label: "Planning", color: "#6366F1", description: "", position: 2, isDone: false, isCancelled: false, wipLimit: 0 },
      { key: "in_progress", label: "In Progress", color: "#C2410C", description: "", position: 3, isDone: false, isCancelled: false, wipLimit: 0 },
      { key: "done", label: "Done", color: "#2F7A4F", description: "", position: 4, isDone: true, isCancelled: false, wipLimit: 0 },
    ],
  };
  const filteredFloor = buildOfficeTower(
    [projWithPlanning],
    [
      makeTask("JEF-10", "P1", "ready", "Queued To Do with idle shell"),
      makeTask("JEF-11", "P1", "planning", "Planning ticket"),
      makeTask("JEF-12", "P1", "in_progress", "In Progress ticket"),
    ],
    { "JEF-10": { lines: ["$ "], state: "idle", quietSecs: 60, harness: "Shell" } },
    ["JEF-10"],
    true,
  )[0];
  assert.deepEqual(filteredFloor.desks.map(d => d.taskId), ["JEF-11", "JEF-12"]);
});

test("isometric projection and hit testing pick desks and tower floors accurately", () => {
  const projects = [makeProject("P1", "Jefecito"), makeProject("P2", "Tornamesa")];
  const tasks = [makeTask("JEF-1", "P1", "in_progress"), makeTask("TOR-1", "P2", "in_progress")];
  const tails: Record<string, TerminalTail> = {
    "JEF-1": { lines: [], state: "working", quietSecs: 0, harness: "Claude" },
    "TOR-1": { lines: [], state: "waiting", quietSecs: 5, harness: "Antigravity" },
  };
  const tower = buildOfficeTower(projects, tasks, tails, ["JEF-1", "TOR-1"], false);
  const cam = computeFitCamera(1000, 700, tower);
  assert.ok(cam.scale >= 11 && cam.scale <= 44);

  const desk = tower[1].desks[0];
  const pt = isoProject(desk.x, tower[1].y + 0.9, desk.z, cam);
  const hit = hitTestDesks(pt.x, pt.y, tower, cam);
  assert.equal(hit?.desk.taskId, "TOR-1");

  const floorPt = isoProject(0, tower[0].y, 0, cam);
  const floorHit = hitTestFloors(floorPt.x, floorPt.y, [tower[0]], cam);
  assert.equal(floorHit?.projectId, "P1");
});

test("inferDeskActivity surfaces live shell commands, builds, tests, edits, and quiet agent actions", () => {
  const shellCmd = inferDeskActivity("idle", ["esc to cancel"], "git push", true, 12);
  assert.equal(shellCmd.kind, "shell");
  assert.equal(shellCmd.badge, ">_ git push");

  const building = inferDeskActivity("idle", ["Compiling jefecito v0.15.2"], "Running Build-Jefecito.cmd", true, 10);
  assert.equal(building.kind, "build");
  assert.ok(building.badge.startsWith("⚙ "));

  const testing = inferDeskActivity("working", ["node --test tests/officeState.test.ts"], "node officeState.test.ts", true, 1);
  assert.equal(testing.kind, "test");

  const editing = inferDeskActivity("working", ["Editing src/App.tsx"], "Editing src/App.tsx", true, 1);
  assert.equal(editing.kind, "edit");

  const thinking = inferDeskActivity("idle", ["Thinking...", "esc to cancel"], null, true, 8);
  assert.equal(thinking.kind, "think");

  const quietIdle = inferDeskActivity("idle", ["PS C:\\repo>"], null, true, 60);
  assert.equal(quietIdle.kind, "idle");
});
