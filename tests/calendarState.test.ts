import test from "node:test";
import assert from "node:assert/strict";
import { monthWeeks, weekBars, periodPhase, periodProgress, periodWhen, parseWorkspaceView, addDays } from "../src/calendarState.ts";

const per = (id: string, startDate: string, endDate: string, taskIds: string[] = []) =>
  ({ id, title: id, startDate, endDate, color: "#000", note: "", goalIds: [], taskIds, createdAt: "", updatedAt: "" });

test("month grid starts on Monday and covers the whole month", () => {
  const weeks = monthWeeks(2027, 0); // January 2027: the 1st is a Friday
  assert.equal(weeks[0][0].day, "2026-12-28");
  assert.equal(weeks[0][4].day, "2027-01-01");
  assert.equal(weeks[0][0].inMonth, false);
  assert.equal(weeks.at(-1)!.at(-1)!.day, "2027-01-31");
  assert.ok(weeks.every(w => w.length === 7));
  assert.equal(addDays("2027-02-28", 1), "2027-03-01");
});

test("overlapping periods stack into lanes and clip to the week", () => {
  const week = "2027-01-04"; // Monday
  const bars = weekBars([per("Q1", "2027-01-01", "2027-03-31"), per("S1", "2027-01-05", "2027-01-08"), per("S0", "2027-01-09", "2027-01-20"), per("OLD", "2026-12-01", "2026-12-31")], week);
  const by = Object.fromEntries(bars.map(b => [b.period.id, b]));
  assert.deepEqual(Object.keys(by).sort(), ["Q1", "S0", "S1"], "periods outside the week are skipped");
  assert.deepEqual([by.Q1.startCol, by.Q1.endCol, by.Q1.lane, by.Q1.continuesBefore, by.Q1.continuesAfter], [0, 6, 0, true, true]);
  assert.deepEqual([by.S1.startCol, by.S1.endCol, by.S1.lane], [1, 4, 1]);
  assert.deepEqual([by.S0.startCol, by.S0.endCol, by.S0.lane], [5, 6, 1], "a free lane is reused once the earlier bar ends");
});

test("phase, countdown and progress of a period", () => {
  const p = per("S", "2027-01-04", "2027-01-15", ["A", "B", "C", "GONE"]);
  assert.equal(periodPhase(p, "2027-01-03"), "upcoming");
  assert.equal(periodPhase(p, "2027-01-15"), "current");
  assert.equal(periodPhase(p, "2027-01-16"), "past");
  assert.equal(periodWhen(p, "2027-01-02"), "starts in 2 days");
  assert.equal(periodWhen(p, "2027-01-14"), "1 day left");
  assert.equal(periodWhen(p, "2027-01-15"), "last day");
  assert.equal(periodWhen(p, "2027-01-20"), "ended 5 days ago");
  const statuses = [
    { key: "todo", isDone: false, isCancelled: false },
    { key: "done", isDone: true, isCancelled: false },
    { key: "nope", isDone: false, isCancelled: true },
  ];
  const projects = [{ id: "P", statuses }] as any;
  const tasks = [{ id: "A", projectId: "P", status: "done" }, { id: "B", projectId: "P", status: "todo" }, { id: "C", projectId: "P", status: "nope" }] as any;
  assert.deepEqual(periodProgress(p, tasks, projects), { total: 2, done: 1, missing: 1, pct: 50 });
  assert.equal(parseWorkspaceView("calendar"), "calendar");
  assert.equal(parseWorkspaceView(null), "boards");
});
