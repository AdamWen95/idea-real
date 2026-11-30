import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { paceMovie } from "../server/output-pace.js";
import { ffmpegPath, ffprobePath } from "../server/media.js";

for (const rate of [1.2, 1.25])
  test(`real tempo export ${rate} preserves pitch and cancellation keeps source`, async () => {
    const folder = await mkdtemp(join(tmpdir(), "ideareel-pace-"));
    const run = (exe: string, args: string[]) => {
      const p = spawnSync(exe, args, { windowsHide: true, timeout: 20000 });
      assert.equal(p.status, 0, p.stderr.toString());
      return p.stdout;
    };
    try {
      const output = join(folder, "video.mp4");
      run(ffmpegPath, [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=s=320x180:r=30:d=2",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=48000:duration=2",
        "-c:v",
        "libx264",
        "-threads",
        "2",
        "-c:a",
        "aac",
        "-t",
        "2",
        output,
      ]);
      const before = await readFile(output),
        controller = new AbortController();
      controller.abort();
      await assert.rejects(paceMovie(folder, 2, rate, controller.signal));
      assert.deepEqual(await readFile(output), before);
      const clock = await paceMovie(
        folder,
        2,
        rate,
        new AbortController().signal,
      );
      assert.equal(clock.frames, Math.ceil(60 / rate));
      const meta = JSON.parse(
        run(ffprobePath, [
          "-v",
          "error",
          "-show_streams",
          "-show_format",
          "-of",
          "json",
          output,
        ]).toString(),
      );
      assert.equal(
        Number(
          meta.streams.find((s: any) => s.codec_type === "video").nb_frames,
        ),
        Math.ceil(60 / rate),
      );
      assert.ok(
        Math.abs(Number(meta.format.duration) - Math.ceil(60 / rate) / 30) <
          0.03,
      );
      const pcm = run(ffmpegPath, [
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        "0.2",
        "-i",
        output,
        "-t",
        "1",
        "-map",
        "0:a",
        "-f",
        "f32le",
        "-ac",
        "1",
        "-ar",
        "48000",
        "pipe:1",
      ]);
      let crossings = 0;
      for (let i = 4; i < pcm.length; i += 4)
        if (pcm.readFloatLE(i - 4) <= 0 && pcm.readFloatLE(i) > 0) crossings++;
      const frequency = crossings / (pcm.length / 4 / 48000);
      assert.ok(Math.abs(frequency - 440) < 5, `pitch ${frequency} Hz`);
      assert.deepEqual(
        await readFile(join(folder, "source-video.mp4")),
        before,
      );
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
