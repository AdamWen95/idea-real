import { mkdir, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { inspectEnvironment, readJson } from "./environment.mjs";
export function runNpm(root, args) {
  if (
    ![
      ["ci", "--include=dev"],
      ["run", "build"],
      ["run", "sandbox:build"],
    ].some((allowed) => JSON.stringify(allowed) === JSON.stringify(args))
  )
    throw Error("Unsupported preparation command");
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.env.ComSpec ?? "cmd.exe",
      ["/d", "/s", "/c", `npm.cmd ${args.join(" ")}`],
      { cwd: root, stdio: "inherit", windowsHide: true },
    );
    child.once("error", () =>
      reject(Error("无法运行 npm，请检查 Node.js 24 安装。")),
    );
    child.once("exit", (code, signal) =>
      code === 0
        ? resolve()
        : reject(
            Error(
              `npm ${args.join(" ")} 未完成（${signal ?? code}）。已完成阶段保留；修正报错后重新运行，不会自动重试。`,
            ),
          ),
    );
  });
}
export async function prepareSource(root, ports = {}) {
  const inspect = ports.inspect ?? (() => inspectEnvironment(root)),
    run = ports.run ?? ((args) => runNpm(root, args)),
    log = ports.log ?? console.log;
  let info = await inspect();
  if (info.blockers.length)
    throw Error(
      info.blockers.map((c) => `${c.label}：${c.detail}。${c.fix}`).join("\n"),
    );
  const file = join(root, ".local/setup-state.json");
  let state = (await readJson(file)) ?? {};
  async function save(fields) {
    state = { ...state, ...fields, updatedAt: new Date().toISOString() };
    await mkdir(join(root, ".local"), { recursive: true });
    const temp = file + ".tmp";
    await writeFile(temp, JSON.stringify(state, null, 2));
    await rename(temp, file);
  }
  if (!info.dependenciesReady || ports.repair) {
    log("正在安装锁定依赖（npm ci --include=dev）…");
    await run(["ci", "--include=dev"]);
    info = await inspect();
    if (!info.dependenciesReady)
      throw Error("依赖安装后仍缺少必需文件，请检查安装输出。");
  }
  await save({ dependencyHash: info.dependencyHash });
  if (!info.runtimeReady) {
    log("正在准备隔离绘图运行时，首次需要下载镜像…");
    await run(["run", "sandbox:build"]);
    info = await inspect();
    if (!info.runtimeReady) throw Error("隔离运行时检查未通过。");
  }
  if (!info.appReady || ports.repair) {
    log("正在构建应用…");
    const expected = info.appHash;
    await run(["run", "build"]);
    await save({ appHash: expected });
    info = await inspect();
    if (!info.appReady) throw Error("构建后源码或文件发生变化，请重新准备。");
  }
  log("准备完成。");
  return info;
}
