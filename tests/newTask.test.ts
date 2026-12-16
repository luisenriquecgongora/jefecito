import test from "node:test";
import assert from "node:assert/strict";
import { buildNewTaskInput, defaultNewTaskParent, hasDraftText, parseStoredDraft, type NewTaskDraft, type NewTaskContext } from "../src/newTask.ts";

const CTX: NewTaskContext = {
  projectId: "PRJ-1",
  statuses: [{ key: "backlog" }, { key: "ready" }],
  repoFilter: "all",
  primaryPath: "/workspace/jefecito",
};

const draft = (over: Partial<NewTaskDraft> = {}): NewTaskDraft => ({
  title: "Add login", description: "", acceptance: "", priority: "P2", status: "ready", repo: "", ...over,
});

test("blank title yields null", () => {
  assert.equal(buildNewTaskInput(draft({ title: "   " }), CTX), null);
});

test("description is trimmed and included", () => {
  const input = buildNewTaskInput(draft({ description: "  Why: users asked.\n" }), CTX);
  assert.equal(input?.description, "Why: users asked.");
});

test("blank description is omitted", () => {
  const input = buildNewTaskInput(draft({ description: "  \n " }), CTX);
  assert.ok(input && !("description" in input));
});

test("unknown status falls back to the first workflow status", () => {
  const input = buildNewTaskInput(draft({ status: "gone" }), CTX);
  assert.equal(input?.status, "backlog");
});

test("repo resolves from draft, then filter, then project primary", () => {
  assert.equal(buildNewTaskInput(draft({ repo: " /r " }), CTX)?.repoPath, "/r");
  assert.equal(buildNewTaskInput(draft(), { ...CTX, repoFilter: "/f" })?.repoPath, "/f");
  assert.equal(buildNewTaskInput(draft(), CTX)?.repoPath, "/workspace/jefecito");
});

test("acceptance criteria are trimmed and included, blank omitted", () => {
  assert.equal(buildNewTaskInput(draft({ acceptance: " - [ ] works \n" }), CTX)?.acceptance, "- [ ] works");
  const input = buildNewTaskInput(draft({ acceptance: "   " }), CTX);
  assert.ok(input && !("acceptance" in input));
});

test("parseStoredDraft tolerates missing, malformed and wrongly typed data", () => {
  const empty = { title: "", description: "", acceptance: "" };
  assert.deepEqual(parseStoredDraft(null), empty);
  assert.deepEqual(parseStoredDraft("{not json"), empty);
  assert.deepEqual(parseStoredDraft("42"), empty);
  assert.deepEqual(parseStoredDraft('{"title":"T","description":7}'), { title: "T", description: "", acceptance: "" });
});

test("hasDraftText ignores whitespace-only fields", () => {
  assert.equal(hasDraftText({ title: " ", description: "\n", acceptance: "" }), false);
  assert.equal(hasDraftText({ title: "", description: "", acceptance: "x" }), true);
});

test("a ticket created under an epic carries its parentId", () => {
  assert.equal(buildNewTaskInput(draft({ parentId: "JEF-EPIC" }), CTX)?.parentId, "JEF-EPIC");
  assert.equal("parentId" in (buildNewTaskInput(draft({ parentId: " " }), CTX) || {}), false, "blank = top level");
});

test("the New task dialog starts under the open epic", () => {
  const byId = new Map([["E", { kind: "epic", projectId: "PRJ-1" }], ["T", { kind: "task", projectId: "PRJ-1" }]]);
  const t = (id: string, kind: string, parentId: string | null, projectId = "PRJ-1") => ({ id, kind, parentId, projectId });
  assert.equal(defaultNewTaskParent(t("E", "epic", null), byId, "PRJ-1"), "E", "epic open");
  assert.equal(defaultNewTaskParent(t("C", "task", "E"), byId, "PRJ-1"), "E", "child of an epic open");
  assert.equal(defaultNewTaskParent(t("S", "task", "T"), byId, "PRJ-1"), "", "subtask of a plain task");
  assert.equal(defaultNewTaskParent(t("E", "epic", null, "PRJ-2"), byId, "PRJ-1"), "", "other board");
  assert.equal(defaultNewTaskParent(null, byId, "PRJ-1"), "");
});
