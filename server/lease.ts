import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { workspaceIdentity } from "../scripts/startup/identity.mjs";
import { acquireMutex } from "../scripts/startup/mutex.mjs";
export async function acquireLease(root: string): Promise<() => Promise<void>> {
  if (process.platform !== "win32")
    throw Error("当前工作台仅支持 Windows 实例互斥。");
  mkdirSync(root, { recursive: true });
  return acquireMutex(
    "Local\\IdeaReel-" + workspaceIdentity(root).slice(0, 32),
    resolve("scripts/instance-mutex.ps1"),
  );
}
