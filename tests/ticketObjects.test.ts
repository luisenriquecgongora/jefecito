import test from "node:test";
import assert from "node:assert/strict";
import { objectVoxels, TICKET_OBJECT_KINDS, ticketObject, ticketObjectLabel } from "../src/ticketObjects.ts";
import { ticketColor } from "../src/factoryState.ts";

test("a ticket always gets the same object", () => {
  assert.equal(ticketObject("JEF-7B21F57D"), ticketObject("JEF-7B21F57D"));
  assert.ok(TICKET_OBJECT_KINDS.includes(ticketObject("PLA-186EC335")));
});

test("objects spread across tickets, and seldom repeat together with the colour", () => {
  const ids = Array.from({ length: 200 }, (_, i) => `JEF-${(0x1000000 + i * 7919).toString(16).toUpperCase()}`);
  const kinds = new Set(ids.map(ticketObject));
  assert.ok(kinds.size >= 18, `only ${kinds.size} kinds used`);
  const pairs = new Set(ids.map(id => `${ticketObject(id)}|${ticketColor(id)}`));
  // 20 objects x 8 colours = 160 pairs; 200 independent picks fill about 114 of them on average.
  assert.ok(pairs.size >= 100, `only ${pairs.size} distinct object+colour pairs for 200 tickets (hashes correlated?)`);
});

test("every object has a name, fits its cell and carries the ticket colour", () => {
  for (const kind of TICKET_OBJECT_KINDS) {
    assert.ok(ticketObjectLabel(kind).length > 0);
    const voxels = objectVoxels(kind, "#123456");
    assert.ok(voxels.some(v => v[6] === "#123456"), `${kind} has no tinted part`);
    for (const [x, y, z, w, h, d] of voxels) {
      assert.ok(Math.abs(x) + w / 2 <= 0.5 + 1e-9 && Math.abs(z) + d / 2 <= 0.5 + 1e-9, `${kind} sticks out sideways`);
      assert.ok(y >= 0 && y + h <= 1 + 1e-9, `${kind} sticks out vertically`);
    }
  }
});

import { assignTicketObjects, giveTicketObjects, objectFor } from "../src/ticketObjects.ts";

test("no two tickets on a floor share an object (up to 20)", () => {
  const ids = Array.from({ length: 20 }, (_, i) => `JEF-${(0xA00000 + i * 977).toString(16).toUpperCase()}`);
  const got = assignTicketObjects(ids, {});
  assert.equal(new Set(Object.values(got)).size, 20);
  const more = assignTicketObjects([...ids, "JEF-EXTRA"], {});
  assert.equal(Object.keys(more).length, 21, "the 21st repeats rather than going without");
});

test("a ticket keeps its object when others join; duplicates from before get split", () => {
  const first = assignTicketObjects(["A", "B"], {});
  const later = assignTicketObjects(["A", "B", "C", "D"], first);
  assert.equal(later.A, first.A);
  assert.equal(later.B, first.B);
  const clash = assignTicketObjects(["X", "Y"], { X: "duck", Y: "duck" });
  assert.equal(clash.X, "duck", "first by ID keeps it");
  assert.notEqual(clash.Y, "duck");
});

test("given objects are remembered and shared by every view", () => {
  const mem = new Map<string, string>();
  const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
  giveTicketObjects([["P-1", "P-2", "P-3"]], store);
  const saved = JSON.parse(mem.get("jefecito.ticketObjects")!);
  assert.equal(saved["P-1"], objectFor("P-1"));
  assert.equal(new Set(["P-1", "P-2", "P-3"].map(objectFor)).size, 3);
});
