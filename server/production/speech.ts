import type { Project, Job } from "../../shared/schema.js";
import type { ProductionRecords } from "./records.js";
import type { VisualRenderer } from "../visuals/render.js";
import type { JobRunner } from "../jobs.js";
import { transaction } from "../visuals/initialize.js";
import { assertProductionActive } from "./budget.js";
import { checkSpeechProfile } from "./speech-profile.js";
import { AppError, UncertainError } from "../errors.js";
import { sceneHash } from "../visuals/fingerprint.js";

export function ownedSpeechJob(
  records: ProductionRecords,
  parentId: string,
  p: Project,
) {
  return transaction(records.store.db, () => {
    const parent = assertProductionActive(records.store, parentId)!;
    checkSpeechProfile(records.store, parent);
    const old = records
      .children(parentId)
      .filter((c) => c.kind === "job")
      .map((c) => records.store.job(c.childId))
      .find(
        (j) =>
          j.kind === "speech" &&
          j.revision === p.revision &&
          ["queued", "running", "completed"].includes(j.status),
      );
    if (old) return old;
    const job = records.store.enqueue(p.id, p.revision, "speech", {});
    records.link(parentId, job.id, "job");
    return job;
  });
}
export function speechJobFailure(j: Job): never {
  if (j.status === "uncertain") throw new UncertainError(j.message);
  throw new AppError(
    409,
    j.message || "配音未完成，已完成片段保留。",
    j.errorCode ?? "LOCAL_STEP_FAILED",
  );
}
export async function preparePageSpeech(
  records: ProductionRecords,
  renderer: VisualRenderer,
  jobs: JobRunner,
  id: string,
  wait: (jobId: string) => Promise<Job>,
) {
  const r = records.get(id),
    p = records.store.project(r.projectId);
  checkSpeechProfile(records.store, r);
  if (
    p.scenes.every((s) => s.audio) &&
    (p.speech.mode === "local" || r.speechPreparedRevision === p.revision)
  )
    return r;
  const job = ownedSpeechJob(records, id, p);
  records.patch(id, {
    message:
      p.speech.mode === "cloud"
        ? "正在逐句制作云端配音；已完成句子会复用。"
        : "正在制作本地配音。",
  });
  jobs.kick();
  const done = await wait(job.id),
    next = records.store.project(p.id);
  if (next.revision !== done.result?.revision)
    throw new AppError(409, "配音之后项目已变化。", "REVISION_CONFLICT");
  // Only a pure audio replacement can reuse drawing code without author review.
  for (const scene of next.scenes) {
    const old = p.scenes.find((s) => s.id === scene.id),
      state = renderer.repo
        .project(p.id)
        .scenes.find((s) => s.head.sceneId === scene.id);
    if (
      old?.audio &&
      state?.draft.kind === "generated" &&
      sceneHash(old) === state.draft.sceneHash &&
      sceneHash(scene) !== state.draft.sceneHash
    )
      renderer.repo.retime(p.id, scene.id, state.head.version, state.draft.id);
  }
  return records.patch(id, {
    revision: next.revision,
    speechPreparedRevision: next.revision,
    message: '配音已准备，正在按实测时间继续画面制作与质检。',
  });
}
