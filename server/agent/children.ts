import { setTimeout as delay } from "node:timers/promises";
import type { DirectorRecords } from "./records.js";
import type { JobRunner } from "../jobs.js";
import type { SandboxService } from "../sandbox/service.js";
import type { DirectorRun, ToolCall } from "../../shared/director.js";
import { AppError } from "../errors.js";
import { parseTool } from "./operations.js";
import { toolSchemas } from "./tools.js";
import { checkSpokenDuration } from "./timing.js";
import { hash } from "./config.js";
import { DirectorVisualTools } from "./visual-tools.js";
import type { VisualRenderer } from "../visuals/render.js";
import { assertProductionActive } from '../production/budget.js';
import { ProductionRecords } from '../production/records.js';
import { ownedSpeechJob, speechJobFailure } from '../production/speech.js';

export type ChildPorts = {
  jobs?: JobRunner;
  sandbox?: SandboxService;
  visuals?: VisualRenderer;
};
export class DirectorChildren {
  constructor(
    private records: DirectorRecords,
    private ports: ChildPorts,
  ) {}
  check(id: string, signal: AbortSignal) {
    assertProductionActive(this.records.store,id);
    signal.throwIfAborted();
    const r = this.records.get(id);
    if (r.status !== "running")
      throw new AppError(409, "运行已暂停。", "PAUSED");
    return r;
  }
  async speech(id: string, signal: AbortSignal) {
    let r = this.check(id, signal);
    if (r.phase !== "visuals") return;
    const store = this.records.store;
    const p = store.project(r.projectId);
    if (!r.speechJobId && p.scenes.every((s) => s.audio) && (p.speech.mode === 'local' || !r.pipeline || r.pipeline.mode === 'page')) {
      checkSpokenDuration(
        this.records,
        r,
        p,
        `existing:${hash(p.scenes.map((s) => s.audio!.hash))}`,
      );
      return;
    }
    if (p.speech.mode !== "local" && !r.pipeline)
      throw new AppError(
        400,
        "请使用 AI 导演整片入口，在统一预算中授权云端配音。",
        "LOCAL_SPEECH_REQUIRED",
      );
    if (!this.ports.jobs) throw new AppError(503, "本地配音调度器不可用。");
    if (!r.speechJobId) {
      this.records.transaction(() => {
        r = this.check(id, signal);
        const job = r.pipeline ? ownedSpeechJob(new ProductionRecords(store),r.pipeline.parentId,p) : store.enqueue(r.projectId, r.projectRevision, "speech", {});
        r = this.records.save({
          ...r,
          speechJobId: job.id,
          message: p.speech.mode === 'cloud' ? '正在制作云端配音，计入整片授权。' : "正在制作 Windows 本地配音。",
        });
        this.records.event(
          id,
          "speech",
          "已安排逐句配音，恢复时查询同一任务并复用已完成音频。",
        );
      });
      this.ports.jobs.kick();
    }
    const deadline = Date.now() + 600000;
    while (true) {
      r = this.check(id, signal);
      const job = store.job(r.speechJobId!);
      if (job.status === "completed") {
        const current = store.project(r.projectId);
        if (current.revision !== job.result?.revision)
          throw new AppError(
            409,
            "配音之后项目又有新编辑。",
            "REVISION_CONFLICT",
          );
        if (r.projectRevision !== current.revision) {
          r = this.records.save({
            ...r,
            projectRevision: current.revision,
            message: "配音完成，开始逐页绘图。",
          });
          this.records.event(
            id,
            "speech_complete",
            "配音已完成，使用实测音频时间绘图。",
          );
        }
        checkSpokenDuration(this.records, r, current, job.id);
        return;
      }
      if (!["queued", "running"].includes(job.status))
        speechJobFailure(job);
      if (Date.now() > deadline)
        throw new AppError(
          408,
          "本地配音仍在处理，请稍后继续查询同一任务。",
          "LOCAL_WAIT_TIMEOUT",
        );
      await delay(200, undefined, { signal });
    }
  }
  async preview(id: string, call: ToolCall, signal: AbortSignal) {
    return new DirectorVisualTools(this.records, this.ports.visuals).preview(
      id,
      call,
      signal,
    );
  }
  async kit(id: string, call: ToolCall, signal: AbortSignal) {
    return new DirectorVisualTools(this.records, this.ports.visuals).kit(
      id,
      call,
      signal,
    );
  }
  cancel(r: DirectorRun) {
    new DirectorVisualTools(this.records, this.ports.visuals).cancel(r);
    if (r.speechJobId && this.ports.jobs) {
      const j = this.records.store.job(r.speechJobId);
      if (["queued", "running"].includes(j.status))
        this.ports.jobs.cancel(j.id);
    }
    for (const p of r.programs)
      if (p.sandboxId && this.ports.sandbox) {
        const child = this.ports.sandbox.records.get(p.sandboxId);
        if (["queued", "running"].includes(child.status))
          this.ports.sandbox.cancel(child.id);
      }
  }
}
