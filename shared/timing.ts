import type { Project, SceneSpec } from "./schema.js";
import { timeline } from "./domain.js";
import { clipSamples, SAMPLE_RATE } from "./audio-clock.js";
export const durationTolerance = (target: number) => Math.max(2, target * 0.05);
export const spokenUnits = (text: string) =>
  [...text.replace(/\s/gu, "")].length;
export type NarrationGuide = {
  targetSeconds: number;
  toleranceSeconds: number;
  voiceSpec: string;
  basis: "measured" | "estimate";
  unitsPerSecond: number;
  sampleUnits: number;
  totalUnits: number;
  maxUnits: number;
  minUnits?: number;
  scenes: { sceneId: string; targetSeconds: number; targetUnits: number }[];
};
export function durationGuide(
  p: Pick<Project, "scenes" | "speech">,
  target: number,
  ids = p.scenes.map((s) => s.id),
): NarrationGuide {
  const samples = p.scenes.filter(
    (s) => s.audio && s.audio.duration > 0 && s.narration.trim(),
  );
  const sampleUnits = samples.reduce(
    (sum, s) => sum + spokenUnits(s.narration),
    0,
  );
  const sampleSeconds = samples.reduce(
    (sum, s) =>
      sum +
      (s.audio!.clips.length
        ? s.audio!.clips.reduce((n, c) => n + clipSamples(c), 0) / SAMPLE_RATE
        : s.audio!.duration),
    0,
  );
  const measured = sampleUnits >= 60 && sampleSeconds >= 10;
  const speed = measured
    ? Math.max(0.5, Math.min(12, sampleUnits / sampleSeconds))
    : 3.2;
  const targeted = p.scenes.filter((s) => ids.includes(s.id));
  const unaffected = timeline(
    p.scenes.filter((s) => !ids.includes(s.id)),
  ).reduce((n, s) => n + s.duration, 0);
  const available = Math.max(0, target - unaffected - targeted.length * 0.4);
  const weight = targeted.reduce((n, s) => n + s.durationHint, 0) || 1;
  const totalUnits = Math.round(available * speed);
  return {
    targetSeconds: target,
    toleranceSeconds: durationTolerance(target),
    voiceSpec: JSON.stringify(p.speech),
    basis: measured ? "measured" : "estimate",
    unitsPerSecond: speed,
    sampleUnits,
    totalUnits,
    maxUnits: Math.ceil((available + durationTolerance(target)) * speed),
    minUnits: measured ? Math.max(0,Math.floor((available-durationTolerance(target))*speed)) : 0,
    scenes: targeted.map((s) => ({
      sceneId: s.id,
      targetSeconds:
        Math.round(((available * s.durationHint) / weight) * 100) / 100,
      targetUnits: Math.round((totalUnits * s.durationHint) / weight),
    })),
  };
}
export function measureDuration(scenes: SceneSpec[], target: number) {
  const toleranceSeconds = durationTolerance(target);
  if (scenes.some((s) => !s.audio))
    return {
      targetSeconds: target,
      toleranceSeconds,
      actualSeconds: null,
      state: "unmeasured" as const,
    };
  const actualSeconds = timeline(scenes).reduce(
    (sum, s) => sum + s.duration,
    0,
  );
  return {
    targetSeconds: target,
    toleranceSeconds,
    actualSeconds,
    state:
      actualSeconds > target + toleranceSeconds
        ? ("too_long" as const)
        : actualSeconds < target - toleranceSeconds
          ? ("too_short" as const)
          : ("within" as const),
  };
}
