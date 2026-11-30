import { randomUUID } from "node:crypto";
import type { Store } from "../store.js";
import type { VisualRenderer } from "../visuals/render.js";
import {
  CreateQuality,
  VisionResponse,
  type QualityRun,
  type QualityReport,
} from "../../shared/quality.js";
import { QualityRecords } from "./records.js";
import { directorConfig } from "../agent/config.js";
import { AppError, UncertainError } from "../errors.js";
import { checkPage } from "./check.js";
import { qualityRequest, type QualityPorts } from "./request.js";
import {
  RepairResponse,
  pageContext,
  reviewPrompt,
  repairPrompt,
} from "./prompts.js";
import { contentGuard } from "./guard.js";
import { visionFrames } from "./sampling.js";
import { assertProductionActive } from '../production/budget.js';
export class QualityService {
  readonly records: QualityRecords;
  private stopping = false;
  maxParallel = 1;
  private active = new Map<string, {
    id: string;
    controller: AbortController;
    done: Promise<void>;
  }>();
  constructor(
    readonly store: Store,
    readonly renderer: VisualRenderer,
    private ports: QualityPorts & { check?: typeof checkPage } = {},
  ) {
    this.records = new QualityRecords(store);
    this.records.recover();
  }
  create(projectId: string, value: unknown, parentId?:string) {
    const input = CreateQuality.parse(value),
      existing = this.records.byRequest(input.requestId);
    if (existing) {
      if (existing.projectId !== projectId)
        throw new AppError(409, "请求编号已被使用。");
      return existing;
    }
    const project = this.store.project(projectId),
      program = this.renderer.repo.program(input.programId, projectId),
      scene = this.renderer.repo
        .project(projectId)
        .scenes.find((s) => s.head.sceneId === program.sceneId)!;
    if (
      project.revision !== input.revision ||
      scene.head.draftId !== program.id
    )
      throw new AppError(409, "请选择当前画面草稿并保存项目。");
    if (
      this.records
        .list(projectId)
        .some((r) =>
          ["ready", "running", "paused", "uncertain"].includes(r.status) && !(parentId&&r.parentId===parentId&&r.sceneId!==program.sceneId),
        )
    )
      throw new AppError(409, "该项目已有待处理质检，请继续或取消原任务。");
    const config = directorConfig(this.store);
    if (
      input.vision &&
      (!config.roles.reviewer.vision || !config.provider.enabled)
    )
      throw new AppError(400, "请在服务设置中启用支持图片的评审模型。");
    const now = new Date().toISOString();
    const r: QualityRun = {
      parentId,
      ...input,
      id: randomUUID(),
      projectId,
      sceneId: program.sceneId,
      headVersion: scene.head.version,
      currentProgramId: program.id,
      configHash: config.configHash,
      version: 1,
      status: "ready",
      message: "等待开始检查。",
      reports: [],
      rounds: 0,
      children: [],
      createdAt: now,
      updatedAt: now,
    };
    this.records.insert(r);
    return r;
  }
  assertCurrent(r: QualityRun) {
    assertProductionActive(this.store,r.id);
    if (r.deadline !== undefined && Date.now() >= r.deadline)
      throw new AppError(
        409,
        "本任务运行时间已到期，保留报告与调用记录，不再应用修复。",
        "BUDGET_EXHAUSTED",
      );
    const scene = this.renderer.repo
      .project(r.projectId)
      .scenes.find((s) => s.head.sceneId === r.sceneId);
    if (
      this.store.project(r.projectId).revision !== r.revision ||
      scene?.head.version !== r.headVersion ||
      scene.head.draftId !== r.currentProgramId
    )
      throw new AppError(
        409,
        "项目或画面已编辑，旧质检未覆盖新内容。",
        "QUALITY_STALE",
      );
    if (
      directorConfig(this.store).configHash !== r.configHash &&
      (r.vision || r.repair)
    )
      throw new AppError(409, "模型配置变化，请新建质检。", "QUALITY_STALE");
  }
  start(id: string, version: number, acknowledgeUncertain = false) {
    if (this.stopping)
      throw new AppError(503, "服务正在关闭，请重启后继续原任务。");
    let r = this.records.get(id);
    if (r.status === "running") return r;
    if (r.version !== version)
      throw new AppError(409, "质检状态已变化，请刷新。");
    if (!["ready", "paused", "uncertain", ...(r.parentId?['budget_exhausted']:[])].includes(r.status))
      throw new AppError(409, "本次质检已经结束；可创建新的检查。");
    if (r.status === "uncertain" && !acknowledgeUncertain)
      throw new AppError(409, "请先核对服务记录，再确认继续。");
    if (this.active.size>=this.maxParallel || [...this.active.keys()].some(id=>{const other=this.records.get(id);return !r.parentId||r.parentId!==other.parentId;}))
      throw new AppError(409, "另一个质检正在运行，请稍后开始。");
    this.assertCurrent(r);
    r = this.records.save({
      ...r,
      status: "running",
      deadline: r.deadline ?? Date.now() + r.budget.maxMinutes * 60000,
      message: "正在检查当前页面。",
    });
    const controller = new AbortController();
    const done = Promise.resolve().then(() => this.execute(id, controller));
    this.active.set(id,{ id, controller, done });
    void done.finally(() => {
      this.active.delete(id);
    });
    return r;
  }
  async cancel(id: string) {
    const r = this.records.get(id);
    if (r.status === "cancelled") return r;
    const next = this.records.save({
      ...r,
      status: "cancelled",
      message: "已取消；外部执行结果仍以调用记录为准。",
    });
    this.active.get(id)?.controller.abort();
    for (const child of r.children)
      if (
        ["queued", "running"].includes(
          this.renderer.sandbox.records.get(child).status,
        )
      )
        await this.renderer.sandbox.cancel(child);
    return next;
  }
  pause(id:string){const r=this.records.get(id);if(r.status!=='running')return r;const next=this.records.save({...r,status:'paused',message:'已暂停，保留报告与调用记录。'});this.active.get(id)?.controller.abort();return next;}
  private saveReport(id: string, report: QualityReport) {
    const r = this.records.get(id),
      reports = r.reports.filter((x) => x.id !== report.id);
    return this.records.save({
      ...r,
      reports: [...reports, report],
      pending: undefined,
      message: `页面检查已记录：${report.issues.length} 项发现。`,
    });
  }
  private async review(id: string, report: QualityReport, signal: AbortSignal) {
    const r = this.records.get(id),
      p = this.renderer.repo.program(r.currentProgramId),
      frames = report.frames;
    if (!frames.length) {
      report.vision = "failed";
      report.issues.push({
        code: "VISION_NO_FRAMES",
        category: "vision",
        severity: "uncertain",
        message: "没有有效截图，未执行视觉检查。",
      });
      return;
    }
    const chosen = visionFrames(frames,f=>this.renderer.sandbox.records.artifacts(f.runId).find(a=>a.id===f.artifactId)!.sha256);
    const images = [];
    for (const f of chosen)
      images.push(
        "data:image/png;base64," +
          (
            await this.renderer.sandbox.artifact(f.runId, f.artifactId)
          ).bytes.toString("base64"),
      );
    const raw = await qualityRequest(
      this.records,
      id,
      "reviewer",
      reviewPrompt(
        pageContext(this.renderer, p),
        chosen.map((f) => f.time),
      ),
      images,
      signal,
      this.ports,
    );
    this.assertCurrent(this.records.get(id));
    signal.throwIfAborted();
    const result = VisionResponse.parse(raw);
    if (
      result.issues.some(
        (i) => !chosen.some((f) => Math.abs(f.time - i.time) < 0.1),
      )
    )
      throw new AppError(
        502,
        "视觉结果引用了未提供的截图时间。",
        "MODEL_INVALID",
      );
    report.vision = "completed";
    report.visionSummary = result.summary;
    report.issues.push(
      ...result.issues.map((i) => ({
        ...i,
        code: "VISION_FINDING",
        category: "vision" as const,
      })),
    );
    this.saveReport(id, report);
  }
  private async repair(id: string, report: QualityReport, signal: AbortSignal) {
    let r = this.records.get(id),
      program = this.renderer.repo.program(r.currentProgramId);
    const raw = await qualityRequest(
      this.records,
      id,
      "author",
      repairPrompt(pageContext(this.renderer, program), program, report),
      [],
      signal,
      this.ports,
    );
    r = this.records.get(id);
    this.assertCurrent(r);
    signal.throwIfAborted();
    const result = RepairResponse.parse(raw);
    if (
      (program.actions ?? []).some(
        (a) =>
          !result.actions.some(
            (b) =>
              a.id === b.id &&
              a.kind === b.kind &&
              a.target === b.target &&
              a.enabled === b.enabled,
          ),
      )
    )
      throw new AppError(
        422,
        "修复试图移除或改变原动作意图，已停止。",
        "CONTENT_GUARD",
      );
    // Dynamic labels need not appear literally in source; compare visible text
    // after rendering instead. New diagnostic exemptions cannot hide issues.
    if (
      /allowOverlap\s*:\s*true|allowClip\s*:\s*true|role\s*:\s*['"]decoration['"]/.test(
        result.source,
      ) &&
      !program.source.includes("element(")
    )
      throw new AppError(
        422,
        "修复可能删除重要文字或隐藏问题，需要人工处理。",
        "CONTENT_GUARD",
      );
    const next = this.renderer.repo.draft(r.projectId, {
      headVersion: r.headVersion,
      sceneId: r.sceneId,
      source: result.source,
      filmKitId: program.filmKitId,
      components: program.components,
      assetIds: program.assetIds,
      data: program.data,
      actions: result.actions,
    });
    this.records.save({
      ...r,
      currentProgramId: next.id,
      headVersion: r.headVersion + 1,
      rounds: r.rounds + 1,
      pending: undefined,
      message: `第 ${r.rounds + 1} 轮修复已生成草稿，正在复检。`,
    });
  }
  private async execute(id: string, controller: AbortController) {
    const initial = this.records.get(id),
      timer = setTimeout(
        () => controller.abort(),
        Math.max(1, initial.deadline! - Date.now()),
      ),
      signal = controller.signal;
    try {
      while (true) {
        let r = this.records.get(id);
        signal.throwIfAborted();
        this.assertCurrent(r);
        let report = r.reports.find((x) => x.programId === r.currentProgramId);
        if (!report) {
          report = await (this.ports.check ?? checkPage)(
            this.renderer,
            r,
            signal,
            (child) => {
              const now = this.records.get(id);
              if (!now.children.includes(child))
                this.records.save({
                  ...now,
                  children: [...now.children, child],
                  message: "正在隔离环境采样检查。",
                });
            },
          );
          signal.throwIfAborted();
          if (r.rounds > 0 && r.reports[0])
            report.issues.push(...contentGuard(r.reports[0], report));
          this.saveReport(id, report);
          this.assertCurrent(this.records.get(id));
        }
        r = this.records.get(id);
        if (r.vision && report.vision === "pending")
          await this.review(id, report, signal);
        const faults = report.issues.filter((i) =>
          ["error", "judgment"].includes(i.severity),
        );
        r = this.records.get(id);
        if (!faults.length) {
          this.records.save({
            ...r,
            status: report.issues.some((i) => i.severity === "uncertain")
              ? "attention"
              : "completed",
            message: r.vision
              ? "检查已完成，视觉结果和不确定项请参阅报告。"
              : "仅完成代码、布局、时间检查；未进行视觉质检。",
          });
          break;
        }
        if (
          !r.repair ||
          !report.frames.length ||
          r.rounds >= r.maxRounds ||
          faults.some((i) =>
            [
              "AUDIO_MISSING",
              "AUDIO_INVALID",
              "CONTENT_REMOVED",
              "CONTENT_EXEMPTION",
              "RUNTIME_CHANGED",
            ].includes(i.code),
          )
        ) {
          this.records.save({
            ...r,
            status: "attention",
            message:
              r.rounds >= r.maxRounds
                ? "已达到本页修复轮数上限，请人工处理。"
                : "存在需处理的问题，原接纳版本已保留。",
          });
          break;
        }
        await this.repair(id, report, signal);
      }
    } catch (e) {
      const r = this.records.get(id);
      if (r.status === "running" || (r.status==='paused'&&e instanceof UncertainError))
        this.records.save({
          ...r,
          status:
            e instanceof UncertainError
              ? "uncertain"
              : this.stopping
                ? "paused"
                : e instanceof AppError && e.code === "QUALITY_STALE"
                  ? "stale"
                  : (e instanceof AppError && e.code === "BUDGET_EXHAUSTED") ||
                      Date.now() >= r.deadline!
                    ? "budget_exhausted"
                    : "attention",
          message:
            e instanceof AppError
              ? e.message
              : signal.aborted
                ? "任务已停止，保留已有报告。"
                : "检查或模型输出校验失败；未自动重试。",
        });
    } finally {
      clearTimeout(timer);
      if (signal.aborted) {
        const children = this.records
          .get(id)
          .children.filter((child) =>
            ["queued", "running"].includes(
              this.renderer.sandbox.records.get(child).status,
            ),
          );
        const stopped = await Promise.allSettled(
          children.map((child) => this.renderer.sandbox.cancel(child)),
        );
        if (stopped.some((s) => s.status === "rejected"))
          this.records.event(
            id,
            "有隔离任务未能确认取消，请检查隔离运行记录。",
          );
      }
    }
  }
  async stop() {
    this.stopping = true;
    for(const a of this.active.values())a.controller.abort();
    await Promise.all([...this.active.values()].map(a=>a.done));
  }
}
