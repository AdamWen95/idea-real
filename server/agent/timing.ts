import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DirectorRecords } from "./records.js";
import type { DirectorRun } from "../../shared/director.js";
import type { Project, SceneSpec } from "../../shared/schema.js";
import { validateReferences } from "../assets.js";
import { durationGuide, measureDuration } from "../../shared/timing.js";
import { AppError } from "../errors.js";

export function guideForNarration(records: DirectorRecords, r: DirectorRun) {
  if (!r.timingEnabled || r.phase !== "narration") return r;
  const p = records.store.project(r.projectId);
  if (r.narrationGuide?.voiceSpec === JSON.stringify(p.speech) && r.narrationGuide.minUnits !== undefined) return r;
  const guide = durationGuide(p, r.brief.duration * (r.playbackRate ?? 1), r.narrationSceneIds);
  if (guide.totalUnits < 10)
    throw new AppError(
      400,
      "未修改页面已占满时长，请调整目标或扩大旁白修改范围。",
      "DURATION_SCOPE",
    );
  return records.save({ ...r, narrationGuide: guide });
}
export function checkSpokenDuration(
  records: DirectorRecords,
  r: DirectorRun,
  p: Project,
  jobId: string,
) {
  if (!r.timingEnabled || r.timingCheckedJobId === jobId) return r;
  const target = r.brief.duration * (r.playbackRate ?? 1);
  const report = measureDuration(p.scenes, target);
  r = { ...r, timingReport: report, timingCheckedJobId: jobId };
  if (report.state === "within") {
    records.event(
      r.id,
      "duration_checked",
      `原声实测${report.actualSeconds!.toFixed(2)}秒，以${r.playbackRate ?? 1}倍节奏成片约${(report.actualSeconds! / (r.playbackRate ?? 1)).toFixed(2)}秒，目标${r.brief.duration}秒。`,
    );
    return records.save({
      ...r,
      stopAfterNarration: false,
      status: r.stopAfterNarration ? "paused" : r.status,
      message: r.stopAfterNarration
        ? "旁白实测时长符合目标，已暂停等待继续画面制作。"
        : r.message,
    });
  }
  const guide = durationGuide(p, target, r.narrationSceneIds);
  const canRepair = (r.timingRepairs ?? 0) < 2 && guide.totalUnits >= 10;
  const message = `原声实测${report.actualSeconds?.toFixed(2) ?? "未知"}秒，超出原声目标${target}秒的±${report.toleranceSeconds}秒容差（以${r.playbackRate ?? 1}倍导出，成片目标${r.brief.duration}秒）。`;
  records.event(r.id, "duration_outside", message);
  return records.save({
    ...r,
    phase: "narration",
    narrationGuide: guide,
    timingRepairs: (r.timingRepairs ?? 0) + (canRepair ? 1 : 0),
    status: canRepair ? "running" : "awaiting_user",
    message:
      message +
      (canRepair
        ? "正在按实测语速修订旁白。"
        : "已达到2轮修订上限或无剩余时长，请处理后继续。"),
    messages: [
      ...r.messages,
      {
        role: "user",
        content: `应用实测时长反馈：${message} 请根据current.narrationGuide修订current.narrationSceneIds范围内的旁白。目标是实际时长而非历史字数建议；保留准确事实和核心结论，不改变音色/语速，不截断或丢弃重要信息。`,
      },
    ],
  });
}
export function retryNarrationError(
  records: DirectorRecords,
  r: DirectorRun,
  code: string,
) {
  if (
    !r.timingEnabled ||
    !["NARRATION_ESTIMATE", "NARRATION_LIMIT"].includes(code) ||
    (r.timingRepairs ?? 0) >= 2
  )
    return r;
  return {
    ...r,
    status: "running" as const,
    timingRepairs: (r.timingRepairs ?? 0) + 1,
  };
}
export function reopenNarration(
  records: DirectorRecords,
  id: string,
  version: number,
  targetSeconds: number,
  layoutFixes: { sceneId: string; items: SceneSpec["items"] }[] = [],
) {
  let r = records.check(id, version);
  if (
    ["running", "cancelled", "stale", "awaiting_approval"].includes(r.status) ||
    !r.approvedProposalId
  )
    throw new AppError(409, "请先停止任务并确认分镜，再修订时长。");
  let p = records.store.project(r.projectId);
  if (p.revision !== r.projectRevision)
    throw new AppError(409, "项目已有新编辑，请先处理版本冲突。");
  const folder = join(records.store.root, "revisions", p.id);
  mkdirSync(folder, { recursive: true });
  const snapshot = `${p.revision}-${randomUUID()}.json`;
  writeFileSync(join(folder, snapshot), JSON.stringify(p), { flag: "wx" });
  const scenes = p.scenes.map((s) => ({
    ...s,
    items: layoutFixes.find((f) => f.sceneId === s.id)?.items ?? s.items,
  }));
  if (
    new Set(layoutFixes.map((f) => f.sceneId)).size !== layoutFixes.length ||
    layoutFixes.some((f) => !p.scenes.some((s) => s.id === f.sceneId))
  )
    throw new AppError(400, "条目修订包含重复或不存在的分镜。");
  validateReferences(records.store, p.id, scenes);
  r = {
    ...r,
    brief: { ...r.brief, duration: targetSeconds },
    phase: "narration",
    status: "ready",
    timingEnabled: true,
    stopAfterNarration: true,
    timingRepairs: 0,
    timingReport: measureDuration(p.scenes, targetSeconds),
    narrationSceneIds: p.scenes.map((s) => s.id),
    narrationGuide: durationGuide(p, targetSeconds),
    message: "原旁白与音频快照已保留，继续后按实测语速修订时长。",
  };
  return records.transaction(() => {
    if (layoutFixes.length) {
      p = records.store.replace({ ...p, scenes }, p.revision);
      const proposalId = randomUUID();
      r = {
        ...r,
        projectRevision: p.revision,
        proposal: {
          id: proposalId,
          summary: "用户授权合并超限条目，保留原有核心内容。",
          scenes,
        },
        approvedProposalId: proposalId,
      };
    }
    r.timingCheckedJobId = undefined;
    const saved = records.save({
      ...r,
      messages: [
        ...r.messages,
        {
          role: "user",
          content: `用户要求将当前视频控制在${targetSeconds}秒（±${Math.max(2, targetSeconds * 0.05)}秒）。当前实测约${r.timingReport!.actualSeconds?.toFixed(2)}秒；以新的current.narrationGuide为准精简/补足，历史350–450字建议已不适用。只改旁白，保留确认的页面与核心事实。`,
        },
      ],
    });
    records.event(
      id,
      "duration_repair_requested",
      `用户授权修订时长至${targetSeconds}秒；原项目快照 revisions/${p.id}/${snapshot}。`,
    );
    return saved;
  });
}
