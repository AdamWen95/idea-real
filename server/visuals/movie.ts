import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Project } from "../../shared/schema.js";
import type { JobContext } from "../job-context.js";
import type { VisualRenderer } from "./render.js";
import { movieAudio } from "../movie-audio.js";
import { videoEncoder } from "../video-encoder.js";
import { timeline, subtitles, srtEntries } from "../../shared/domain.js";
import { OutputRate, pacedRange } from "../../shared/output-pace.js";
import { paceMovie } from "../output-pace.js";
import { probe } from "../media.js";
import { runtimeConfig } from "../sandbox/config.js";
import { AppError } from "../errors.js";
import { cueTrack } from "../cues.js";
import { programAnimations } from "./animation.js";
import { renderCachedMovie } from "../production/cached-movie.js";
export async function renderMovie(
  ctx: JobContext,
  p: Project,
  renderer: VisualRenderer,
  preview = false,
  sceneProgramId?: string,
) {
  const playbackRate = OutputRate.parse(ctx.job.payload.playbackRate);
  const folder = join(ctx.store.root, "exports", ctx.job.id);
  await mkdir(folder, { recursive: true });
  const picked = sceneProgramId
    ? renderer.repo.program(sceneProgramId, p.id)
    : undefined;
  const scenes = picked
    ? p.scenes.filter((s) => s.id === picked.sceneId)
    : p.scenes;
  if (!scenes.length) throw new AppError(404, "预览分镜不存在。");
  const selection = picked
    ? { programs: [picked], signature: picked.sourceHash }
    : renderer.signature(p);
  const entries = timeline(scenes);
  const fullDuration = entries.reduce((n, e) => n + e.duration, 0);
  const from = picked ? Number(ctx.job.payload.from ?? 0) : 0;
  const duration = picked
    ? Math.min(Number(ctx.job.payload.duration ?? 4), fullDuration - from)
    : fullDuration;
  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    from < 0 ||
    duration > 300 ||
    (picked && duration > 8)
  )
    throw new AppError(400, "视频预览范围无效。");
  const frames = Math.round(duration * 30),
    width = preview ? 960 : 1920,
    height = preview ? 540 : 1080;
  const runtime = await runtimeConfig();
  if (
    !picked &&
    selection.programs.some(
      (p) => p.kind === "generated" && p.runtimeId !== runtime.imageId,
    )
  )
    throw new AppError(
      409,
      "绘图运行时已更新，请重新检查已接纳的画面后导出。",
      "VISUAL_STALE",
    );
  const audio = scenes.every((s) => s.audio?.clips.length)
    ? await movieAudio(ctx.store.root, folder, scenes, ctx.signal)
    : undefined;
  const encoder = picked
    ? videoEncoder(join(folder, "video.mp4"), duration, ctx.signal, audio, from)
    : undefined;
  let rendered = 0;
  let segments: Awaited<ReturnType<typeof renderCachedMovie>> = [];
  try {
    if (!picked) {
      segments = await renderCachedMovie(
        ctx,
        p,
        renderer,
        selection.programs,
        width,
        audio,
        folder,
        runtime.imageId,
      );
      rendered = frames;
    } else {
      for (const [index, e] of entries.entries()) {
        const program = selection.programs[index];
        const count = picked ? frames : Math.round(e.duration * 30);
        const input = await renderer.input(
          program,
          [picked ? from : 0],
          p,
          width,
          ctx.job.payload.captions !== false,
        );
        await renderer.sandbox.video(
          input,
          { fps: 30, from: picked ? from : 0, count },
          async (bytes, i) => {
            await encoder!.write(bytes);
            rendered++;
            if (i % 30 === 0)
              ctx.progress(
                5 + (rendered / frames) * 90,
                `隔离渲染 ${Math.floor(rendered / 30)} / ${Math.ceil(duration)} 秒`,
              );
          },
          ctx.signal,
        );
      }
      await encoder!.finish();
    }
    ctx.signal.throwIfAborted();
    if (
      ctx.store.project(p.id).revision !== p.revision ||
      (!picked && renderer.signature(p).signature !== selection.signature)
    )
      throw new AppError(
        409,
        "制作期间项目或画面已变化，已保留此次历史输出，请按当前版本重新制作。",
        "REVISION_CONFLICT",
      );
    const meta = await probe(join(folder, "video.mp4"), ctx.signal);
    if (
      rendered !== frames ||
      !meta.streams.some(
        (s) =>
          s.codec_type === "video" && s.width === width && s.height === height,
      ) ||
      !meta.streams.some((s) => s.codec_type === "audio") ||
      Math.abs(Number(meta.format.duration) - duration) > 0.15
    )
      throw new AppError(500, "视频规格或音画时长检查失败。");
    if (playbackRate !== 1)
      ctx.progress(95, "按确认的节奏同步调整画面、旁白和字幕");
    const output = await paceMovie(folder, duration, playbackRate, ctx.signal);
    ctx.signal.throwIfAborted();
    if (
      ctx.store.project(p.id).revision !== p.revision ||
      (!picked && renderer.signature(p).signature !== selection.signature)
    )
      throw new AppError(
        409,
        "变速制作期间内容已变化，结果保留为历史版本。",
        "REVISION_CONFLICT",
      );
    const captions = subtitles(scenes)
      .filter((c) => c.start < from + duration && c.end > from)
      .map((c) => ({
        ...c,
        start: Math.max(0, c.start - from) / playbackRate,
        end: Math.min(duration, c.end - from) / playbackRate,
      }));
    await writeFile(join(folder, "subtitles.srt"), srtEntries(captions));
    await writeFile(
      join(folder, "narration.txt"),
      scenes.map((s) => `${s.title}\n${s.narration}`).join("\n\n"),
    );
    const sourceTiming = {
      sceneRanges: entries.map((e) => ({
        sceneId: e.scene.id,
        startSample: e.startSample,
        durationSamples: e.durationSamples,
      })),
      cueTimings: cueTrack({ ...p, scenes }),
      animationTimings: selection.programs.map((program) => ({
        programId: program.id,
        sceneId: program.sceneId,
        actions: programAnimations(p, program),
      })),
    };
    const manifest = {
      projectId: p.id,
      revision: p.revision,
      visualSignature: selection.signature,
      programIds: selection.programs.map((p) => p.id),
      filmKitIds: selection.programs.map((p) => p.filmKitId),
      runtimeId: runtime.imageId,
      width,
      height,
      fps: 30,
      frames: output.frames,
      duration: output.duration,
      playbackRate,
      sourceDuration: duration,
      outputPaddingSeconds: output.paddingSeconds,
      preview,
      productionId: ctx.job.payload.productionId ?? null,
      productionSignature: ctx.job.payload.productionSignature ?? null,
      segments,
      segmentsTimeBase: "source",
      sceneProgramId: sceneProgramId ?? null,
      sampleRate: 48000,
      clipFromSeconds: from,
      sourceTiming: playbackRate === 1 ? undefined : sourceTiming,
      sceneRanges: sourceTiming.sceneRanges.map((e) => ({
        sceneId: e.sceneId,
        ...pacedRange(e.startSample, e.durationSamples, playbackRate),
      })),
      cueTimings: sourceTiming.cueTimings.map((c) => ({
        ...c,
        startSample: Math.round(c.startSample / playbackRate),
        endSample: Math.round(c.endSample / playbackRate),
        sceneStartSample: Math.round(c.sceneStartSample / playbackRate),
      })),
      animationTimings: sourceTiming.animationTimings.map((p) => ({
        ...p,
        actions: p.actions.map((a) => ({
          ...a,
          startFrame: Math.ceil(a.startFrame / playbackRate),
          endFrame: Math.ceil(a.endFrame / playbackRate),
        })),
      })),
      captionPrecision: subtitles(scenes).some(
        (c) => c.precision === "estimated-within-cue",
      )
        ? "estimated-within-cue"
        : "measured-cue",
      createdAt: new Date().toISOString(),
    };
    await writeFile(
      join(folder, "manifest.json"),
      JSON.stringify(manifest, null, 2),
    );
    return manifest;
  } finally {
    encoder?.close();
  }
}
