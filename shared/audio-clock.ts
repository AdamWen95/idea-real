import type { SceneSpec } from "./schema.js";
export const SAMPLE_RATE = 48000,
  FRAME_SAMPLES = 1600,
  SCENE_TAIL_SAMPLES = 19200;
export function clipSamples(clip: { duration: number; samples?: number }) {
  const samples = clip.samples ?? Math.round(clip.duration * SAMPLE_RATE);
  if (
    !Number.isSafeInteger(samples) ||
    samples <= 0 ||
    samples > SAMPLE_RATE * 120
  )
    throw Error("音频时长或采样数无效。");
  return samples;
}
export function sceneSamples(scene: SceneSpec) {
  const audio = scene.audio;
  const samples = audio
    ? (audio.clips.length
        ? audio.clips.reduce((n, c) => n + clipSamples(c), 0)
        : Math.round(audio.duration * SAMPLE_RATE)) + SCENE_TAIL_SAMPLES
    : Math.round(scene.durationHint * SAMPLE_RATE);
  return Math.ceil(samples / FRAME_SAMPLES) * FRAME_SAMPLES;
}
