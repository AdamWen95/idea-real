import type { Project, SceneSpec } from "./schema.js";
import { semanticSentences } from "./narration.js";
import { sceneSamples, clipSamples, SAMPLE_RATE } from "./audio-clock.js";
import { captionPages } from "./captions.js";
export const MAX_SPEECH_CHUNKS = 160;
export function splitSpeech(text: string): string[] {
  return semanticSentences(text);
}
export function timeline(scenes: SceneSpec[]) {
  let startSample = 0;
  return scenes.map((scene) => {
    const durationSamples = sceneSamples(scene);
    const entry = {
      start: startSample / SAMPLE_RATE,
      duration: durationSamples / SAMPLE_RATE,
      scene,
      startSample,
      durationSamples,
    };
    startSample += durationSamples;
    return entry;
  });
}
export function subtitles(scenes: SceneSpec[]) {
  return timeline(scenes).flatMap(({ startSample, scene }) => {
    let cursor = startSample;
    return (scene.audio?.clips ?? []).flatMap((clip) => {
      const end = cursor + clipSamples(clip);
      const entries = captionPages(clip.text, cursor, end).map((c) => ({
        ...c,
        start: c.startSample / SAMPLE_RATE,
        end: c.endSample / SAMPLE_RATE,
        cueId: clip.cueId,
      }));
      cursor = end;
      return entries;
    });
  });
}
const stamp = (seconds: number) => {
  const ms = Math.round(seconds * 1000);
  return `${String(Math.floor(ms / 3600000)).padStart(2, "0")}:${String(Math.floor(ms / 60000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
};
export function toSrt(scenes: SceneSpec[]): string {
  return srtEntries(subtitles(scenes));
}
export function srtEntries(
  entries: { start: number; end: number; text: string }[],
): string {
  return entries
    .map(
      (c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.text}\n`,
    )
    .join("\n");
}
export function reconcileScenes(
  old: Project,
  incoming: SceneSpec[],
): SceneSpec[] {
  return incoming.map((scene) => {
    const previous = old.scenes.find((s) => s.id === scene.id);
    return {
      ...scene,
      audio:
        previous?.narration === scene.narration ? previous.audio : undefined,
    };
  });
}
