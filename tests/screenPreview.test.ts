import test from "node:test";
import assert from "node:assert/strict";
import { previewSlides, stepSlide } from "../src/screenPreview.ts";

const shot = (id: string, kind: string, createdAt: string) => ({ id, taskId: "T", kind, caption: "", fileName: "", mime: "image/png", bytes: 1, createdBy: "", harness: "", createdAt }) as any;

test("with a pair the preview opens on before -> after, then every shot", () => {
  const slides = previewSlides([shot("b1", "before", "1"), shot("a1", "after", "2"), shot("a2", "after", "3"), shot("o1", "other", "4")]);
  assert.deepEqual(slides.map(s => s.type === "compare" ? `compare ${s.before.id}>${s.after.id}` : s.shot.id), ["compare b1>a2", "a2", "a1", "o1", "b1"]);
});

test("without a pair there is no compare slide", () => {
  assert.deepEqual(previewSlides([shot("a1", "after", "1"), shot("o1", "other", "2")]).map(s => s.type), ["shot", "shot"]);
  assert.deepEqual(previewSlides([]), []);
});

test("arrows wrap around", () => {
  assert.equal(stepSlide(0, -1, 3), 2);
  assert.equal(stepSlide(2, 1, 3), 0);
  assert.equal(stepSlide(1, 1, 3), 2);
  assert.equal(stepSlide(0, 1, 0), 0);
});
