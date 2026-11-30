import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { SceneSchema, type Project } from "../shared/schema.js";
import {
  splitSpeech,
  timeline,
  subtitles,
  toSrt,
  reconcileScenes,
} from "../shared/domain.js";
const scene = (narration = "你好世界。") =>
  SceneSchema.parse({
    id: randomUUID(),
    kind: "points",
    title: "测试",
    narration,
  });
test("speech segmentation preserves semantic sentences regardless of caption width", () => {
  const text =
    "这是一段很长的中文旁白，需要按照短句切分，才能让字幕清晰可读。".repeat(4);
  const chunks = splitSpeech(text);
  assert.equal(chunks.join(""), text);
  assert.equal(chunks.length,4);
  assert.ok(chunks.some((x) => [...x].length > 30));
  assert.deepEqual(splitSpeech("  \n "), []);
});
test("timeline and captions use measured audio, rounded only at scene boundaries", () => {
  const a = scene();
  a.audio = {
    hash: "x",
    duration: 2.345,
    clips: [
      { assetId: randomUUID(), text: "甲", duration: 1.234 },
      { assetId: randomUUID(), text: "乙", duration: 1.111 },
    ],
  };
  const b = scene();
  b.audio = {
    hash: "y",
    duration: 1,
    clips: [{ assetId: randomUUID(), text: "丙", duration: 1 }],
  };
  const t = timeline([a, b]);
  assert.equal(t[1].start, Math.ceil((2.345 + 0.4) * 30) / 30);
  const caps = subtitles([a, b]);
  assert.equal(caps[1].start, 1.234);
  assert.equal(caps[2].start, t[1].start);
  assert.match(toSrt([a, b]), /00:00:01,234 --> 00:00:02,345/);
});
test("visual edits keep trusted audio; narration edits invalidate it; client cannot inject audio", () => {
  const a = scene();
  a.audio = { hash: "trusted", clips: [], duration: 2 };
  const old = { scenes: [a] } as Project;
  assert.equal(
    reconcileScenes(old, [
      { ...a, title: "新标题", audio: { ...a.audio, hash: "injected" } },
    ])[0].audio?.hash,
    "trusted",
  );
  assert.equal(
    reconcileScenes(old, [{ ...a, narration: "变化" }])[0].audio,
    undefined,
  );
  const b = scene();
  b.audio = a.audio;
  assert.equal(reconcileScenes(old, [b])[0].audio, undefined);
});
