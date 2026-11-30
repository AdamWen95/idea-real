import type { ProductionRecords } from "./records.js";
import type { DirectorService } from "../agent/service.js";
import type { VisualRenderer } from "../visuals/render.js";
import type { JobRunner } from "../jobs.js";
import { ProductionBudget } from "../../shared/production.js";
import { AppError } from "../errors.js";
import { filmSignature } from "./film-check.js";
import { QualityRecords } from "../quality/records.js";
import { OutputRate } from "../../shared/output-pace.js";
import { productionUsage } from '../../shared/production-usage.js';
export class ProductionActions {
  constructor(
    readonly records: ProductionRecords,
    readonly director: DirectorService,
    readonly renderer: VisualRenderer,
    readonly jobs: JobRunner,
  ) {}
  get store() {
    return this.records.store;
  }
  recheckPage(id: string, version: number, sceneId: string) {
    const r = this.records.get(id);
    if (r.version !== version || !["attention", "paused"].includes(r.status))
      throw new AppError(409, "请先等待或暂停当前任务。");
    if (this.records.attempts(id).some((a) => a.status === "started"))
      throw new AppError(409, "仍有请求在结束，请稍后再检查新草稿。");
    if (this.store.project(r.projectId).revision !== r.revision)
      throw new AppError(409, "旁白或分镜已编辑，请从当前版本新建局部制作。");
    const page = r.pages.find((p) => p.sceneId === sceneId),
      scene = this.renderer.repo
        .project(r.projectId)
        .scenes.find((s) => s.head.sceneId === sceneId);
    if (!page || !scene) throw new AppError(404, "页面不属于本次制作。");
    const previous = page.qualityId
      ? new QualityRecords(this.store).get(page.qualityId).currentProgramId
      : page.programId;
    if (scene.draft.id === previous)
      throw new AppError(409, "请先在工作台保存修正后的新草稿。");
    const remainingAuthoring = r.sceneIds?.filter(id=>id !== sceneId);
    return this.records.patch(id, {
      phase: "pages",
      status: "ready",
      signature: undefined,
      filmReport: undefined,
      previewJobId: undefined,
      sceneIds: remainingAuthoring?.length ? remainingAuthoring : undefined,
      pages: r.pages.map((p) =>
        p.sceneId === sceneId
          ? { sceneId, status: "pending", programId: scene.draft.id }
          : p,
      ),
      message: "已安排修正草稿复检，旧记录与已用修复轮数保留。",
    });
  }
  approve(id: string, version: number, proposalId: string) {
    const r = this.records.get(id);
    if (
      r.version !== version ||
      r.status !== "awaiting_approval" ||
      !r.plannerId
    )
      throw new AppError(409, "当前分镜提案已变化。");
    const d = this.director.records.get(r.plannerId);
    const next = this.director.approve(d.id, d.version, proposalId);
    return this.records.patch(id, {
      status: "ready",
      revision: next.projectRevision,
      message: "分镜已确认，继续后自动制作到整片预览。",
    });
  }
  budget(id: string, version: number, value: unknown) {
    const r = this.records.get(id),
      budget = ProductionBudget.parse(value);
    if (
      r.version !== version ||
      r.status === "running" ||
      ["cancelled", "completed"].includes(r.status)
    )
      throw new AppError(409, "请暂停后调整整片授权。");
    const usage = productionUsage(this.records.attempts(id));
    if (budget.maxCalls < usage.calls || budget.totalOutputTokens < usage.tokens ||
      (budget.maxSpeechCalls ?? 0) < usage.speechCalls ||
      (budget.maxSpeechCharacters ?? 0) < usage.characters ||
      (budget.maxSpeechCost != null && (usage.unknownSpeechCost || budget.maxSpeechCost + 1e-10 < usage.speechCost)))
      throw new AppError(400, "额度不能小于已发生的调用。");
    return this.records.patch(id, {
      budget,
      deadline: undefined,
      message: "新的整片授权已保存；旧尝试全部保留。",
    });
  }
  async reviewAndExport(
    id: string,
    version: number,
    note: string,
    playbackRate = 1,
  ) {
    const rate = OutputRate.parse(playbackRate);
    let r = this.records.get(id);
    if (
      r.version !== version ||
      r.status !== "ready_for_review" ||
      !r.signature ||
      filmSignature(this.renderer, r.projectId) !== r.signature
    )
      throw new AppError(409, "请先审阅当前版本的完整预览。");
    if (
      r.filmReport?.issues.some((i) =>
        ["error", "judgment"].includes(i.severity),
      )
    )
      throw new AppError(409, "整片仍有待处理问题。");
    if (
      r.exportJobId &&
      ["queued", "running", "completed"].includes(
        this.store.job(r.exportJobId).status,
      )
    ) {
      if ((r.reviewedPlaybackRate ?? 1) !== rate)
        throw new AppError(409, "已有导出任务，请等待当前节奏的导出完成。");
      return r;
    }
    const job = this.store.enqueue(r.projectId, r.revision, "export", {
      captions: true,
      productionId: id,
      productionSignature: r.signature,
      playbackRate: rate,
    });
    r = this.records.patch(id, {
      reviewedAt: new Date().toISOString(),
      reviewNote: note,
      reviewedPlaybackRate: rate,
      exportJobId: job.id,
      message: `已确认观看并开始按 ${rate} 倍节奏正式导出。`,
    });
    this.records.link(id, job.id, "job");
    this.jobs.kick();
    return r;
  }
}
