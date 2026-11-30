import { z } from "zod";

export const OutputRate = z
  .union([z.literal(1), z.literal(1.2), z.literal(1.25)])
  .default(1);

export function outputClock(sourceDuration: number, playbackRate: number) {
  const rate = OutputRate.parse(playbackRate);
  if (!Number.isFinite(sourceDuration) || sourceDuration <= 0)
    throw new Error("视频时长无效。");
  const exact = sourceDuration / rate,
    frames = Math.ceil(exact * 30 - 1e-8),
    duration = frames / 30;
  return { frames, duration, paddingSeconds: Math.max(0, duration - exact) };
}

export function pacedRange(
  startSample: number,
  durationSamples: number,
  rate: number,
) {
  const start = Math.round(startSample / rate),
    end = Math.round((startSample + durationSamples) / rate);
  return { startSample: start, durationSamples: end - start };
}
