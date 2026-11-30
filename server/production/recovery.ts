import type { ProductionRecords } from "./records.js";
import type { ProductionRun } from "../../shared/production.js";
import type { DirectorService } from "../agent/service.js";
import type { QualityService } from "../quality/service.js";
import type { Store } from "../store.js";
import { AppError } from "../errors.js";
import { QualityRecords } from "../quality/records.js";
import { DirectorRecords } from "../agent/records.js";
export function adoptSpeechRevision(
  records: ProductionRecords,
  r: ProductionRun,
) {
  const current = records.store.project(r.projectId);
  if (current.revision === r.revision) return r;
  const own = records
    .children(r.id)
    .filter((c) => c.kind === "job")
    .map((c) => records.store.job(c.childId))
    .find(
      (j) =>
        j.kind === "speech" &&
        j.projectId === r.projectId &&
        j.revision === r.revision &&
        j.status === "completed" &&
        j.result?.revision === current.revision,
    );
  return own
    ? records.patch(r.id, {
        revision: current.revision,
        message: "已恢复本任务完成的配音版本。",
      })
    : r;
}
export function retryableJob(store: Store, id?: string) {
  if (!id) return;
  const j = store.job(id);
  return ["failed", "interrupted", "cancelled"].includes(j.status)
    ? undefined
    : id;
}
export function remainingPageRepairs(
  records: ProductionRecords,
  parentId: string,
  sceneId: string,
) {
  let used = 0;
  for (const child of records.children(parentId)) {
    if (child.kind === "quality") {
      const r = new QualityRecords(records.store).get(child.childId);
      if (r.sceneId === sceneId) used += r.rounds;
    } else if (child.kind === "director") {
      const dr = new DirectorRecords(records.store),
        r = dr.get(child.childId);
      if (r.pipeline?.mode === "page" && r.visualSceneIds?.includes(sceneId))
        used += dr.history(r.id).filter((e) => e.kind === "tool_error").length;
    }
  }
  return Math.max(0, 2 - used);
}
export function canResumeChildren(records: ProductionRecords, id: string) {
  const r = records.get(id);
  if (r.status !== "running")
    throw new AppError(409, "整片任务已停止。", "PRODUCTION_STOPPED");
  if (r.deadline && Date.now() >= r.deadline)
    throw new AppError(409, "整片时间额度已用完。", "BUDGET_EXHAUSTED");
  if (
    records
      .attempts(id)
      .some((a) => a.status === "uncertain" && !a.acknowledgedAt)
  )
    throw new AppError(409, "请先核对整片中的不确定请求。", "ACK_REQUIRED");
  return r;
}
export async function resumeDirector(
  records: ProductionRecords,
  director: DirectorService,
  parentId: string,
  childId: string,
) {
  const parent = canResumeChildren(records, parentId);
  let child = director.records.get(childId);
  if (
    ![
      "ready",
      "paused",
      "failed",
      "budget_exhausted",
      "uncertain",
      "awaiting_user",
    ].includes(child.status)
  )
    return;
  const used = director.records.attempts(childId).length;
  if (used >= child.budget.maxCalls || child.budget.maxOutputTokens !== parent.budget.maxOutputTokens)
    child = director.updateBudget(childId, child.version, {
      ...child.budget,
      maxCalls: Math.min(30, Math.max(child.budget.maxCalls,used + 1)),
      maxOutputTokens: parent.budget.maxOutputTokens,
    });
  await director.start(childId, child.version, { acknowledgeUncertain: true });
}
export function resumeQuality(
  records: ProductionRecords,
  quality: QualityService,
  parentId: string,
  childId: string,
) {
  const parent = canResumeChildren(records, parentId);
  let child = quality.records.get(childId);
  if (
    !["ready", "paused", "uncertain", "budget_exhausted"].includes(child.status)
  )
    return;
  const used = quality.records.attempts(childId).length,
    remaining = 1 + Math.max(0, child.maxRounds - child.rounds) * 2,
    maxCalls = Math.min(20, Math.max(child.budget.maxCalls, used + remaining));
  child = quality.records.save({
    ...child,
    deadline: Math.min(
      parent.deadline ?? Infinity,
      Date.now() + child.budget.maxMinutes * 60000,
    ),
    budget: {
      ...child.budget,
      maxCalls,
      maxOutputTokens: parent.budget.maxOutputTokens,
      totalOutputTokens: Math.min(
        160000,
        maxCalls * parent.budget.maxOutputTokens,
      ),
    },
    message: "在整片授权内继续本页，旧尝试与修复轮数保留。",
  });
  quality.start(child.id, child.version, true);
}
