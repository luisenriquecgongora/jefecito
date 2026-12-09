import test from "node:test";
import assert from "node:assert/strict";
import { rememberTab, tabForTicket } from "../src/detailTabMemory.ts";

const ALL = ["details", "plan", "updates", "git", "terminal", "screens"] as const;
function memStore() {
  const data: Record<string, string> = {};
  return { data, getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => { data[k] = v; } };
}

test("a ticket opens on Terminal only if that is where it was left", () => {
  const s = memStore();
  assert.equal(tabForTicket(s, "A", ALL), "details");
  rememberTab(s, "A", "terminal");
  rememberTab(s, "B", "git");
  assert.equal(tabForTicket(s, "A", ALL), "terminal");
  assert.equal(tabForTicket(s, "B", ALL), "git");
  assert.equal(tabForTicket(s, "C", ALL), "details", "other tickets are not affected");
  rememberTab(s, "A", "details");
  assert.equal(tabForTicket(s, "A", ALL), "details");
});

test("unknown tabs and broken storage fall back to Details", () => {
  const s = memStore();
  s.data["jefecito.detailTabByTicket"] = JSON.stringify({ A: "gone" });
  assert.equal(tabForTicket(s, "A", ALL), "details");
  s.data["jefecito.detailTabByTicket"] = "{oops";
  assert.equal(tabForTicket(s, "A", ALL), "details");
});

test("only the most recent 300 tickets are kept", () => {
  const s = memStore();
  for (let i = 0; i < 305; i++) rememberTab(s, `T${i}`, "plan");
  const kept = Object.keys(JSON.parse(s.data["jefecito.detailTabByTicket"]));
  assert.equal(kept.length, 300);
  assert.equal(tabForTicket(s, "T0", ALL), "details");
  assert.equal(tabForTicket(s, "T304", ALL), "plan");
});
