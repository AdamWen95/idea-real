import test from "node:test";
import assert from "node:assert/strict";
import { exampleProject } from "../shared/example.js";
import type { Project } from "../shared/schema.js";
import { cueTrack } from "../server/cues.js";
import { fingerprint } from "../server/sandbox/hash.js";
test("cue IDs survive voice replacement and unrelated text insertions; sample timing is exact", () => {
  const p = { ...exampleProject(), id: crypto.randomUUID() } as Project;
  p.scenes = p.scenes.slice(0, 2);
  p.scenes[0].audio = {
    hash: "a",
    duration: 2.345,
    clips: [
      { assetId: crypto.randomUUID(), text: "第一句", duration: 1.234 },
      { assetId: crypto.randomUUID(), text: "第二句", duration: 1.111 },
    ],
  };
  p.scenes[1].audio = {
    hash: "b",
    duration: 1,
    clips: [{ assetId: crypto.randomUUID(), text: "后页", duration: 1 }],
  };
  const original = cueTrack(p);
  assert.equal(original[0].endSample, 59232);
  assert.equal(original[1].startSample, 59232);
  assert.equal(original[1].endSample, 112560);
  assert.equal(original[2].startSample, 132800);
  p.scenes[0].audio.clips[0].assetId = crypto.randomUUID();
  p.scenes[0].audio.clips.unshift({
    assetId: crypto.randomUUID(),
    text: "插入",
    duration: 0.5,
  });
  const changed = cueTrack(p);
  assert.equal(changed[1].id, original[0].id);
  assert.equal(changed[2].id, original[1].id);
  assert.equal(changed[2].startSample, 83232);
});
test("empty audio has no measured cues and invalid duration is rejected", () => {
  const p = exampleProject() as Project;
  assert.deepEqual(cueTrack(p), []);
  p.scenes[0].audio = {
    hash: "a",
    duration: 0,
    clips: [{ assetId: crypto.randomUUID(), text: "错误", duration: NaN }],
  };
  assert.throws(() => cueTrack(p), /时长/);
});
test("input fingerprints ignore object key order but preserve source, versions, null and zero", () => {
  assert.equal(
    fingerprint({ a: 1, b: { x: 2, y: 0 } }),
    fingerprint({ b: { y: 0, x: 2 }, a: 1 }),
  );
  assert.notEqual(
    fingerprint({ source: "a", runtime: "one" }),
    fingerprint({ source: "a", runtime: "two" }),
  );
  assert.notEqual(fingerprint({ a: null }), fingerprint({ a: 0 }));
});
