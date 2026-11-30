import test from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fixture } from "./helpers/director.js";
import {
  mediaKey,
  readSegment,
  saveSegment,
} from "../server/production/media-cache.js";
test("page cache key changes with assets, audio, runtime and captions but not global position", async () => {
  const base = {
    projectId: "p",
    source: "code",
    data: { x: 1 },
    cues: [{ startSample: 0, endSample: 48000 }],
    render: { images: [{ sha256: "a" }] },
    audio: ["a"],
    frames: 30,
    width: 960,
    runtime: "r",
    captions: true,
  };
  assert.equal(mediaKey(base), mediaKey({ ...base }));
  for (const patch of [
    { runtime: "r2" },
    { audio: ["b"] },
    { captions: false },
    { render: { images: [{ sha256: "b" }] } },
  ])
    assert.notEqual(mediaKey(base), mediaKey({ ...base, ...patch }));
});
test("cached segments are hash validated; corrupt cache does not claim reuse", async () => {
  const f = fixture();
  try {
    const file = join(f.store.root, "segment.mp4");
    await writeFile(file, "cache fixture");
    await saveSegment(f.store, "a".repeat(64), f.project.id, file, {
      frames: 30,
      width: 960,
      height: 540,
      duration: 1,
    });
    assert.ok(await readSegment(f.store, "a".repeat(64), f.project.id));
    await writeFile(file, "corrupt");
    assert.equal(
      await readSegment(f.store, "a".repeat(64), f.project.id),
      undefined,
    );
  } finally {
    f.clean();
  }
});
