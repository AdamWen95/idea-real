import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { AppError } from "../errors.js";
const ENV_KEYS = [
  "PATH",
  "Path",
  "SystemRoot",
  "SYSTEMROOT",
  "WINDIR",
  "TEMP",
  "TMP",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "PROGRAMDATA",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "COMSPEC",
];
export function dockerEnv() {
  return Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      ENV_KEYS.some((k) => k.toLowerCase() === key.toLowerCase()),
    ),
  );
}
export async function docker(
  args: string[],
  options: {
    input?: string;
    timeout?: number;
    maxBytes?: number;
    onLine?: (line: string) => void | Promise<void>;
  } = {},
): Promise<{ stdout: string; stderr: string; code: number }> {
  const child = spawn("docker", args, {
    windowsHide: true,
    shell: false,
    env: dockerEnv(),
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "",
    stderr = "",
    pending = "",
    bytes = 0;
  const decoder = new StringDecoder("utf8");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      child.kill();
      reject(new AppError(504, "Docker 操作超时。", "DOCKER_TIMEOUT"));
    }, options.timeout ?? 15000);
  });
  const exited = new Promise<number>((resolve, reject) => {
    child.once("error", () =>
      reject(
        new AppError(
          503,
          "无法访问 Docker，请确认 Docker Desktop 已启动且当前用户可访问。",
          "DOCKER_UNAVAILABLE",
        ),
      ),
    );
    child.once("close", (code) => resolve(code ?? 1));
  });
  const consume = async () => {
    for await (const chunk of child.stdout) {
      bytes += chunk.length;
      if (bytes > (options.maxBytes ?? 2 * 1024 * 1024)) {
        child.kill();
        throw new AppError(413, "隔离执行器输出超限。", "SANDBOX_OUTPUT_LIMIT");
      }
      const text = decoder.write(chunk);
      if (options.onLine) {
        pending += text;
        const lines = pending.split("\n");
        pending = lines.pop() ?? "";
        try {
          for (const line of lines) if (line) {
            if(line.length>7*1024*1024)throw new AppError(413,"单帧消息超过限制。","SANDBOX_OUTPUT_LIMIT");
            await options.onLine(line);
          }
          if (pending.length > 7 * 1024 * 1024)
            throw new AppError(
              413,
              "单帧消息超过限制。",
              "SANDBOX_OUTPUT_LIMIT",
            );
        } catch (e) {
          child.kill();
          throw e;
        }
      } else stdout += text;
    }
    const tail = pending + decoder.end();
    if (options.onLine && tail.trim()) await options.onLine(tail);
  };
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk.toString()).slice(-8000);
  });
  child.stdin.on("error", () => {});
  child.stdin.end(options.input ?? "");
  try {
    const [code] = await Promise.race([
      Promise.all([exited, consume()]),
      timedOut,
    ]);
    return { stdout, stderr, code };
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null) child.kill();
  }
}
export async function inspect(context: string, name: string) {
  const r = await docker(["--context", context, "inspect", name]);
  if (r.code) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const absent = new RegExp(
      `^(?:Error response from daemon: |Error: )No such (?:object|container): ${escaped}\\s*$`,
      "im",
    );
    if (r.stdout.trim() === "[]" && absent.test(r.stderr)) return undefined;
    throw new AppError(
      503,
      "无法确认隔离容器状态；Docker 可能不可达，清理尚未确认。",
      "CONTAINER_INSPECT",
    );
  }
  return JSON.parse(r.stdout)[0];
}
export async function removeOwned(
  context: string,
  name: string,
  owner: string,
  runId: string,
) {
  const info = await inspect(context, name);
  if (!info) return;
  if (
    info.Config?.Labels?.["cn.ideareel.workspace"] !== owner ||
    info.Config?.Labels?.["cn.ideareel.run"] !== runId ||
    info.Config?.Labels?.["cn.ideareel.sandbox"] !== "1"
  )
    throw new AppError(
      500,
      "拒绝清理归属不匹配的容器。",
      "CONTAINER_OWNERSHIP",
    );
  const result = await docker(["--context", context, "rm", "--force", name]);
  if (result.code)
    throw new AppError(
      500,
      "隔离容器未能清理，请检查 Docker。",
      "CONTAINER_CLEANUP",
    );
}
