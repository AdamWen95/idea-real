import type { Project } from "../shared/schema.js";
import type { CueTiming } from "../shared/sandbox.js";
import { legacyCueId } from "./narration/legacy.js";
import { clipSamples, sceneSamples } from "../shared/audio-clock.js";
export function cueTrack(project: Project): CueTiming[] {
  const track: CueTiming[] = [];
  let sceneStartSample = 0;
  for (const scene of project.scenes) {
    if (!scene.audio) {
      sceneStartSample += Math.ceil(scene.durationHint * 30) * 1600;
      continue;
    }
    let cursor = sceneStartSample;
    const occurrences = new Map<string, number>();
    for (const clip of scene.audio.clips) {
      if (
        !Number.isFinite(clip.duration) ||
        clip.duration <= 0 ||
        clip.duration > 120
      )
        throw new Error("音频时长无效，无法生成实测 Cue。");
      const occurrence = occurrences.get(clip.text) ?? 0;
      occurrences.set(clip.text, occurrence + 1);
      const id = clip.cueId ?? legacyCueId(scene.id, clip.text, occurrence);
      const endSample = cursor + clipSamples(clip);
      track.push({
        id,
        sceneId: scene.id,
        assetId: clip.assetId,
        text: clip.text,
        startSample: cursor,
        endSample,
        sceneStartSample,
        sampleRate: 48000,
      });
      cursor = endSample;
    }
    sceneStartSample += sceneSamples(scene);
  }
  return track;
}
