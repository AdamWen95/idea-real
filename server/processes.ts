import { spawn } from "node:child_process";
import { AppError } from "./errors.js";
export function runProcess(
  command: string,
  args: string[],
  options: {
    stdin?: string;
    signal?: AbortSignal;
    timeout?: number;
    maxOutput?: number;
  } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "",
      err = "",
      settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", abort);
      error ? reject(error) : resolve(out);
    };
    const abort = () => {
      child.kill();
      finish(new AppError(409, "任务已取消", "CANCELLED"));
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(new AppError(504, "本地处理超时，请缩小内容后重试。"));
    }, options.timeout ?? 120000);
    child.stdout.on("data", (b) => {
      out += b.toString();
      if (out.length > (options.maxOutput ?? 2e6)) {
        child.kill();
        finish(new AppError(500, "子进程输出超过限制。"));
      }
    });
    child.stderr.on("data", (b) => {
      err = (err + b.toString()).slice(-4000);
    });
    child.on("error", () =>
      finish(new AppError(500, "无法启动所需的本地程序，请检查运行环境。")),
    );
    child.on("close", (code) =>
      finish(
        code === 0
          ? undefined
          : new AppError(
              500,
              `本地处理失败（退出码 ${code}）。${command.toLowerCase().includes("ff") ? err.replace(/[\r\n]+/g, " ").slice(-500) : "请检查系统语音或文件权限。"}`,
            ),
      ),
    );
    child.stdin.on("error", () => {});
    child.stdin.end(options.stdin ?? "");
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort();
  });
}
