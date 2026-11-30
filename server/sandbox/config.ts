import { runtimeHash as computeRuntimeHash } from "../../scripts/runtime-hash.mjs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import { AppError } from "../errors.js";
import type { WorkflowRun } from "../../shared/sandbox.js";
export const DEFAULT_LIMITS: Readonly<WorkflowRun["limits"]> = Object.freeze({
  cpus: 2,
  memoryMB: 4096,
  pids: 256,
  wallMs: 90000,
  frameMs: 10000,
  outputBytes: 64 * 1024 * 1024,
});
const Runtime = z
  .object({
    imageId: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    base: z.string(),
    context: z.string().regex(/^[\w.-]+$/),
    seccompHash: z.string().regex(/^[a-f0-9]{64}$/),
    runtimeHash: z.string().regex(/^[a-f0-9]{64}$/),
    sdkVersion: z.literal("phase5-sdk-1"),
    builtAt: z.string(),
  })
  .strict();
export type RuntimeConfig = z.infer<typeof Runtime>;
export async function runtimeConfig(): Promise<RuntimeConfig> {
  let config: RuntimeConfig;
  try {
    config = Runtime.parse(
      JSON.parse(
        await readFile(resolve(".local/sandbox/runtime.json"), "utf8"),
      ),
    );
  } catch {
    throw new AppError(
      503,
      "隔离运行时尚未构建，请先运行 npm run sandbox:build。",
      "SANDBOX_NOT_BUILT",
    );
  }
  const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
  const runtimeHash = await computeRuntimeHash();
  if (
    hash(await readFile("sandbox/seccomp.json")) !== config.seccompHash ||
    runtimeHash !== config.runtimeHash
  )
    throw new AppError(
      503,
      "隔离运行时源码或策略已变化，请重新构建。",
      "SANDBOX_STALE",
    );
  return config;
}
export function sandboxArgs(
  config: RuntimeConfig,
  name: string,
  owner: string,
  runId: string,
  limits = DEFAULT_LIMITS,
) {
  return [
    "--context",
    config.context,
    "create",
    "-i",
    "--init",
    "--name",
    name,
    "--label",
    "cn.ideareel.sandbox=1",
    "--label",
    `cn.ideareel.workspace=${owner}`,
    "--label",
    `cn.ideareel.run=${runId}`,
    "--network",
    "none",
    "--read-only",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--security-opt",
    `seccomp=${resolve("sandbox/seccomp.json")}`,
    "--user",
    "1000:1000",
    "--pids-limit",
    String(limits.pids),
    "--memory",
    `${limits.memoryMB}m`,
    "--memory-swap",
    `${limits.memoryMB}m`,
    "--cpus",
    String(limits.cpus),
    "--shm-size",
    "256m",
    "--tmpfs",
    "/tmp:rw,nosuid,nodev,size=536870912,mode=1777",
    config.imageId,
  ];
}
