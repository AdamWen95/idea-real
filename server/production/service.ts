import { prepareProduction } from "./planning.js";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Store } from "../store.js";
import type { DirectorService } from "../agent/service.js";
import type { QualityService } from "../quality/service.js";
import type { VisualRenderer } from "../visuals/render.js";
import type { JobRunner } from "../jobs.js";
import { ProductionRecords } from "./records.js";
import { ProductionPages } from "./pages.js";
import { filmCheck, filmSignature } from "./film-check.js";
import { reviewFilm } from "./film-request.js";
import { runtimeConfig } from "../sandbox/config.js";
import { AppError, UncertainError } from "../errors.js";
import { directorConfig } from "../agent/config.js";
import { transaction } from "../visuals/initialize.js";
import {
  ProductionBudget,
  type ProductionRun,
} from "../../shared/production.js";
import { settleProduction } from "./budget.js";
import { ProductionActions } from "./actions.js";
import { adoptSpeechRevision, retryableJob } from "./recovery.js";
import { preparePageSpeech, speechJobFailure } from './speech.js';
import { checkSpeechProfile } from './speech-profile.js';
export class ProductionService {
  readonly actions: ProductionActions;
  readonly records: ProductionRecords;
  private pages: ProductionPages;
  private active?: { id: string; abort: AbortController; done: Promise<void> };
  private stopping = false;
  constructor(
    readonly store: Store,
    readonly director: DirectorService,
    readonly quality: QualityService,
    readonly renderer: VisualRenderer,
    readonly jobs: JobRunner,
    readonly ports: {
      runtime?: typeof runtimeConfig;
      review?: typeof reviewFilm;
      onError?: (error: unknown) => void;
    } = {},
  ) {
    this.records = new ProductionRecords(store);
    this.actions = new ProductionActions(
      this.records,
      director,
      renderer,
      jobs,
    );
    this.pages = new ProductionPages(this.records, director, quality, renderer);
    this.records.recover();
  }
  create(projectId: string, input: unknown) {
    return this.records.create(projectId, input);
  }
  check(id: string) {
    const r = this.records.get(id);
    if (r.status !== "running")
      throw new AppError(409, "整片任务已暂停。", "PRODUCTION_STOPPED");
    if (r.deadline && Date.now() >= r.deadline)
      throw new AppError(409, "整片时间额度已用完。", "BUDGET_EXHAUSTED");
    if (r.configHash !== directorConfig(this.store).configHash)
      throw new AppError(
        409,
        "模型配置变化，请结束原任务后重新开始。",
        "REVISION_CONFLICT",
      );
    checkSpeechProfile(this.store,r);
    return r;
  }
  start(
    id: string,
    version: number,
    acknowledgeUncertain = false,
    feedback = "",
  ) {
    let r = this.records.get(id);
    if (r.status === "running") return r;
    if (this.stopping || this.active)
      throw new AppError(409, "另一个整片任务尚未结束。");
    if (r.version !== version)
      throw new AppError(409, "整片状态变化，请刷新。");
    r = adoptSpeechRevision(this.records, r);
    if (
      ![
        "ready",
        "paused",
        "attention",
        "uncertain",
        "budget_exhausted",
      ].includes(r.status)
    )
      throw new AppError(409, "此状态不能继续制作。");
    const unknown = this.records
      .attempts(id)
      .filter(
        (a) => ["uncertain", "started"].includes(a.status) && !a.acknowledgedAt,
      );
    if (unknown.length && !acknowledgeUncertain)
      throw new AppError(
        409,
        "请先核对不确定请求，再确认继续。",
        "ACK_REQUIRED",
      );
    if (this.store.project(r.projectId).revision !== r.revision && !r.plannerId)
      throw new AppError(
        409,
        "项目已变化，请新建局部制作。",
        "REVISION_CONFLICT",
      );
    for (const a of unknown)
      settleProduction(this.store, a.id, {
        status: "uncertain",
        acknowledgedAt: new Date().toISOString(),
      });
    if (feedback && r.plannerId) {
      const child = this.director.records.get(r.plannerId);
      if (child.status !== "completed")
        this.director.records.save({
          ...child,
          messages: [...child.messages, { role: "user", content: feedback }],
        });
    }
    if (feedback)
      for (const page of r.pages) {
        if (page.directorId) {
          const child = this.director.records.get(page.directorId);
          if (!["completed", "cancelled", "stale"].includes(child.status))
            this.director.records.save({
              ...child,
              messages: [
                ...child.messages,
                { role: "user", content: feedback },
              ],
            });
        }
      }
    r = this.records.save({
      ...r,
      status: "running",
      deadline: r.deadline ?? Date.now() + r.budget.maxMinutes * 60000,
      message: "开始整片制作，复用已完成步骤。",
    });
    const abort = new AbortController(),
      done = Promise.resolve().then(() => this.execute(id, abort.signal));
    const timer = setTimeout(
      () => abort.abort(),
      Math.max(1, r.deadline! - Date.now()),
    );
    this.active = { id, abort, done };
    void done.finally(() => {
      clearTimeout(timer);
      if (this.active?.id === id) this.active = undefined;
    });
    return r;
  }
  approve(id: string, version: number, proposalId: string) {
    return this.actions.approve(id, version, proposalId);
  }
  budget(id: string, version: number, value: unknown) {
    return this.actions.budget(id, version, value);
  }
  reviewAndExport(id: string, version: number, note: string, playbackRate = 1) {
    return this.actions.reviewAndExport(id, version, note, playbackRate);
  }
  async pause(id: string, cancel = false) {
    let r = this.records.get(id);
    if (["completed", "cancelled"].includes(r.status)) return r;
    r = this.records.patch(id, {
      status: cancel ? "cancelled" : "paused",
      message: cancel
        ? "整片任务已取消，原项目、产物和调用记录保留。"
        : "已暂停后续制作，已发出的请求结果以记录为准。",
    });
    if (this.active?.id === id) this.active.abort.abort();
    await this.pauseChildren(id, cancel);
    return this.records.get(id);
  }
  private async pauseChildren(id: string, cancel: boolean) {
    for (const child of this.records.children(id)) {
      if (child.kind === "director") {
        const r = this.director.records.get(child.childId);
        if (!["completed", "cancelled", "stale"].includes(r.status))
          this.director.pause(r.id, r.version, cancel);
      }
      if (child.kind === "quality") {
        const r = this.quality.records.get(child.childId);
        if (
          r.status === "running" ||
          (cancel && ["ready", "paused", "uncertain"].includes(r.status))
        ) {
          if (cancel) await this.quality.cancel(r.id);
          else await this.quality.pause(r.id);
        }
      }
      if (child.kind === "job") {
        const j = this.store.job(child.childId);
        if (["queued", "running"].includes(j.status) && (cancel || j.kind === 'speech'))
          this.jobs.cancel(j.id);
      }
    }
  }
  async waitJob(id: string, jobId: string, signal: AbortSignal) {
    while (true) {
      signal.throwIfAborted();
      this.check(id);
      const j = this.store.job(jobId);
      if (j.status === "completed") return j;
      if (!["queued", "running"].includes(j.status))
        speechJobFailure(j);
      await delay(250, undefined, { signal });
    }
  }
  private async runPages(id: string, signal: AbortSignal) {
    let r = adoptSpeechRevision(this.records, this.check(id)),
      p = this.store.project(r.projectId);
    if (p.revision !== r.revision)
      throw new AppError(
        409,
        "项目已被编辑，旧任务停止。",
        "REVISION_CONFLICT",
      );
    r = await preparePageSpeech(this.records,this.renderer,this.jobs,id,jobId=>this.waitJob(id,jobId,signal));
    p = this.store.project(r.projectId);
    if (!r.pages.length)
      r = this.records.patch(id, {
        pages: p.scenes.map((s) => ({ sceneId: s.id, status: "pending" })),
      });
    const config = await (this.ports.runtime ?? runtimeConfig)(),
      bench = this.store.setting<{ passed: boolean; runtimeId: string }>(
        "sandbox.parallel",
      ),
      parallel = bench?.passed && bench.runtimeId === config.imageId ? 2 : 1;
    if (r.runtimeId && r.runtimeId !== config.imageId)
      throw new AppError(
        409,
        "隔离运行时已变化，请新建制作以重新检查所有页面。",
        "REVISION_CONFLICT",
      );
    r = this.records.patch(id, { runtimeId: config.imageId });
    this.director.maxParallel = parallel;
    this.quality.maxParallel = parallel;
    const queue = r.pages
      .filter((p) => !["ready", "reused"].includes(p.status))
      .map((p) => p.sceneId);
    let failure: unknown;
    await Promise.all(
      Array.from({ length: parallel }, async () => {
        while (queue.length && !failure) {
          const sceneId = queue.shift()!;
          try {
            await this.pages.work(id, sceneId, signal);
          } catch (e) {
            failure = e;
            this.pages.update(id, sceneId, {
              status: "attention",
              message: e instanceof AppError ? e.message : "页面未完成。",
            });
          }
        }
      }),
    );
    if (failure) throw failure;
    this.records.patch(id, {
      phase: "review",
      message: "单页制作已完成，正在检查整片。",
    });
  }
  private async execute(id: string, signal: AbortSignal) {
    try {
      let r = this.check(id);
      if (
        r.phase === "planning" &&
        !(await prepareProduction(
          this.records,
          this.director,
          this.pages,
          id,
          signal,
        ))
      )
        return;
      r = this.check(id);
      if (r.phase === "pages") await this.runPages(id, signal);
      r = this.check(id);
      if (r.phase === "review") {
        let report = filmCheck(this.renderer, r);
        this.records.patch(id, { filmReport: report });
        if (report.issues.some((i) => i.severity === "error"))
          throw new AppError(
            409,
            "整片有确定性错误，请查看报告。",
            "FILM_ATTENTION",
          );
        if (r.vision) {
          const result = await (this.ports.review ?? reviewFilm)(
            this.records,
            this.renderer,
            id,
            signal,
          );
          report = {
            ...report,
            vision: "completed",
            summary: result.summary,
            issues: [
              ...report.issues,
              ...result.issues.map((i) => ({ ...i, code: "FILM_VISION" })),
            ],
          };
        }
        this.check(id);
        if (filmSignature(this.renderer, r.projectId) !== report.signature)
          throw new AppError(
            409,
            "整片检查期间内容已改变。",
            "REVISION_CONFLICT",
          );
        this.records.patch(id, {
          filmReport: report,
          pendingReview: undefined,
          signature: report.signature,
        });
        if (report.issues.some((i) => i.severity === "judgment"))
          throw new AppError(
            409,
            "整片内容评审有待处理判断，请查看报告并局部修订。",
            "FILM_ATTENTION",
          );
        r = this.records.patch(id, {
          phase: "preview",
          message: "整片检查已完成，正在合成可观看预览。",
        });
      }
      r = this.check(id);
      if (r.phase === "preview") {
        let jobId = retryableJob(this.store, r.previewJobId);
        if (!jobId) {
          const job = this.store.enqueue(r.projectId, r.revision, "preview", {
            captions: true,
            productionId: id,
          });
          jobId = job.id;
          this.records.link(id, jobId, "job");
          this.records.patch(id, { previewJobId: jobId });
          this.jobs.kick();
        }
        await this.waitJob(id, jobId, signal);
        r = this.check(id);
        if (filmSignature(this.renderer, r.projectId) !== r.signature)
          throw new AppError(
            409,
            "项目已变化，预览保留为历史结果。",
            "REVISION_CONFLICT",
          );
        this.records.patch(id, {
          phase: "done",
          status: "ready_for_review",
          message: "完整预览已准备，请观看并确认后导出。",
        });
      }
    } catch (e) {
      this.ports.onError?.(e);
      const r = this.records.get(id);
      if (r.status === "running") {
        const unknown = this.records
          .attempts(id)
          .some(
            (a) =>
              ["started", "uncertain"].includes(a.status) && !a.acknowledgedAt,
          );
        this.records.patch(id, {
          status:
            unknown ||
            e instanceof UncertainError ||
            (e instanceof AppError && e.code === "ACK_REQUIRED")
              ? "uncertain"
              : e instanceof AppError && e.code === "BUDGET_EXHAUSTED"
                ? "budget_exhausted"
                : e instanceof AppError && e.code === "REVISION_CONFLICT"
                  ? "stale"
                  : r.deadline && Date.now() >= r.deadline
                    ? "budget_exhausted"
                    : this.stopping
                      ? "paused"
                      : "attention",
          message:
            e instanceof AppError
              ? e.message
              : "整片步骤中断，已完成结果保留。",
        });
      }
      await this.pauseChildren(id, false);
      if (r.deadline && Date.now() >= r.deadline)
        for (const child of this.records.children(id)) {
          if (child.kind === "job") {
            const j = this.store.job(child.childId);
            if (["queued", "running"].includes(j.status))
              this.jobs.cancel(j.id);
          }
        }
    }
  }
  detail(id: string) {
    let r = this.records.get(id);
    if (
      r.exportJobId &&
      this.store.job(r.exportJobId).status === "completed" &&
      r.status === "ready_for_review"
    )
      r = this.records.patch(id, {
        status: "completed",
        message: "当前确认版本已正式导出。",
      });
    const exportJob = r.exportJobId ? this.store.job(r.exportJobId) : undefined;
    if (
      exportJob &&
      ["failed", "interrupted", "cancelled", "stale"].includes(
        exportJob.status,
      ) &&
      r.status === "ready_for_review"
    ) {
      const message = `正式导出未完成：${exportJob.message}。可在确认版本仍有效时重试。`;
      if (r.message !== message) r = this.records.patch(id, { message });
    }
    return {
      run: r,
      exportJob,
      attempts: this.records.attempts(id),
      events: this.records.history(id),
      planner: r.plannerId ? this.director.records.get(r.plannerId) : undefined,
      speechJob: this.records.children(id).filter(c=>c.kind === 'job').map(c=>this.store.job(c.childId)).filter(j=>j.kind === 'speech').at(-1),
    };
  }
  async stop() {
    this.stopping = true;
    const active = this.active;
    if (active) {
      await this.pause(active.id);
      await active.done;
    }
  }
}
