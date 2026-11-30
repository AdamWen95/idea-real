import ffmpeg from "ffmpeg-static";
import ffprobe from "ffprobe-static";
import { runProcess } from "./processes.js";
import { AppError } from "./errors.js";
import {findBrowser} from '../scripts/browser-path.mjs';
export const ffmpegPath = ffmpeg!;
export const ffprobePath = (ffprobe as { path: string }).path;
export function browserPath() {
  const found = findBrowser();
  if (!found)
    throw new AppError(
      503,
      "未找到 Chrome 或 Edge，请安装浏览器或配置 IDEAREEL_BROWSER。",
    );
  return found;
}
export async function probe(path: string, signal?: AbortSignal) {
  const raw = await runProcess(
    ffprobePath,
    ["-v", "error", "-show_streams", "-show_format", "-of", "json", path],
    { signal, timeout: 30000 },
  );
  const result = JSON.parse(raw) as {
    streams: {
      codec_type: string;
      codec_name: string;
      width?: number;
      height?: number;
      r_frame_rate?: string;
      duration_ts?: number;
      sample_rate?: string;
      time_base?: string;
    }[];
    format: { duration: string };
  };
  if (
    !Number.isFinite(Number(result.format?.duration)) ||
    Number(result.format.duration) <= 0
  )
    throw new AppError(400, "音视频内容无效。");
  return result;
}
export async function normalizeAudio(
  input: string,
  output: string,
  signal: AbortSignal,
) {
  const meta = await probe(input, signal);
  if (
    !meta.streams.some((s) => s.codec_type === "audio") ||
    Number(meta.format.duration) > 120
  )
    throw new AppError(502, "配音响应不是有效短句音频。");
  await runProcess(
    ffmpegPath,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-i",
      input,
      "-vn",
      "-ac",
      "1",
      "-ar",
      "48000",
      "-c:a",
      "pcm_s16le",
      "-f",
      "wav",
      output,
    ],
    { signal },
  );
  const normalized = await probe(output, signal),
    audio = normalized.streams.find((s) => s.codec_type === "audio");
  if (
    !Number.isSafeInteger(audio?.duration_ts) ||
    audio?.sample_rate !== "48000" ||
    audio?.time_base !== "1/48000"
  )
    throw new AppError(502, "无法读取48kHz配音的整数采样长度。");
  return audio!.duration_ts! / 48000;
}
