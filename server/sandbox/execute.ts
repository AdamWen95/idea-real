import type { SandboxInput, CueTiming } from "../../shared/sandbox.js";
import { randomUUID } from "node:crypto";
import { AppError, assertActive } from "../errors.js";
import { DEFAULT_LIMITS, sandboxArgs, type RuntimeConfig } from "./config.js";
import { docker, inspect, removeOwned } from "./docker.js";
import { OutputProtocol, decodeFrame } from "./protocol.js";
import { VideoProtocol, type FrameRange } from "./video-protocol.js";
export async function executeSandbox(
  config: RuntimeConfig,
  input: SandboxInput,
  cues: CueTiming[],
  options: {
    owner: string;
    runId?: string;
    signal: AbortSignal;
    progress?: (value: number) => void;
    limits?: typeof DEFAULT_LIMITS;
    range?: FrameRange;
    sink?: (bytes: Buffer, index: number, time: number) => Promise<void>;
  },
) {
  const runId = options.runId ?? randomUUID(),
    name = `ideareel-sandbox-${runId}`,
    limits =
      options.limits ??
      (options.range
        ? {
            ...DEFAULT_LIMITS,
            wallMs: 900000,
            outputBytes: 2 * 1024 * 1024 * 1024,
          }
        : DEFAULT_LIMITS);
  if (
    options.range &&
    (!options.sink ||
      options.range.fps !== 30 ||
      !Number.isInteger(options.range.count) ||
      options.range.count < 1 ||
      options.range.count > 9000 ||
      options.range.from < 0 ||
      options.range.from + options.range.count / 30 > 300.001)
  )
    throw new AppError(400, "视频帧范围无效或缺少有界输出接收器。");
  const contextInfo = await docker(["context", "inspect", config.context]);
  if (
    contextInfo.code ||
    !JSON.parse(contextInfo.stdout)[0]?.Endpoints?.docker?.Host?.startsWith(
      "npipe://",
    )
  )
    throw new AppError(
      503,
      "隔离执行器只允许使用本机 Docker。",
      "DOCKER_CONTEXT",
    );
  assertActive(options.signal);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  let creationUnknown = false;
  let cleanup: Promise<void> | undefined;
  const remove = () =>
    (cleanup ??= removeOwned(config.context, name, options.owner, runId));
  const cancel = () => {
    void remove().catch(() => {});
  };
  try {
    let created;
    try {
      created = await docker(
        sandboxArgs(config, name, options.owner, runId, limits),
      );
    } catch (e) {
      if (e instanceof AppError && e.code === "DOCKER_TIMEOUT") {
        creationUnknown = true;
        throw new AppError(
          503,
          "容器创建结果不明，已暂停新预览；请核对 Docker 中的本任务容器。",
          "CONTAINER_CREATE_UNCERTAIN",
        );
      }
      throw e;
    }
    if (created.code)
      throw new AppError(
        503,
        "隔离容器无法创建，请检查镜像和 Docker 权限。",
        "CONTAINER_CREATE",
      );
    assertActive(options.signal);
    options.signal.addEventListener("abort", cancel, { once: true });
    const isolation = await inspect(config.context, name);
    if (
      !isolation ||
      isolation.HostConfig.NetworkMode !== "none" ||
      !isolation.HostConfig.ReadonlyRootfs ||
      isolation.Config.User !== "1000:1000" ||
      (isolation.Mounts ?? []).some(
        (m: { Type: string }) => m.Type === "bind",
      ) ||
      !isolation.HostConfig.CapDrop?.includes("ALL")
    )
      throw new AppError(
        500,
        "容器隔离配置不符合要求，已拒绝执行。",
        "ISOLATION_INVALID",
      );
    assertActive(options.signal);
    timer = setTimeout(() => {
      timedOut = true;
      cancel();
    }, limits.wallMs);
    const protocol = options.range
      ? new VideoProtocol(
          options.range,
          input.render ?? { width: 960, height: 540 },
          options.sink!,
          options.progress,
        )
      : new OutputProtocol(input.times, options.progress ?? (() => {}));
    const result = await docker(
      ["--context", config.context, "start", "--attach", "--interactive", name],
      {
        input: JSON.stringify({ ...input, cues, frameRange: options.range }),
        timeout: limits.wallMs + 15000,
        maxBytes: limits.outputBytes,
        onLine: (line) => protocol.accept(line),
      },
    );
    if (timedOut)
      throw new AppError(
        504,
        "隔离绘图超过时间上限，容器已终止。",
        "SANDBOX_TIMEOUT",
      );
    assertActive(options.signal);
    const state = await inspect(config.context, name);
    if (state?.State?.OOMKilled || protocol.oomKills > 0)
      throw new AppError(
        413,
        "隔离绘图超过内存上限，已停止。",
        "SANDBOX_MEMORY",
      );
    if (result.code || protocol.error || !protocol.complete) {
      const error =
        protocol.error ?? "隔离进程未完成；可能遇到资源限制或运行错误。";
      throw new AppError(
        422,
        error,
        error.startsWith("NON_DETERMINISTIC")
          ? "NON_DETERMINISTIC"
          : "SANDBOX_EXECUTION",
      );
    }
    const frames = [];
    for (const frame of protocol instanceof OutputProtocol
      ? protocol.frames
      : []) {
      assertActive(options.signal);
      frames.push(await decodeFrame(frame, input.times, input.render));
    }
    return {
      frames,
      metrics:
        protocol instanceof VideoProtocol
          ? protocol.metrics
          : frames.map((f) => f.metrics),
      security: protocol.security!,
      isolation: {
        network: isolation.HostConfig.NetworkMode,
        readonly: isolation.HostConfig.ReadonlyRootfs,
        user: isolation.Config.User,
        capDrop: isolation.HostConfig.CapDrop,
        securityOpt: isolation.HostConfig.SecurityOpt,
        memory: isolation.HostConfig.Memory,
        memorySwap: isolation.HostConfig.MemorySwap,
        nanoCpus: isolation.HostConfig.NanoCpus,
        pids: isolation.HostConfig.PidsLimit,
        mounts: isolation.Mounts,
      },
      imageId: config.imageId,
    };
  } finally {
    clearTimeout(timer);
    options.signal.removeEventListener("abort", cancel);
    try {
      await remove();
    } catch (e) {
      if (creationUnknown)
        throw new AppError(
          503,
          "容器创建及清理结果均未确认，已暂停新预览。",
          "CONTAINER_CREATE_UNCERTAIN",
        );
      throw e;
    }
  }
}
