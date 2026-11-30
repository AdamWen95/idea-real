import type { Job } from "./schema.js";
import type { VisualProject } from "./visuals.js";
export function scenePreviewJob(
  jobs: Job[],
  programId: string,
  preferredId: string,
) {
  return jobs.find(
    (j) =>
      j.kind === "scene-preview" &&
      j.payload.programId === programId &&
      (!preferredId || j.id === preferredId),
  );
}
export function currentVisualMedia(
  job: Job,
  revision: number,
  visual?: VisualProject,
) {
  if (job.status !== "completed" || job.revision !== revision || !visual)
    return false;
  const ids = job.result?.programIds;
  return (
    Array.isArray(ids) &&
    visual.scenes.every((s) => s.current && s.accepted) &&
    ids.length === visual.scenes.length &&
    ids.every((id, i) => id === visual.scenes[i].accepted?.id)
  );
}
