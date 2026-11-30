import { EventEmitter } from "node:events";
import type { Store } from "./store.js";
import type { Job } from "../shared/schema.js";
import { AppError, UncertainError } from "./errors.js";
import { makeSpeech } from "./speech.js";
import { direct } from "./director.js";
import { exportMovie } from "./exports.js";
import type { VisualRenderer } from "./visuals/render.js";
import { renderMovie } from "./visuals/movie.js";
export class JobRunner {
  readonly events = new EventEmitter();
  private active?: { job: Job; abort: AbortController };
  private stopped = false;
  visuals?: VisualRenderer;
  constructor(readonly store: Store, private ports: {speech?: typeof makeSpeech} = {}) {}
  notify(job: Job) {
    this.store.saveJob(job);
    this.events.emit("job", job);
  }
  cancel(id: string) {
    const job = this.store.job(id);
    if (!["running", "queued"].includes(job.status))
      throw new AppError(409, "任务已结束。");
    if (this.active?.job.id === id) this.active.abort.abort();
    else {
      job.status = "cancelled";
      job.message = "已取消";
      this.notify(job);
    }
    return this.store.job(id);
  }
  kick() {
    if (this.active || this.stopped) return;
    const j = this.store
      .jobs()
      .reverse()
      .find((x) => x.status === "queued");
    if (j) void this.execute(j);
  }
  async stop() {
    this.stopped = true;
    this.active?.abort.abort();
    if (this.active)
      await new Promise<void>((r) => this.events.once("idle", r));
  }
  private async execute(job: Job) {
    const abort = new AbortController();
    this.active = { job, abort };
    job.status = "running";
    job.message = "开始处理";
    this.notify(job);
    const progress = (value: number, message: string) => {
      if (abort.signal.aborted) return;
      job.progress = value;
      job.message = message;
      this.notify(job);
    };
    const ctx = { store: this.store, job, signal: abort.signal, progress };
    try {
      const p = this.store.project(job.projectId);
      if (p.revision !== job.revision)
        throw new AppError(
          409,
          "任务版本已过期，请重新发起。",
          "REVISION_CONFLICT",
        );
      if (
        ["narration", "speech", "export", "preview"].includes(job.kind) &&
        !p.approved
      )
        throw new AppError(400, "请先确认当前分镜。");
      if (job.kind === "export" || job.kind === "preview") {
        job.result = await exportMovie(
          ctx,
          p,
          this.visuals,
          job.kind === "preview",
        );
      } else if (job.kind === "scene-preview") {
        if (!this.visuals) throw new AppError(503, "隔离画面服务未就绪。");
        job.result = await renderMovie(
          ctx,
          p,
          this.visuals,
          true,
          String(job.payload.programId),
        );
      } else {
        const updated =
          job.kind === "speech"
            ? await (this.ports.speech ?? makeSpeech)(ctx, p)
            : await direct(ctx, p);
        job.result = { revision: updated.revision };
      }
      job.status = "completed";
      job.progress = 100;
      job.message = job.kind === "export" ? "视频导出完成" : "制作完成";
    } catch (e) {
      job.errorCode = e instanceof AppError ? e.code : 'LOCAL_STEP_FAILED';
      job.status =
        e instanceof UncertainError
          ? "uncertain"
          : abort.signal.aborted
            ? "cancelled"
            : e instanceof AppError && e.code === "REVISION_CONFLICT"
              ? "stale"
              : "failed";
      job.error =
        e instanceof AppError
          ? e.message
          : "处理失败，原项目已保留。请检查文件权限、运行环境后重试。";
      job.message = job.error;
    } finally {
      this.notify(job);
      this.active = undefined;
      this.events.emit("idle");
      this.kick();
    }
  }
}
