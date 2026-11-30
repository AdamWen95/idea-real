import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { createHash } from "node:crypto";
import {mkdir} from 'node:fs/promises';
import { inspectEnvironment, printChecks } from "./startup/environment.mjs";
import { prepareSource } from "./startup/prepare.mjs";
import { launchConfig, probeInstance, startServer } from "./startup/launch.mjs";
import { workspaceIdentity } from "./startup/identity.mjs";
import { acquireMutex } from "./startup/mutex.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
const [mode = "start", ...flags] = process.argv.slice(2);
async function main() {
  const allowedFlags =
    mode === "start"
      ? ["--no-open", "--repair"]
      : mode === "setup"
        ? ["--repair"]
        : [];
  if (
    flags.some((f) => !allowedFlags.includes(f)) ||
    !["start", "setup", "doctor"].includes(mode)
  )
    throw Error(
      "用法：node scripts/ideareel.mjs start|setup|doctor [--no-open] [--repair]",
    );
  if (mode === "doctor") {
    const info = await inspectEnvironment(root);
    printChecks(info);
    if (
      info.blockers.length ||
      !info.dependenciesReady ||
      !info.runtimeReady ||
      !info.appReady
    )
      process.exitCode = 1;
    return;
  }
  if (process.platform !== "win32" || process.arch !== "x64")
    throw Error("首版源码启动支持 Windows x64。");
  if (Number(process.versions.node.split(".")[0]) !== 24)
    throw Error(
      `需要 Node.js 24，当前 ${process.versions.node}；请安装后重新打开终端。`,
    );
  const config = launchConfig(root),
    open = !flags.includes("--no-open");
  const occupied = await probeInstance(
    config.base,
    workspaceIdentity(config.dataRoot),
  );
  if (occupied === "foreign")
    throw Error(
      `端口 ${config.port} 被其他实例或程序占用。请停止对应旧实例或设置 IDEAREEL_PORT，不会自动终止占用者。`,
    );
  if (occupied === "same") {
    if (mode === "setup" || flags.includes("--repair"))
      throw Error("同一数据目录的工作台正在运行，请先停止后再准备源码。");
    await startServer(root, { open });
    return;
  }
  const name =
    "Local\\IdeaReel-" +
    createHash("sha256")
      .update("setup:" + workspaceIdentity(root))
      .digest("hex")
      .slice(0, 32);
  const release = await acquireMutex(
    name,
    join(root, "scripts/instance-mutex.ps1"),
  );
  let handle,releaseData;
  try {
    const state = await probeInstance(
      config.base,
      workspaceIdentity(config.dataRoot),
    );
    if (state !== "free") {
      if (mode === "start" && state === "same" && !flags.includes('--repair'))
        handle = await startServer(root, { open });
      else throw Error("端口状态已改变，请重新检查后启动。");
    } else {
      await mkdir(config.dataRoot,{recursive:true});
      releaseData=await acquireMutex('Local\\IdeaReel-'+workspaceIdentity(config.dataRoot).slice(0,32),join(root,'scripts/instance-mutex.ps1'));
      const info = await inspectEnvironment(root);
      printChecks(info);
      await prepareSource(root, { repair: flags.includes("--repair") });
      await releaseData();releaseData=undefined;
      if (mode === "start") handle = await startServer(root, { open });
    }
  } finally {
    if(releaseData)await releaseData();
    await release();
  }
  if (handle && !handle.reused) {
    // Windows console Ctrl+C reaches the foreground group; let the server close gracefully.
    const interrupt = () => {
      const timer = setTimeout(() => void handle.stop(), 15000);
      timer.unref();
    };
    process.once("SIGINT", interrupt);
    process.exitCode = await handle.done;
    process.removeListener("SIGINT", interrupt);
  }
}
main().catch((e) => {
  console.error(`\nIdeaReel：${e instanceof Error ? e.message : "操作失败"}`);
  console.error("已完成的准备结果会保留。排查命令：npm run doctor");
  process.exitCode = 1;
});
