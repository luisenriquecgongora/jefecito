import test from "node:test";
import assert from "node:assert/strict";
import { addPendingImage, imageFiles, NEW_TASK_MAX_IMAGES, NEW_TASK_MAX_IMAGE_BYTES } from "../src/newTask.ts";

const img = (n: number, bytes = 10) => ({ name: `i${n}.png`, dataUrl: `data:image/png;base64,${n}`, bytes });

test("adds images and skips duplicates", () => {
  let r = addPendingImage([], img(1));
  r = addPendingImage(r.list, img(2));
  r = addPendingImage(r.list, img(1));
  assert.deepEqual(r.list.map(x => x.name), ["i1.png", "i2.png"]);
  assert.equal(r.error, "");
});

test("refuses images over the size cap or past the count cap", () => {
  assert.match(addPendingImage([], img(1, NEW_TASK_MAX_IMAGE_BYTES + 1)).error, /20 MB/);
  const full = Array.from({ length: NEW_TASK_MAX_IMAGES }, (_, i) => img(i));
  const r = addPendingImage(full, img(99));
  assert.equal(r.list.length, NEW_TASK_MAX_IMAGES);
  assert.match(r.error, /At most/);
});

test("imageFiles keeps only image files", () => {
  const f = (type: string, kind = "file") => ({ kind, type, getAsFile: () => ({ type } as unknown as File) });
  const files = imageFiles([f("image/png"), f("text/plain"), f("image/jpeg"), f("image/png", "string")]);
  assert.deepEqual(files.map(x => x.type), ["image/png", "image/jpeg"]);
});
