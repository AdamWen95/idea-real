import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import {
  filmSampleFrames,
  filmSampleImage,
} from "../server/production/film-samples.js";
import type { QualityFrame } from "../shared/quality.js";

const frame = (time: number, visible: number): QualityFrame => ({
  time,
  runId: "run",
  artifactId: String(time),
  metrics: Array.from({ length: visible }, () => ({ opacity: 1 })),
});
test("film evidence retains process and final states in chronological order", () => {
  const samples = filmSampleFrames([
    frame(0, 2),
    frame(3, 5),
    frame(6.5, 5),
    frame(10, 10),
  ]);
  assert.deepEqual(
    samples.map((f) => f.time),
    [3, 6.5, 10],
  );
  assert.equal(filmSampleFrames([frame(0, 1)]).length, 1);
  assert.throws(() => filmSampleFrames([]), /采样/);
});
test("film contact sheet preserves ordered pixels without creating extra image inputs", async () => {
  const buffers = await Promise.all(
    ["#ff0000", "#0000ff"].map((background) =>
      sharp({ create: { width: 20, height: 10, channels: 3, background } })
        .png()
        .toBuffer(),
    ),
  );
  const result = await filmSampleImage(buffers),
    image = sharp(result);
  const metadata = await image.metadata();
  assert.equal(metadata.width, 20);
  assert.equal(metadata.height, 20);
  const pixels = await image.removeAlpha().raw().toBuffer();
  assert.deepEqual([...pixels.subarray(0, 3)], [255, 0, 0]);
  assert.deepEqual(
    [...pixels.subarray(20 * 10 * 3, 20 * 10 * 3 + 3)],
    [0, 0, 255],
  );
  await assert.rejects(filmSampleImage([...buffers, ...buffers]), /采样/);
});
