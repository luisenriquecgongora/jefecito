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
