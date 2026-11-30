import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { findBrowser } from "../browser-path.mjs";
import { runtimeHash } from "../runtime-hash.mjs";
const exec = promisify(execFile);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
export async function command(file, args) {
  const r = await exec(file, args, {
    encoding: "utf8",
    windowsHide: true,
    timeout: 10000,
    maxBuffer: 2 * 1024 * 1024,
  });
  return r.stdout.trim();
}
export async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return undefined;
  }
}
export async function applicationHash(root) {
  const digest = createHash("sha256");
  async function add(path) {
    digest.update(path);
    digest.update(await readFile(join(root, path)));
  }
  async function walk(path) {
    if (!existsSync(join(root, path))) return;
    for (const e of (
      await readdir(join(root, path), { withFileTypes: true })
    ).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = join(path, e.name);
      if (e.isDirectory()) await walk(p);
      else await add(p);
    }
  }
  for (const d of ["server", "shared", "web"]) await walk(d);
  for (const f of [
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    "vite.config.ts",
    "scripts/build-server.mjs",
    "scripts/build.mjs",
    "scripts/browser-path.mjs",
    "scripts/runtime-hash.mjs",
    "scripts/startup/identity.mjs",
    "scripts/startup/mutex.mjs",
  ])
    if (existsSync(join(root, f))) await add(f);
  return digest.digest("hex");
}
export async function inspectEnvironment(root, ports = {}) {
  const platform = ports.platform ?? process.platform,
    arch = ports.arch ?? process.arch,
    node = ports.nodeVersion ?? process.versions.node,
    env = ports.env ?? process.env,
    run = ports.command ?? command;
  const checks = [];
  const add = (id, label, ok, detail, fix, required = true) =>
    checks.push({ id, label, ok, detail, fix, required });
  add(
    "platform",
    "Windows x64",
    platform === "win32" && arch === "x64",
    `${platform}/${arch}`,
    "首版支持 Windows 10/11 x64。",
  );
  add(
    "node",
    "Node.js 24",
    Number(node.split(".")[0]) === 24,
    node,
    "请安装 Node.js 24 LTS，重新打开终端；不自动升级本机工具链。",
  );
  const sourceComplete = [
    "server/index.ts",
    "scripts/build-server.mjs",
    "scripts/build-sandbox.mjs",
    "sandbox/Dockerfile",
    "sandbox/seccomp.json",
    "web/index.html",
  ].every((p) => existsSync(join(root, p)));
  add(
    "source",
    "完整源码",
    sourceComplete,
    sourceComplete ? "必需源码文件齐全" : "缺少应用或沙箱源码",
    "请下载完整源码，不要仅复制启动脚本。",
  );
  const pkg = await readJson(join(root, "package.json")),
    lock = await readJson(join(root, "package-lock.json"));
  const wanted = { ...pkg?.dependencies, ...pkg?.devDependencies },
    locked = {
      ...lock?.packages?.[""]?.dependencies,
      ...lock?.packages?.[""]?.devDependencies,
    };
  const consistent =
    !!pkg &&
    !!lock &&
    JSON.stringify(Object.entries(wanted).sort()) ===
      JSON.stringify(Object.entries(locked).sort());
  add(
    "lockfile",
    "依赖锁文件",
    consistent,
    consistent
      ? "package.json 与 package-lock.json 一致"
      : "锁文件缺失或与依赖声明不同",
    "请使用完整源码与配套锁文件；维护者应先修正依赖声明。",
  );
  const dependencyHash = consistent
    ? hash(await readFile(join(root, "package-lock.json")))
    : "";
  let dependenciesReady = consistent;
  const state = await readJson(join(root, ".local/setup-state.json"));
  // Installed files and npm's hidden lock are authoritative. A successful npm ci
  // must be verifiable before the old preparation checkpoint is advanced.
  const installed = await readJson(
    join(root, "node_modules/.package-lock.json"),
  );
  if (!installed?.packages) dependenciesReady = false;
  for (const [path, entry] of Object.entries(lock?.packages ?? {})) {
    if (!path || entry.optional) continue;
    const actual = await readJson(join(root, path, "package.json")),
      record = installed?.packages?.[path];
    if (
      !actual ||
      actual.version !== entry.version ||
      record?.version !== entry.version ||
      record?.integrity !== entry.integrity
    )
      dependenciesReady = false;
  }
  for (const name of Object.keys(wanted)) {
    const actual = await readJson(
      join(root, "node_modules", name, "package.json"),
    );
    if (
      !actual ||
      actual.version !== lock?.packages?.[`node_modules/${name}`]?.version
    )
      dependenciesReady = false;
  }
  const mediaReady =
    existsSync(join(root, "node_modules/ffmpeg-static/ffmpeg.exe")) &&
    existsSync(
      join(root, "node_modules/ffprobe-static/bin/win32/x64/ffprobe.exe"),
    );
  dependenciesReady = dependenciesReady && mediaReady;
  add(
    "dependencies",
    "项目依赖与FFmpeg",
    dependenciesReady,
    dependenciesReady ? "已安装锁定版本" : "尚未完整安装",
    "运行 setup.cmd 或 npm run setup。",
    false,
  );
  const browser = findBrowser(env);
  add(
    "browser",
    "Chrome / Edge",
    !!browser,
    browser ?? "未找到可用浏览器",
    "安装 Chrome/Edge，或将 IDEAREEL_BROWSER 指向实际浏览器可执行文件。",
  );
  let context,
    dockerReady = false;
  let dockerProblem = "Docker Desktop 尚未就绪";
  try {
    if (env.DOCKER_HOST && !env.DOCKER_HOST.startsWith("npipe://")) {
      dockerProblem = "DOCKER_HOST 指向非本地命名管道";
      throw Error("REMOTE_DOCKER");
    }
    context = await run("docker", ["context", "show"]);
    const data = JSON.parse(
      await run("docker", ["context", "inspect", context]),
    );
    if (!data[0]?.Endpoints?.docker?.Host?.startsWith("npipe://")) {
      dockerProblem = "当前Docker上下文不是本机Windows引擎";
      throw Error("请选择本机 Docker Desktop 上下文，不支持远程引擎。");
    }
    if (
      (await run("docker", [
        "--context",
        context,
        "info",
        "--format",
        "{{.OSType}}",
      ])) !== "linux"
    ) {
      dockerProblem = "当前引擎不是Linux containers";
      throw Error("请切换到 Linux containers。");
    }
    dockerReady = true;
    add("docker", "本地 Docker Linux 引擎", true, context, "");
  } catch (e) {
    add(
      "docker",
      "本地 Docker Linux 引擎",
      false,
      dockerProblem,
      "启动 Docker Desktop 并启用 Linux containers；使用本机上下文。",
    );
  }
  let runtimeReady = false;
  const runtime = await readJson(join(root, ".local/sandbox/runtime.json"));
  if (
    dockerReady &&
    runtime &&
    /^sha256:[a-f0-9]{64}$/.test(runtime.imageId) &&
    runtime.context === context
  ) {
    try {
      runtimeReady =
        runtime.sdkVersion === "phase5-sdk-1" &&
        runtime.runtimeHash === (await runtimeHash(root)) &&
        runtime.seccompHash ===
          hash(await readFile(join(root, "sandbox/seccomp.json")));
      if (runtimeReady)
        runtimeReady =
          (await run("docker", [
            "--context",
            context,
            "image",
            "inspect",
            runtime.imageId,
            "--format",
            "{{.Id}}",
          ])) === runtime.imageId;
    } catch {
      runtimeReady = false;
    }
  }
  add(
    "runtime",
    "隔离绘图运行时",
    runtimeReady,
    runtimeReady ? "镜像与源码指纹一致" : "需要准备或更新",
    "运行 setup.cmd 或 npm run setup；首次需要下载固定版本镜像。",
    false,
  );
  const appHash = await applicationHash(root);
  const appReady =
    state?.appHash === appHash &&
    existsSync(join(root, "dist/server/index.js")) &&
    existsSync(join(root, "dist/web/index.html"));
  add(
    "build",
    "应用构建",
    appReady,
    appReady ? "构建与源码一致" : "需要构建",
    "运行 setup.cmd 或 npm run setup。",
    false,
  );
  return {
    checks,
    blockers: checks.filter((c) => c.required && !c.ok),
    dependenciesReady,
    runtimeReady,
    appReady,
    dependencyHash,
    appHash,
    context,
    browser,
  };
}
export function printChecks(info) {
  for (const c of info.checks) {
    console.log(
      `${c.ok ? "[OK]" : c.required ? "[需要处理]" : "[待准备]"} ${c.label}：${c.detail}`,
    );
    if (!c.ok && c.fix) console.log(`  ${c.fix}`);
  }
  console.log(
    "[提示] 本地中文声音未在此检测；仅使用本地配音时需要，可在工作台设置查询。",
  );
}
