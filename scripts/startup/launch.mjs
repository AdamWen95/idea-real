import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { resolve, join } from "node:path";
import { workspaceIdentity } from "./identity.mjs";
export async function probeInstance(base, identity, fetcher = fetch) {
  try {
    const r = await fetcher(base + "/api/health", {
      signal: AbortSignal.timeout(2000),
      redirect: "error",
    });
    if (!r.ok) return "foreign";
    const d = await r.json();
    return d.ok === true &&
      d.application === "ideareel" &&
      d.dataIdentity === identity
      ? "same"
      : "foreign";
  } catch (e) {
    return e?.cause?.code === "ECONNREFUSED" ? "free" : "foreign";
  }
}
export function launchConfig(root, env = process.env) {
  const port = Number(env.IDEAREEL_PORT ?? 4327);
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw Error("IDEAREEL_PORT 必须是1024–65535的整数。");
  return {
    port,
    base: `http://127.0.0.1:${port}`,
    dataRoot: resolve(root, env.IDEAREEL_DATA_DIR ?? ".local/data"),
  };
}
export function openBrowser(url) {
  // URL is built only from a validated local port, never from a provider response.
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(url))
    throw Error("Invalid local URL");
  return new Promise((done, reject) => {
    const p = spawn("rundll32.exe", ["url.dll,FileProtocolHandler", url], {
      windowsHide: true,
      stdio: "ignore",
    });
    const timer = setTimeout(() => {
      p.kill();
      reject(Error("打开浏览器超时。"));
    }, 5000);
    p.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    p.once("exit", (code) => {
      clearTimeout(timer);
      code === 0 ? done() : reject(Error("无法自动打开浏览器。"));
    });
  });
}
export async function startServer(
  root,
  { open = true, log = console.log, env = process.env } = {},
) {
  const config = launchConfig(root, env),
    identity = () => workspaceIdentity(config.dataRoot),
    state = await probeInstance(config.base, identity());
  if (state === "foreign")
    throw Error(
      `端口 ${config.port} 已被占用，或不是同一数据目录的IdeaReel。请关闭对应旧实例或设置其他 IDEAREEL_PORT；不会停止占用者。`,
    );
  const show = async () => {
    log(`IdeaReel：${config.base}`);
    if (open)
      try {
        await openBrowser(config.base);
      } catch {
        log("请手动打开上面的地址。");
      }
  };
  if (state === "same") {
    log("工作台已运行，复用现有进程。源码更新后请先停止旧实例再启动。");
    await show();
    return { reused: true, done: Promise.resolve(0), stop: async () => {} };
  }
  const child = spawn(process.execPath, [join(root, "dist/server/index.js")], {
    cwd: root,
    env,
    stdio: "inherit",
    windowsHide: true,
  });
  let exited = false;
  const done = new Promise((resolveDone, reject) => {
    child.once("error", (e) => {
      exited = true;
      reject(e);
    });
    child.once("exit", (code) => {
      exited = true;
      resolveDone(code ?? 1);
    });
  });
  // Register immediately: a launch error must not become an unhandled rejection.
  void done.catch(() => {});
  const stop = async () => {
    if (!exited) child.kill();
    await done;
  };
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (exited) throw Error("工作台启动失败，请查看上方服务输出。");
    if ((await probeInstance(config.base, identity())) === "same") {
      await show();
      return { reused: false, child, done, stop };
    }
    await delay(300);
  }
  await stop();
  throw Error(
    "工作台未在30秒内就绪，本次启动已停止。请运行 doctor.cmd 查看环境。",
  );
}
