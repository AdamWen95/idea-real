import test from "node:test";
import assert from "node:assert/strict";
import { SceneSchema, ProjectInput } from "../shared/schema.js";
import {
  sceneLayoutIssues,
  sceneItemLimit,
} from "../shared/scene-constraints.js";
import {
  durationGuide,
  measureDuration,
  spokenUnits,
} from "../shared/timing.js";
import { exampleProject } from "../shared/example.js";

test("title and comparison enforce the same limits before rendering", () => {
  const scene = SceneSchema.parse({
    id: crypto.randomUUID(),
    kind: "title",
    title: "开场",
    items: [{ label: "a" }, { label: "b" }],
  });
  assert.equal(sceneItemLimit("title"), 1);
  assert.equal(sceneItemLimit("comparison"), 3);
  assert.equal(sceneLayoutIssues(scene).length, 1);
  assert.equal(
    sceneLayoutIssues({
      ...scene,
      kind: "comparison",
      items: [...scene.items, ...scene.items],
    }).length,
    1,
  );
  assert.equal(sceneLayoutIssues({ ...scene, kind: "flow" }).length, 0);
});
test("duration guide learns actual narration speed and measures scene tails instead of promising a word-count duration", () => {
  const p = {
    ...ProjectInput.parse(exampleProject()),
    id: crypto.randomUUID(),
    revision: 1,
    approved: true,
    example: false,
    createdAt: "",
    updatedAt: "",
  };
  p.scenes = p.scenes
    .slice(0, 5)
    .map((s) => ({
      ...s,
      narration: "中".repeat(100),
      durationHint: 18,
      audio: {
        hash: "fixture",
        clips: [
          {
            assetId: crypto.randomUUID(),
            text: "中".repeat(100),
            duration: 30,
          },
        ],
        duration: 30,
      },
    }));
  const guide = durationGuide(p, 90);
  assert.equal(guide.basis, "measured");
  assert.equal(guide.sampleUnits, 500);
  assert.ok(guide.totalUnits < 310 && guide.totalUnits > 270);
  assert.equal(measureDuration(p.scenes, 90).state, "too_long");
  assert.equal(
    measureDuration(
      p.scenes.map((s) => ({ ...s, audio: { ...s.audio!, duration: 17.6,clips:s.audio!.clips.map(c=>({...c,duration:17.6})) } })),
      90,
    ).state,
    "within",
  );
  assert.equal(
    measureDuration(
      p.scenes.map((s) => ({ ...s, audio: undefined })),
      90,
    ).state,
    "unmeasured",
  );
  assert.equal(spokenUnits("二分 14\n查找"), 6);
});
