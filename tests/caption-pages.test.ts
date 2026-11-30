import test from "node:test";
import assert from "node:assert/strict";
import { captionPages } from "../shared/captions.js";
import { timeline, subtitles } from "../shared/domain.js";
import { SceneSchema } from "../shared/schema.js";
test("caption pagination does not change cue anchors and labels unmeasured within-sentence timing", () => {
  const text = "长句测试".repeat(40),
    pages = captionPages(text, 12345, 234567);
  assert.equal(pages.map((p) => p.text.replaceAll("\n", "")).join(""), text);
  assert.equal(pages[0].startSample, 12345);
  assert.equal(pages.at(-1)!.endSample, 234567);
  assert.ok(
    pages.every(
      (p) =>
        p.text.split("\n").length <= 2 &&
        p.text.split("\n").every((l) => [...l].length <= 28) &&
        p.precision === "estimated-within-cue",
    ),
  );
  assert.equal(
    captionPages("完整的一句。", 0, 48000)[0].precision,
    "measured-cue",
  );
  for (let i = 1; i < pages.length; i++)
    assert.equal(pages[i].startSample, pages[i - 1].endSample);
});
test("timeline accumulates integer samples and aligns every page on exact video frame boundaries", () => {
  const scenes = Array.from({ length: 24 }, () =>
    SceneSchema.parse({
      id: crypto.randomUUID(),
      kind: "title",
      title: "测试",
      audio: {
        hash: "x",
        duration: 1.00002,
        clips: [
          {
            assetId: crypto.randomUUID(),
            text: "字幕。",
            duration: 1.00002,
            samples: 48001,
          },
        ],
      },
    }),
  );
  const track = timeline(scenes);
  assert.ok(
    track.every(
      (e) => e.startSample % 1600 === 0 && e.durationSamples % 1600 === 0,
    ),
  );
  assert.equal(track.at(-1)!.startSample, 23 * 68800);
  assert.equal(subtitles(scenes).at(-1)!.endSample, 23 * 68800 + 48001);
});
