import type { DirectorRecords } from "./records.js";
import type { DirectorRun } from "../../shared/director.js";
import type { Project } from "../../shared/schema.js";
import { cueTrack } from "../cues.js";
import { localCues } from "../visuals/fingerprint.js";
import { visualContext } from "./visual-tools.js";
export function directorContext(
  records: DirectorRecords,
  r: DirectorRun,
  p: Project,
) {
  return {
    phase: r.phase,
    productionMode: r.pipeline?.mode,
    outputTiming: {playbackRate:r.playbackRate ?? 1,finalTargetSeconds:r.brief.duration,sourceTargetSeconds:r.brief.duration * (r.playbackRate ?? 1)},
    narrationGuide: r.narrationGuide,
    durationReport: r.timingReport,
    narrationSceneIds: r.narrationSceneIds ?? p.scenes.map((s) => s.id),
    projectRevision: r.projectRevision,
    scenes: p.scenes.map(({ audio, ...s }) => s),
    cues:
      r.phase === "visuals"
        ? p.scenes.flatMap((s) => localCues(p, s.id))
        : cueTrack(p),
    programs: r.programs.map(({ source, ...s }) => s),
    visuals: r.phase === "visuals" ? visualContext(records, r) : undefined,
  };
}
