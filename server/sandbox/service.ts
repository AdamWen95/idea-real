import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import type { Store } from "../store.js";
import { Workflows } from "../workflows.js";
import {
  SandboxRequest,
  type WorkflowRun,
  type RunArtifact,
} from "../../shared/sandbox.js";
import { cueTrack } from "../cues.js";
import { AppError, assertActive } from "../errors.js";
import { fingerprint } from "./hash.js";
import { runtimeConfig, DEFAULT_LIMITS } from "./config.js";
import { executeSandbox } from "./execute.js";
import { docker, inspect, removeOwned } from "./docker.js";
import { sceneHash, localCues } from "../visuals/fingerprint.js";
import type { FrameRange } from "./video-protocol.js";
import { nextRender } from './scheduling.js';
export class SandboxService {
  readonly records: Workflows;
  readonly owner: string;
  readonly events = new EventEmitter();
  private active = new Map<string,{controller:AbortController;kind:string}>();
  private benchmarking = false;
  previewConcurrency = 1;
  private stopping = false;
  private recoveryError = "";
  private ready = false;
  private videoSinks = new Map<
    string,
    {
      sink: (bytes: Buffer, index: number, time: number) => Promise<void>;
      resolve: (run: WorkflowRun) => void;
      reject: (error: Error) => void;
    }
  >();
  constructor(
    readonly store: Store,
    private readonly engines: {
      execute?: typeof executeSandbox;
      runtime?: typeof runtimeConfig;
    } = {},
  ) {
    this.records = new Workflows(store);
    this.owner = fingerprint(store.root.toLowerCase()).slice(0, 24);
  }
  async status() {
    try {
      if (!this.ready || this.recoveryError)
        throw new AppError(
          503,
          this.recoveryError || "隔离运行时正在恢复，请稍后重试。",
        );
      const c = await (this.engines.runtime ?? runtimeConfig)();
      const result = await docker([
        "--context",
        c.context,
        "image",
        "inspect",
        c.imageId,
        "--format",
        "{{.Id}}",
      ]);
      if (result.code) throw new Error();
      return {
        available: true,
        imageId: c.imageId,
        sdkVersion: c.sdkVersion,
        limits: DEFAULT_LIMITS,
      };
    } catch (e) {
      return {
        available: false,
        message:
          e instanceof AppError
            ? e.message
            : "Docker 尚不可访问或隔离镜像不存在。",
        limits: DEFAULT_LIMITS,
      };
    }
  }
  async create(
    value: unknown,
    onCreated?: (run: WorkflowRun) => void,
    frameRange?: FrameRange,
  ) {
    if (this.stopping || !this.ready || this.recoveryError || this.benchmarking)
      throw new AppError(
        503,
        this.recoveryError || "隔离运行时尚未完成启动恢复。",
      );
    const input = SandboxRequest.parse(value);
    const config = await (this.engines.runtime ?? runtimeConfig)();
    this.previewConcurrency=this.store.setting<{runtimeId:string;passed:boolean}>('sandbox.parallel')?.runtimeId===config.imageId&&this.store.setting<{passed:boolean}>('sandbox.parallel')?.passed?2:1;
    const p = input.projectId ? this.store.project(input.projectId) : undefined;
    if (p && input.sceneId && !p.scenes.some((s) => s.id === input.sceneId))
      throw new AppError(404, "分镜不属于该项目");
    const cues =
      p && input.sceneId
        ? input.programId
          ? localCues(p, input.sceneId)
          : cueTrack(p).filter((c) => c.sceneId === input.sceneId)
        : [];
    if (p && input.sceneId && !input.programId && !cues.length)
      throw new AppError(400, "所选分镜还没有实测音频，请先制作配音。");
    const inputHash = fingerprint({
      input,
      cues,
      projectRevision:
        input.programId || input.filmKitId ? undefined : p?.revision,
      sceneHash:
        p && input.programId
          ? sceneHash(p.scenes.find((s) => s.id === input.sceneId)!)
          : undefined,
      runtimeId: config.imageId,
      policy: config.seccompHash,
    });
    const run = this.records.create(
      {
        kind: frameRange ? "sandbox-video" : "sandbox-preview",
        frameRange,
        projectId: p?.id,
        projectRevision: p?.revision,
        sceneHash:
          p && input.programId
            ? sceneHash(p.scenes.find((s) => s.id === input.sceneId)!)
            : undefined,
        inputHash,
        runtimeId: config.imageId,
        input,
        cues,
        limits: frameRange
          ? {
              ...DEFAULT_LIMITS,
              wallMs: 900000,
              outputBytes: 2 * 1024 * 1024 * 1024,
            }
          : { ...DEFAULT_LIMITS },
      },
      onCreated,
    );
    this.events.emit("run", run);
    this.kick();
    return run;
  }
  async video(
    value: unknown,
    range: FrameRange,
    sink: (bytes: Buffer, index: number, time: number) => Promise<void>,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    let runId = "";
    let resolve!: (r: WorkflowRun) => void, reject!: (e: Error) => void;
    const completion = new Promise<WorkflowRun>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    void completion.catch(() => {});
    const cancel = () => {
      if (runId) {
        const r = this.records.get(runId);
        if (["queued", "running"].includes(r.status)) this.cancel(runId);
      }
    };
    try {
      const run = await this.create(
        value,
        (r) => {
          runId = r.id;
          this.videoSinks.set(r.id, { sink, resolve, reject });
        },
        range,
      );
      runId = run.id;
      signal.addEventListener("abort", cancel, { once: true });
      if (signal.aborted) cancel();
      return await completion;
    } catch (e) {
      if (runId) this.videoSinks.delete(runId);
      throw e;
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }
  cancel(id: string) {
    const r = this.records.get(id);
    if (!["queued", "running"].includes(r.status))
      throw new AppError(409, "任务已经结束");
    if (this.active.has(id)) this.active.get(id)!.controller.abort();
    else {
      const next = this.records.transition(id, "queued", "cancelled", {
        message: "已取消",
      });
      this.records.step(id, "cancel", "cancelled", "排队任务已取消");
      if (next) this.events.emit("run", next);
      this.videoSinks
        .get(id)
        ?.reject(new AppError(409, "视频渲染已取消。", "CANCELLED"));
      this.videoSinks.delete(id);
    }
    return this.records.get(id);
  }
  async recover() {
    this.ready = false;
    this.records.recover();
    if (!this.records.list().length) {
      this.ready = true;
      return;
    }
    try {
      const config = await (this.engines.runtime ?? runtimeConfig)();
      const uncertain = this.records
        .list()
        .filter((r) => r.errorCode === "CONTAINER_CREATE_UNCERTAIN");
      for (const r of uncertain) {
        const info = await inspect(config.context, `ideareel-sandbox-${r.id}`);
        if (!info) throw Error("Creation outcome still unknown");
        await removeOwned(config.context, info.Id, this.owner, r.id);
        this.records.clearCleanup(r.id);
      }
      const list = await docker([
        "--context",
        config.context,
        "ps",
        "--all",
        "--filter",
        "label=cn.ideareel.sandbox=1",
        "--filter",
        `label=cn.ideareel.workspace=${this.owner}`,
        "--format",
        "{{.ID}}",
      ]);
      if (list.code) throw Error("Docker unavailable");
      for (const id of list.stdout.trim().split("\n").filter(Boolean)) {
        const info = await inspect(config.context, id);
        const runId = info?.Config?.Labels?.["cn.ideareel.run"];
        this.records.get(runId);
        await removeOwned(config.context, id, this.owner, runId);
      }
      this.recoveryError = "";
      this.ready = true;
    } catch {
      this.recoveryError =
        "旧预览容器清理未确认。请确认 Docker 可用、运行时已构建，然后重启工作台。";
      throw new AppError(503, this.recoveryError, "CLEANUP_PENDING");
    }
  }
  kick() {
    if (this.stopping || !this.ready || this.recoveryError || this.benchmarking)
      return;
    while(true){const run=nextRender(this.records.list().reverse().filter(r=>r.status==='queued'),[...this.active.values()],this.previewConcurrency);if(!run)break;void this.execute(run);}
  }
  async benchmark<T>(work:()=>Promise<T>):Promise<T>{if(this.benchmarking||this.active.size||this.records.list().some(r=>r.status==='queued'))throw new AppError(409,'请等待渲染队列空闲后检测资源。');this.benchmarking=true;try{return await work();}finally{this.benchmarking=false;this.kick();}}
  async stop() {
    this.stopping = true;
    for (const id of this.videoSinks.keys())
      if (this.records.get(id).status === "queued") this.cancel(id);
    for(const a of this.active.values())a.controller.abort();
    if (this.active.size)
      await new Promise<void>((resolve) => this.events.once("idle", resolve));
  }
  private async execute(run: WorkflowRun) {
    const controller = new AbortController();
    this.active.set(run.id,{controller,kind:run.kind});
    try {
      if (
        !this.records.transition(run.id, "queued", "running", {
          message: "准备隔离输入快照",
        })
      )
        return;
      this.records.step(
        run.id,
        "snapshot",
        "running",
        "输入以有界 JSON 传入容器，不挂载宿主目录。",
      );
      const folder = join(this.store.root, "sandbox", run.id);
      await mkdir(folder, { recursive: true });
      await writeFile(
        join(folder, "input.json"),
        JSON.stringify(
          {
            input: run.input,
            cues: run.cues,
            inputHash: run.inputHash,
            runtimeId: run.runtimeId,
          },
          null,
          2,
        ),
        { flag: "wx" },
      );
      const config = await (this.engines.runtime ?? runtimeConfig)();
      if (config.imageId !== run.runtimeId)
        throw new AppError(
          409,
          "运行时已更新，请重新发起预览。",
          "RUNTIME_CHANGED",
        );
      this.records.step(
        run.id,
        "render",
        "running",
        "容器内绘图并核对逆序跳转结果",
      );
      const result = await (this.engines.execute ?? executeSandbox)(
        config,
        run.input,
        run.cues,
        {
          owner: this.owner,
          runId: run.id,
          signal: controller.signal,
          progress: (value) => {
            if (run.frameRange) return;
            const r = this.records.transition(run.id, "running", "running", {
              progress: value,
              message: "正在隔离绘图和验证帧一致性",
            });
            if (r) this.events.emit("run", r);
          },
          range: run.frameRange,
          sink: this.videoSinks.get(run.id)?.sink,
          limits: run.limits,
        },
      );
      assertActive(controller.signal);
      if (run.projectId && this.outdated(run))
        throw new AppError(
          409,
          "项目已编辑，旧预览不会替换当前内容。",
          "REVISION_CONFLICT",
        );
      const artifacts: RunArtifact[] = [];
      for (const frame of result.frames) {
        const name = `frame-${String(frame.index).padStart(2, "0")}.png`;
        await writeFile(join(folder, name), frame.png, { flag: "wx" });
        artifacts.push({
          id: randomUUID(),
          runId: run.id,
          name,
          kind: "frame",
          sha256: frame.sha256,
          bytes: frame.png.length,
          time: frame.time,
          width: run.input.render?.width ?? 960,
          height: run.input.render?.height ?? 540,
        });
      }
      const report = {
        schemaVersion: 1,
        runId: run.id,
        inputHash: run.inputHash,
        imageId: run.runtimeId,
        security: result.security,
        isolation: result.isolation,
        determinism: run.frameRange
          ? "sampled-fresh-context-and-reverse-verified"
          : "fresh-context-and-reverse-verified",
        sampleTimes: run.frameRange
          ? [
              ...new Set([
                run.frameRange.from,
                run.frameRange.from +
                  Math.floor((run.frameRange.count - 1) / 2) / 30,
                run.frameRange.from + (run.frameRange.count - 1) / 30,
              ]),
            ]
          : run.input.times,
        metrics: result.metrics,
        scope: "运行与帧校验；不是视觉内容质检",
      };
      const bytes = Buffer.from(JSON.stringify(report, null, 2));
      await writeFile(join(folder, "report.json"), bytes, { flag: "wx" });
      artifacts.push({
        id: randomUUID(),
        runId: run.id,
        name: "report.json",
        kind: "report",
        sha256: createHash("sha256").update(bytes).digest("hex"),
        bytes: bytes.length,
      });
      assertActive(controller.signal);
      this.store.db.exec("BEGIN IMMEDIATE");
      try {
        if (run.projectId && this.outdated(run))
          throw new AppError(409, "项目版本已更新", "REVISION_CONFLICT");
        for (const a of artifacts) this.records.addArtifact(a);
        this.records.transition(run.id, "running", "completed", {
          progress: 100,
          message: "隔离预览完成，帧一致性检查通过",
        });
        this.records.step(run.id, "publish", "completed", "产物已校验并保存");
        this.store.db.exec("COMMIT");
      } catch (e) {
        this.store.db.exec("ROLLBACK");
        throw e;
      }
    } catch (e) {
      if (
        e instanceof AppError &&
        [
          "CONTAINER_CLEANUP",
          "CONTAINER_INSPECT",
          "CONTAINER_CREATE_UNCERTAIN",
          "CONTAINER_OWNERSHIP",
          "DOCKER_TIMEOUT",
        ].includes(e.code)
      ) {
        this.ready = false;
        this.recoveryError =
          "隔离容器清理或创建结果未确认，已暂停后续预览；请检查 Docker 后重启工作台。";
      }
      const status = controller.signal.aborted
        ? "cancelled"
        : e instanceof AppError && e.code === "REVISION_CONFLICT"
          ? "stale"
          : "failed";
      const message =
        e instanceof AppError
          ? e.message
          : "隔离预览失败，输入与已有项目保持不变。";
      const from=this.records.get(run.id).status;
      if(from==='queued'||from==='running')this.records.transition(run.id, from, status, {
        message,
        errorCode: e instanceof AppError ? e.code : "SANDBOX_FAILED",
      });
      this.records.step(run.id, "finish", status, message);
    } finally {
      const final = this.records.get(run.id);
      const video = this.videoSinks.get(run.id);
      if (video) {
        if (final.status === "completed") video.resolve(final);
        else
          video.reject(
            new AppError(
              422,
              final.message,
              final.errorCode ?? "SANDBOX_EXECUTION",
            ),
          );
        this.videoSinks.delete(run.id);
      }
      this.events.emit("run", final);
      this.active.delete(run.id);
      if(!this.active.size)this.events.emit("idle");
      queueMicrotask(()=>this.kick());
    }
  }
  async artifact(runId: string, id: string) {
    const run = this.records.get(runId);
    if (run.status !== "completed")
      throw new AppError(404, "该预览没有可发布产物");
    const a = this.records.artifacts(runId).find((a) => a.id === id);
    if (!a || !/^(frame-\d{2}\.png|report\.json)$/.test(a.name))
      throw new AppError(404, "产物不存在");
    const bytes = await readFile(
      join(this.store.root, "sandbox", runId, a.name),
    );
    if (
      bytes.length !== a.bytes ||
      createHash("sha256").update(bytes).digest("hex") !== a.sha256
    )
      throw new AppError(409, "产物摘要已变化，请重新预览。");
    return { artifact: a, bytes };
  }
  private outdated(run: WorkflowRun) {
    if (!run.projectId) return false;
    const p = this.store.project(run.projectId);
    if (run.sceneHash) {
      const s = p.scenes.find((s) => s.id === run.input.sceneId);
      return !s || sceneHash(s) !== run.sceneHash;
    }
    if (run.input.filmKitId && !run.input.sceneId) return false;
    return p.revision !== run.projectRevision;
  }
}
