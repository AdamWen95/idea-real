import { spawn } from "node:child_process";
import { once } from "node:events";
import { ffmpegPath } from "./media.js";
import { AppError } from "./errors.js";
export function videoEncoder(
  output: string,
  duration: number,
  signal: AbortSignal,
  audio?: string,
  audioStart = 0,
  videoOnly = false,
) {
  const child = spawn(
    ffmpegPath,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "image2pipe",
      "-vcodec",
      "mjpeg",
      "-framerate",
      "30",
      "-i",
      "pipe:0",
      ...(videoOnly ? [] : audio
        ? ["-ss", String(audioStart), "-i", audio]
        : ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono"]),
      "-map",
      "0:v:0",
      ...(videoOnly?[]:["-map", "1:a:0"]),
      "-c:v",
      "libx264",
      "-threads",
      "2",
      "-preset",
      "veryfast",
      "-crf",
      "20",
      "-pix_fmt",
      "yuv420p",
      ...(videoOnly?[]:["-c:a", "aac", "-b:a", "160k"]),
      "-t",
      String(duration),
      "-movflags",
      "+faststart",
      output,
    ],
    { windowsHide: true, stdio: ["pipe", "ignore", "pipe"] },
  );
  let error = "";
  child.stderr.on("data", (b) => {
    error = (error + b.toString()).slice(-1200);
  });
  child.stdin.on("error", () => {});
  const exited = new Promise<void>((resolve, reject) => {
    child.once("error", () =>
      reject(new AppError(500, "无法启动视频编码器。")),
    );
    child.once("close", (code) =>
      code === 0
        ? resolve()
        : reject(
            new AppError(
              500,
              signal.aborted
                ? "编码已取消。"
                : `视频编码失败（${code}）：${error}`,
            ),
          ),
    );
  });
  void exited.catch(() => {});
  const cancel = () => child.kill();
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted) cancel();
  return {
    async write(bytes: Buffer) {
      signal.throwIfAborted();
      if (!child.stdin.write(bytes))
        await Promise.race([
          once(child.stdin, "drain"),
          exited.then(() => {
            throw new AppError(500, "编码器提前结束。");
          }),
        ]);
    },
    async finish() {
      child.stdin.end();
      await exited;
    },
    close() {
      signal.removeEventListener("abort", cancel);
      child.kill();
    },
  };
}
