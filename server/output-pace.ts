import { join } from "node:path";
import { rename } from "node:fs/promises";
import { OutputRate, outputClock } from "../shared/output-pace.js";
import { ffmpegPath, probe } from "./media.js";
import { runProcess } from "./processes.js";
import { AppError } from "./errors.js";

export async function paceMovie(
  folder: string,
  sourceDuration: number,
  value: unknown,
  signal: AbortSignal,
) {
  const rate = OutputRate.parse(value),
    clock = outputClock(sourceDuration, rate);
  if (rate === 1) return clock;
  signal.throwIfAborted();
  const input = join(folder, "video.mp4"),
    output = join(folder, "paced-video.mp4"),
    original = await probe(input, signal);
  await runProcess(
    ffmpegPath,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-i",
      input,
      "-filter_complex",
      `[0:v]setpts=(PTS-STARTPTS)/${rate},fps=30,tpad=stop_mode=clone:stop_duration=1[v];[0:a]atempo=${rate},apad[a]`,
      "-map",
      "[v]",
      "-map",
      "[a]",
      "-c:v",
      "libx264",
      "-threads",
      "2",
      "-preset",
      "veryfast",
      "-crf",
      "20",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-ar",
      "48000",
      "-t",
      String(clock.duration),
      "-movflags",
      "+faststart",
      output,
    ],
    { signal, timeout: 120000 },
  );
  const result = await probe(output, signal),
    originalVideo = original.streams.find((s) => s.codec_type === "video");
  if (
    !result.streams.some(
      (s) =>
        s.codec_type === "video" &&
        s.width === originalVideo?.width &&
        s.height === originalVideo?.height &&
        s.r_frame_rate === "30/1",
    ) ||
    !result.streams.some(
      (s) => s.codec_type === "audio" && s.sample_rate === "48000",
    ) ||
    Math.abs(Number(result.format.duration) - clock.duration) > 0.04
  )
    throw new AppError(500, "变速后的音视频规格检查失败。");
  signal.throwIfAborted();
  const originalPath = join(folder, "source-video.mp4");
  await rename(input, originalPath);
  try {
    await rename(output, input);
  } catch (e) {
    await rename(originalPath, input);
    throw e;
  }
  return clock;
}
