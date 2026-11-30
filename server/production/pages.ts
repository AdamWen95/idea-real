import type { ProductionRun, ProductionPage } from "../../shared/production.js";
import type { DirectorService } from "../agent/service.js";
import type { QualityService } from "../quality/service.js";
import type { VisualRenderer } from "../visuals/render.js";
import type { ProductionRecords } from "./records.js";
import { AppError } from "../errors.js";
import { cachedQuality, qualityKey, saveQualityCache } from "./cache.js";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { transaction } from "../visuals/initialize.js";
import { sceneHash } from "../visuals/fingerprint.js";
import {
  canResumeChildren,
  resumeDirector,
  resumeQuality,
  remainingPageRepairs,
} from "./recovery.js";
export class ProductionPages {
  constructor(
    readonly records: ProductionRecords,
    readonly director: DirectorService,
    readonly quality: QualityService,
    readonly renderer: VisualRenderer,
  ) {}
  update(id: string, sceneId: string, fields: Partial<ProductionPage>) {
    const r = this.records.get(id);
    return this.records.patch(id, {
      pages: r.pages.map((p) =>
        p.sceneId === sceneId ? { ...p, ...fields } : p,
      ),
    });
  }
  async wait(
    id: string,
    childId: string,
    kind: "director" | "quality",
    signal: AbortSignal,
  ) {
    while (true) {
      signal.throwIfAborted();
      const parent = canResumeChildren(this.records, id);
      if (parent.status !== "running")
        throw new AppError(409, "整片任务已暂停。", "PRODUCTION_STOPPED");
      const child =
        kind === "director"
          ? this.director.records.get(childId)
          : this.quality.records.get(childId);
      if (child.status !== "running") return child;
      await delay(200, undefined, { signal });
    }
  }
  async work(id: string, sceneId: string, signal: AbortSignal) {
    let r = this.records.get(id),
      page = r.pages.find((p) => p.sceneId === sceneId)!;
    if (["ready", "reused"].includes(page.status)) return;
    const current = () => {
      signal.throwIfAborted();
      const r = this.records.get(id);
      if (this.records.store.project(r.projectId).revision !== r.revision)
        throw new AppError(409, "项目版本已变化。", "REVISION_CONFLICT");
      if (r.deadline && Date.now() >= r.deadline)
        throw new AppError(409, "整片时间额度已用完。", "BUDGET_EXHAUSTED");
      return r;
    };
    r = current();
    let state = this.renderer.repo
      .project(r.projectId)
      .scenes.find((s) => s.head.sceneId === sceneId)!;
    const force = r.sceneIds?.includes(sceneId),
      scene = this.records.store
        .project(r.projectId)
        .scenes.find((s) => s.id === sceneId)!,
      needAuthor =
        force ||
        (!state.current && state.head.draftId === state.head.acceptedId) ||
        (!r.fromApproved && state.draft.kind === "preset") ||
        state.draft.sceneHash !== sceneHash(scene);
    if (needAuthor && !page.directorId) {
      transaction(this.records.store.db, () => {
        const child = this.director.create(
          r.projectId,
          {
            requestId: randomUUID(),
            revision: r.revision,
            brief: {
              ...r.brief,
              constraints: r.brief.constraints + "\n" + r.instruction,
            },
            budget: { maxCalls: 8, maxOutputTokens: r.budget.maxOutputTokens },
            fromApproved: true,
            visualSceneIds: [sceneId],
          },
          { parentId: id, mode: "page" },
        );
        this.records.link(id, child.id, "director");
        this.update(id, sceneId, { directorId: child.id, status: "authoring" });
      });
    }
    page = this.records.get(id).pages.find((p) => p.sceneId === sceneId)!;
    if (page.directorId) {
      let child = this.director.records.get(page.directorId);
      if (child.status !== "completed") {
        this.update(id, sceneId, {
          status: "authoring",
          message: "正在制作当前页画面。",
        });
        await resumeDirector(this.records, this.director, id, child.id);
        child = (await this.wait(
          id,
          child.id,
          "director",
          signal,
        )) as typeof child;
        if (child.status !== "completed")
          throw new AppError(
            409,
            child.message,
            child.status === "uncertain"
              ? "ACK_REQUIRED"
              : child.status === "budget_exhausted"
                ? "BUDGET_EXHAUSTED"
                : "PAGE_ATTENTION",
          );
      }
    }
    r = current();
    state = this.renderer.repo
      .project(r.projectId)
      .scenes.find((s) => s.head.sceneId === sceneId)!;
    let program = state.draft,
      key = qualityKey(this.records.store, program, r.runtimeId!, r.vision),
      cached = await cachedQuality(this.renderer, key);
    if (cached) {
      current();
      if (state.head.acceptedId !== program.id)
        this.renderer.repo.accept(
          r.projectId,
          sceneId,
          state.head.version,
          program.id,
        );
      this.update(id, sceneId, {
        status: "reused",
        programId: program.id,
        qualityId: cached.run.id,
        reportId: cached.report.id,
        cacheKey: key,
        message: "复用相同依赖的已检查页面。",
      });
      return;
    }
    page = this.records.get(id).pages.find((p) => p.sceneId === sceneId)!;
    if (!page.qualityId) {
      transaction(this.records.store.db, () => {
        const child = this.quality.create(
          r.projectId,
          {
            requestId: randomUUID(),
            revision: r.revision,
            programId: program.id,
            vision: r.vision,
            repair: true,
            maxRounds: remainingPageRepairs(this.records, id, sceneId),
            budget: {
              maxCalls: 5,
              maxOutputTokens: r.budget.maxOutputTokens,
              totalOutputTokens: r.budget.maxOutputTokens * 5,
              maxMinutes: 60,
              maxCost: null,
            },
          },
          id,
        );
        this.records.link(id, child.id, "quality");
        this.update(id, sceneId, {
          qualityId: child.id,
          programId: program.id,
          status: "checking",
        });
      });
    }
    page = this.records.get(id).pages.find((p) => p.sceneId === sceneId)!;
    let child = this.quality.records.get(page.qualityId!);
    this.update(id, sceneId, {
      status: "checking",
      message: "正在检查当前页画面。",
    });
    resumeQuality(this.records, this.quality, id, child.id);
    child = (await this.wait(id, child.id, "quality", signal)) as typeof child;
    current();
    const report = child.reports.at(-1);
    if (
      !["completed", "attention"].includes(child.status) ||
      !report ||
      report.programId !== child.currentProgramId ||
      !report.frames.length ||
      report.issues.some((i) => ["error", "judgment"].includes(i.severity)) ||
      (r.vision && report.vision !== "completed")
    )
      throw new AppError(
        409,
        child.message,
        child.status === "uncertain"
          ? "ACK_REQUIRED"
          : child.status === "budget_exhausted"
            ? "BUDGET_EXHAUSTED"
            : "PAGE_ATTENTION",
      );
    program = this.renderer.repo.program(child.currentProgramId, r.projectId);
    state = this.renderer.repo
      .project(r.projectId)
      .scenes.find((s) => s.head.sceneId === sceneId)!;
    if (state.head.draftId !== program.id)
      throw new AppError(409, "本页画面已变化。", "REVISION_CONFLICT");
    if (state.head.acceptedId !== program.id)
      this.renderer.repo.accept(
        r.projectId,
        sceneId,
        state.head.version,
        program.id,
      );
    key = qualityKey(this.records.store, program, r.runtimeId!, r.vision);
    saveQualityCache(this.records.store, key, program, child.id, report.id);
    this.update(id, sceneId, {
      status: "ready",
      programId: program.id,
      qualityId: child.id,
      reportId: report.id,
      cacheKey: key,
      message: report.issues.length
        ? "本页已检查，建议与不确定项保留至整片审阅。"
        : "本页质检通过。",
    });
  }
}
