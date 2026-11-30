import { mkdir, readdir, stat, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { JobContext } from "../job-context.js";
import type { Project } from "../../shared/schema.js";
import type { VisualProgram } from "../../shared/visuals.js";
import type { VisualRenderer } from "../visuals/render.js";
import { timeline } from "../../shared/domain.js";
import { localCues } from "../visuals/fingerprint.js";
import { assetPath } from "../assets.js";
import {
  mediaKey,
  fileDigest,
  readSegment,
  saveSegment,
} from "./media-cache.js";
import { videoEncoder } from "../video-encoder.js";
import { probe, ffmpegPath } from "../media.js";
import { runProcess } from "../processes.js";
import { AppError } from "../errors.js";
export async function renderCachedMovie(
  ctx: JobContext,
  p: Project,
  renderer: VisualRenderer,
  programs: VisualProgram[],
  width: 960 | 1920,
  audio: string | undefined,
  outputFolder: string,
  runtimeId: string,
) {
  const folder = join(ctx.store.root, "page-cache");
  await mkdir(folder, { recursive: true });
  const entries = timeline(p.scenes),
    pieces = [];
  let framesDone = 0;
  const total = entries.reduce((n, e) => n + e.durationSamples / 1600, 0);
  for (const [index, e] of entries.entries()) {
    ctx.signal.throwIfAborted();
    const frames = e.durationSamples / 1600,
      input = await renderer.input(
        programs[index],
        [0],
        p,
        width,
        ctx.job.payload.captions !== false,
      ),
      audioHashes = [];
    for (const clip of e.scene.audio?.clips ?? [])
      audioHashes.push(await fileDigest(assetPath(ctx.store, clip.assetId)));
    const key = mediaKey({
        projectId: p.id,
        input,
        cues: localCues(p, e.scene.id),
        audio: audioHashes,
        frames,
        runtime: runtimeId,
      }),
      cached = await readSegment(ctx.store, key, p.id);
    let segment = cached;
    if (!segment) {
      let used = 0;
      for (const name of await readdir(folder))
        used += (await stat(join(folder, name))).size;
      if (used >= 4 * 1024 ** 3)
        throw new AppError(
          413,
          "页面缓存已达到 4GB，请保留所需文件后清理 page-cache 再继续。",
        );
      const output = join(folder, `${key}-${randomUUID()}.mp4`),
        encoder = videoEncoder(
          output,
          e.duration,
          ctx.signal,
          undefined,
          0,
          true,
        );
      let count = 0;
      try {
        await renderer.sandbox.video(
          input,
          { fps: 30, from: 0, count: frames },
          async (bytes, i) => {
            await encoder.write(bytes);
            count++;
            if (i % 30 === 0)
              ctx.progress(
                5 + ((framesDone + i) / total) * 80,
                `渲染第 ${index + 1}/${entries.length} 页`,
              );
          },
          ctx.signal,
        );
        await encoder.finish();
        const meta = await probe(output, ctx.signal);
        if (
          count !== frames ||
          !meta.streams.some(
            (s) =>
              s.width === width &&
              s.height === (width * 9) / 16 &&
              s.r_frame_rate === "30/1",
          ) ||
          Math.abs(Number(meta.format.duration) - e.duration) > 0.04
        )
          throw new AppError(500, "页面编码缓存规格不正确。");
        if (used + (await stat(output)).size > 4 * 1024 ** 3)
          throw new AppError(413, "页面缓存总量超过4GB。");
        segment = await saveSegment(ctx.store, key, p.id, output, {
          frames,
          width,
          height: (width * 9) / 16,
          duration: e.duration,
        });
      } catch (e) {
        await rm(output, { force: true });
        throw e;
      } finally {
        encoder.close();
      }
    }
    pieces.push({
      key,
      sceneId: e.scene.id,
      path: segment.path,
      sha256: segment.sha256,
      frames,
      duration: e.duration,
      reused: !!cached,
    });
    framesDone += frames;
    ctx.progress(
      5 + (framesDone / total) * 80,
      `${cached ? "复用" : "完成"}第 ${index + 1}/${entries.length} 页`,
    );
  }
  const list = join(outputFolder, "pages.txt");
  await writeFile(
    list,
    pieces
      .map(
        (s) =>
          `file '${s.path.replace(/\\/g, "/").replace(/'/g, "'\\''")}'\nduration ${s.duration.toFixed(9)}`,
      )
      .join("\n"),
  );
  const duration = entries.reduce((n, e) => n + e.duration, 0);
  ctx.progress(90, "拼接已检查页面与实测音轨");
  await runProcess(
    ffmpegPath,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      list,
      ...(audio
        ? ["-i", audio]
        : ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono"]),
      "-map",
      "0:v:0",
      "-map",
      "1:a:0",
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-t",
      String(duration),
      "-movflags",
      "+faststart",
      join(outputFolder, "video.mp4"),
    ],
    { signal: ctx.signal, timeout: 120000 },
  );
  return pieces.map(({ path, ...s }) => s);
}
