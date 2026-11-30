import { setTimeout as delay } from "node:timers/promises";
import type { Store } from "../store.js";
import { VisualRepository } from "./repository.js";
import { digest } from "./fingerprint.js";
import { prepareImages } from "./images.js";
import type { FilmKit, VisualProgram } from "../../shared/visuals.js";
import type { Project } from "../../shared/schema.js";
import type { SandboxInput, WorkflowRun } from "../../shared/sandbox.js";
import type { SandboxService } from "../sandbox/service.js";
import { runtimeConfig } from "../sandbox/config.js";
import { AppError } from "../errors.js";
import { subtitles } from "../../shared/domain.js";
import { sceneSamples, SAMPLE_RATE } from "../../shared/audio-clock.js";
import { programAnimations } from "./animation.js";
import { assertNoKnownQualityErrors } from "../quality/gate.js";
export class VisualRenderer {
  readonly repo: VisualRepository;
  private publishing = new Map<string, Promise<unknown>>();
  private checking = new Map<string, Promise<WorkflowRun>>();
  constructor(
    readonly store: Store,
    readonly sandbox: SandboxService,
    private runtime: typeof runtimeConfig = runtimeConfig,
  ) {
    this.repo = new VisualRepository(store);
    sandbox.events.on("run", (run: WorkflowRun) => {
      if (run.kind !== "sandbox-preview" || !run.input.programId) return;
      if (run.status === "completed")
        void this.publishCheck(run.input.programId, run).catch(() => {});
      else if (
        ["failed", "cancelled", "interrupted", "stale"].includes(run.status)
      )
        this.repo.failed(run.input.programId, run.message);
    });
  }
  async input(
    program: VisualProgram,
    times: number[],
    p = this.store.project(program.projectId),
    width: 960 | 1920 = 960,
    captions = false,
  ): Promise<SandboxInput> {
    const kit = this.repo.kit(program.filmKitId, program.projectId);
    const scene = p.scenes.find((s) => s.id === program.sceneId);
    if (!scene) throw new AppError(404, "分镜不存在。");
    const duration = sceneSamples(scene) / SAMPLE_RATE;
    if (times.some((t) => t < 0 || t > duration))
      throw new AppError(400, "采样时间超出本页时长。");
    return {
      projectId: p.id,
      sceneId: scene.id,
      programId: program.id,
      filmKitId: kit.id,
      source: program.source,
      seed: 17,
      times,
      data: program.data,
      render: {
        width,
        height: width === 960 ? 540 : 1080,
        style: kit.style,
        actions: programAnimations(p, program),
        components: kit.components
          .filter((c) => program.components.includes(c.name))
          .map(({ hash, ...c }) => c),
        images: await prepareImages(this.store, p.id, program.assetIds),
        captions: captions
          ? subtitles([scene]).map((c) => ({
              text: c.text,
              start: c.start,
              end: c.end,
            }))
          : undefined,
      },
    };
  }
  async check(id: string, times = [0], onCreated?: (run: WorkflowRun) => void) {
    const program = this.repo.program(id);
    const input = await this.input(program, times);
    const config = await this.runtime();
    const existing = this.sandbox.records
      .list()
      .find(
        (r) =>
          r.input.programId === id &&
          r.runtimeId === config.imageId &&
          ["queued", "running", "completed"].includes(r.status) &&
          digest(r.input) === digest(input),
      );
    if (existing) {
      onCreated?.(existing);
      return existing;
    }
    const key = digest({ input, runtimeId: config.imageId });
    const inFlight = this.checking.get(key);
    if (inFlight) {
      const run = await inFlight;
      onCreated?.(run);
      return run;
    }
    const pending = this.sandbox.create(input, onCreated);
    this.checking.set(key, pending);
    try {
      return await pending;
    } finally {
      this.checking.delete(key);
    }
  }
  async kitCheck(id: string, onCreated?: (run: WorkflowRun) => void) {
    const kit = this.repo.kit(id);
    const source = `export function render(d,t){d.clear();d.text(${JSON.stringify(kit.label)},120,130,{size:56,weight:700});${kit.components.map((c, i) => `d.group({x:${120 + (i % 3) * 580},y:${220 + Math.floor(i / 3) * 180},scale:0.35},()=>d.component(${JSON.stringify(c.name)},${JSON.stringify(c.sample)}));`).join("")}}`;
    return this.sandbox.create(
      {
        source,
        times: [0, 1],
        seed: 17,
        projectId: kit.projectId,
        filmKitId: kit.id,
        data: {},
        render: {
          width: 960,
          height: 540,
          style: kit.style,
          components: kit.components.map(({ hash, ...c }) => c),
          images: [],
        },
      },
      onCreated,
    );
  }
  async wait(runId: string, signal: AbortSignal) {
    const until = Date.now() + 180000;
    while (true) {
      signal.throwIfAborted();
      const run = this.sandbox.records.get(runId);
      if (run.status === "completed") return run;
      if (!["queued", "running"].includes(run.status))
        throw new AppError(
          422,
          run.message,
          run.errorCode ?? "VISUAL_CHECK_FAILED",
        );
      if (Date.now() > until)
        throw new AppError(
          408,
          "画面仍在检查，可稍后查询原任务。",
          "LOCAL_WAIT_TIMEOUT",
        );
      await delay(200, undefined, { signal });
    }
  }
  async publishCheck(programId: string, run: WorkflowRun) {
    if (run.status !== "completed")
      throw new AppError(409, "画面检查尚未完成。");
    const existing = this.repo.program(programId);
    if (
      existing.reportRunId === run.id &&
      ["checked", "accepted"].includes(existing.status)
    )
      return existing;
    let pending = this.publishing.get(run.id);
    if (!pending) {
      pending = this.repo
        .checked(programId, run.id, run.runtimeId)
        .catch((e) => {
          this.repo.failed(
            programId,
            e instanceof AppError ? e.message : "检查结果未能保存。",
          );
          throw e;
        })
        .finally(() => this.publishing.delete(run.id));
      this.publishing.set(run.id, pending);
    }
    await pending;
    return this.repo.program(programId);
  }
  async stop() {
    await Promise.allSettled([...this.publishing.values()]);
  }
  signature(p: Project) {
    const visuals = this.repo.project(p.id);
    if (visuals.scenes.some((s) => !s.accepted || !s.current))
      throw new AppError(
        409,
        "有页面尚未接纳或依赖已变化，请先重新检查画面。",
        "VISUAL_STALE",
      );
    const programs = visuals.scenes.map((s) => s.accepted!);
    for (const program of programs) assertNoKnownQualityErrors(this.store, program.id);
    return {
      programs,
      signature: digest(
        programs.map((p) => ({
          id: p.id,
          sourceHash: p.sourceHash,
          dependencies: p.dependencies,
        })),
      ),
    };
  }
}
