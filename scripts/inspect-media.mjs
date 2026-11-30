import { readFile, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import ffmpeg from "ffmpeg-static";
import ffprobe from "ffprobe-static";
import sharp from "sharp";
import assert from "node:assert/strict";
const job = JSON.parse(
  await readFile(".local/evidence/export-job.json", "utf8"),
);
const folder = join(".local/data/exports", job.id);
const video = join(folder, "video.mp4");
const result = spawnSync(
  ffprobe.path,
  ["-v", "error", "-show_streams", "-show_format", "-of", "json", video],
  { encoding: "utf8" },
);
assert.equal(result.status, 0);
const info = JSON.parse(result.stdout);
const v = info.streams.find((x) => x.codec_type === "video"),
  a = info.streams.find((x) => x.codec_type === "audio");
assert.equal(v.width, 1920);
assert.equal(v.height, 1080);
assert.equal(v.r_frame_rate, "30/1");
assert.equal(v.codec_name, "h264");
assert.equal(a.codec_name, "aac");
assert.ok(Math.abs(Number(v.duration) - Number(a.duration)) < 0.05);
assert.ok(
  Number(info.format.duration) >= 60 && Number(info.format.duration) <= 180,
);
const detail = await (
  await fetch(`http://127.0.0.1:4327/api/projects/${job.projectId}`)
).json();
const scenes = detail.project.scenes;
let cursor = 0;
const frames = [];
for (let i = 0; i < scenes.length; i++) {
  const path = `.local/evidence/frame-${i + 1}.png`;
  const r = spawnSync(ffmpeg, [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-ss",
    String(cursor + 2),
    "-i",
    video,
    "-frames:v",
    "1",
    path,
  ]);
  assert.equal(r.status, 0);
  frames.push(await sharp(path).resize(640, 360).toBuffer());
  cursor += Math.ceil((scenes[i].audio.duration + 0.4) * 30) / 30;
}
await sharp({
  create: {
    width: 1280,
    height: Math.ceil(frames.length / 2) * 360,
    channels: 3,
    background: "#111111",
  },
})
  .composite(
    frames.map((input, i) => ({
      input,
      left: (i % 2) * 640,
      top: Math.floor(i / 2) * 360,
    })),
  )
  .png()
  .toFile(".local/evidence/video-contact-sheet.png");
const srt = await readFile(join(folder, "subtitles.srt"), "utf8");
const stamps = [
  ...srt.matchAll(
    /(\d\d):(\d\d):(\d\d),(\d{3}) --> (\d\d):(\d\d):(\d\d),(\d{3})/g,
  ),
].map((m) => ({
  start:
    Number(m[1]) * 3600 +
    Number(m[2]) * 60 +
    Number(m[3]) +
    Number(m[4]) / 1000,
  end:
    Number(m[5]) * 3600 +
    Number(m[6]) * 60 +
    Number(m[7]) +
    Number(m[8]) / 1000,
}));
assert.ok(
  stamps.every(
    (c, i) => c.end > c.start && (!i || c.start >= stamps[i - 1].end - 0.001),
  ),
);
assert.ok(Number(v.duration) - stamps.at(-1).end < 0.45);
const volume = spawnSync(
  ffmpeg,
  [
    "-hide_banner",
    "-i",
    video,
    "-vn",
    "-af",
    "volumedetect",
    "-f",
    "null",
    "-",
  ],
  { encoding: "utf8" },
);
assert.equal(volume.status, 0);
assert.match(volume.stderr, /mean_volume: -[\d.]+ dB/);
assert.doesNotMatch(volume.stderr, /mean_volume: -inf/);
const report = {
  duration: info.format.duration,
  scenes: scenes.length,
  sceneKinds: [...new Set(scenes.map((s) => s.kind))],
  video: {
    width: v.width,
    height: v.height,
    frames: v.nb_frames,
    fps: v.r_frame_rate,
    codec: v.codec_name,
    duration: v.duration,
  },
  audio: {
    codec: a.codec_name,
    sampleRate: a.sample_rate,
    duration: a.duration,
  },
  subtitleCues: stamps.length,
  lastSubtitleEnd: stamps.at(-1).end,
  volume: volume.stderr.match(/(?:mean|max)_volume: [^\r\n]+/g),
  paidCalls: detail.calls.length,
};
await writeFile(".local/evidence/media.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
