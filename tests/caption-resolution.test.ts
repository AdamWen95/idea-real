import test from "node:test";
import assert from "node:assert/strict";
import { captionPages } from "../shared/captions.js";
import { splitSpeech, subtitles, toSrt } from "../shared/domain.js";
import { SceneSchema } from "../shared/schema.js";

test("spoken 1080p renders as resolution notation without changing speech or sample boundaries", () => {
  const text = "确认后，工作台就能导出一千零八十 P 视频、字幕和旁白文稿。";
  const scene = SceneSchema.parse({
    id: crypto.randomUUID(), kind: "points", title: "导出", narration: text,
    audio: {
      hash: "existing-speech", duration: 3.00002,
      clips: [{ assetId: crypto.randomUUID(), cueId: "cue-" + crypto.randomUUID(),
        text, duration: 3.00002, samples: 144001 }],
    },
  });
  const before = structuredClone(scene);
  const captions = subtitles([scene]);
  assert.equal(captions.map(c => c.text.replaceAll("\n", "")).join(""),
    "确认后，工作台就能导出1080p 视频、字幕和旁白文稿。");
  assert.equal(captions[0].startSample, 0);
  assert.equal(captions.at(-1)!.endSample, 144001);
  assert.equal(captions[0].cueId, scene.audio!.clips[0].cueId);
  assert.match(toSrt([scene]), /1080p/);
  assert.doesNotMatch(toSrt([scene]), /一千零八十/);
  assert.deepEqual(splitSpeech(scene.narration), [text]);
  assert.deepEqual(scene, before);
});

test("caption resolution formatting is restricted to the complete 1080p phrase", () => {
  for (const [spoken, expected] of [
    ["一千零八十P", "1080p"],
    ["一千零八十 p", "1080p"],
    ["1080p 视频", "1080p 视频"],
    ["一千零八十个像素", "一千零八十个像素"],
    ["十一千零八十 P", "十一千零八十 P"],
    ["一千零八十 Pages", "一千零八十 Pages"],
  ]) {
    assert.equal(captionPages(spoken, 100, 48100).map(p => p.text).join(""), expected);
  }
});
