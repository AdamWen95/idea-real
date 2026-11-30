import test from "node:test";
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Store } from "../../server/store.js";
import { SandboxService } from "../../server/sandbox/service.js";
import { VisualRenderer } from "../../server/visuals/render.js";
import { renderMovie } from "../../server/visuals/movie.js";
import { runProcess } from "../../server/processes.js";
import { ffmpegPath, probe } from "../../server/media.js";
test("real scene preview and 1080p MP4 share timing, audio and caption boundaries", async () => {
  const root = resolve(".local/phase3/media-" + Date.now());
  await mkdir(root, { recursive: true });
  const store = new Store(root),
    sandbox = new SandboxService(store),
    renderer = new VisualRenderer(store, sandbox);
  const signal = new AbortController().signal;
  try {
    await sandbox.recover();
    let p = store.create({
      title: "隔离编码验收",
      scenes: [
        {
          id: randomUUID(),
          kind: "flow",
          title: "从输入到输出",
          narration: "这是一条本地音视频测试。",
          items: [{ label: "输入" }, { label: "处理" }, { label: "输出" }],
        },
      ],
    });
    const audioId = randomUUID(),
      audioPath = join(root, "assets", audioId);
    await runProcess(
      ffmpegPath,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=48000",
        "-t",
        "2",
        "-ac",
        "1",
        "-f",
        "wav",
        audioPath,
      ],
      { signal },
    );
    store.addAsset({
      id: audioId,
      projectId: p.id,
      name: "测试音频（非真实旁白）",
      kind: "audio",
      mime: "audio/wav",
      size: (await readFile(audioPath)).length,
      pages: [],
      createdAt: new Date().toISOString(),
    });
    p = store.replace(
      {
        ...p,
        approved: true,
        scenes: p.scenes.map((s) => ({
          ...s,
          audio: {
            hash: "test",
            duration: 2,
            clips: [{ assetId: audioId, text: s.narration, duration: 2 }],
          },
        })),
      },
      p.revision,
    );
    const results = [];
    for (const preview of [true, false]) {
      const job = store.enqueue(
        p.id,
        p.revision,
        preview ? "preview" : "export",
        { captions: true },
      );
      const result = await renderMovie(
        { store, job, signal, progress: () => {} },
        p,
        renderer,
        preview,
      );
      assert.equal(result.frames, 72);
      assert.equal(result.duration, 2.4);
      const meta = await probe(
        join(root, "exports", job.id, "video.mp4"),
        signal,
      );
      assert.equal(
        meta.streams.find((s) => s.codec_type === "video")?.width,
        preview ? 960 : 1920,
      );
      assert.match(
        await readFile(join(root, "exports", job.id, "subtitles.srt"), "utf8"),
        /00:00:00,000 --> 00:00:02,000/,
      );
      store.saveJob({ ...job, status: "completed", result });
      results.push({ jobId: job.id, ...result });
    }
    assert.deepEqual(results[0].programIds, results[1].programIds);
    await writeFile(
      ".local/phase3/evidence/media-pipeline.json",
      JSON.stringify(
        { checkedAt: new Date().toISOString(), root, results },
        null,
        2,
      ),
    );
  } finally {
    await sandbox.stop();
    await renderer.stop();
    store.close();
  }
});
