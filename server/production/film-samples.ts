import sharp from "sharp";
import type { QualityFrame } from "../../shared/quality.js";
import { AppError } from "../errors.js";

export function filmSampleFrames(frames: QualityFrame[]) {
  if (!frames.length) throw new AppError(409, "整片评审缺少页面采样。");
  const sorted = [...frames].sort((a, b) => a.time - b.time),
    end = sorted.at(-1)!.time,
    complete = [...frames].sort(
      (a, b) =>
        b.metrics.filter((n) => n.opacity > 0.5).length -
          a.metrics.filter((n) => n.opacity > 0.5).length || b.time - a.time,
    )[0],
    selected = new Map([[complete.artifactId, complete]]);
  for (const fraction of [0.3, 0.65]) {
    const target = end * fraction,
      frame = sorted.reduce((best, f) =>
        Math.abs(f.time - target) < Math.abs(best.time - target) ? f : best,
      );
    selected.set(frame.artifactId, frame);
  }
  return [...selected.values()].sort((a, b) => a.time - b.time);
}

export async function filmSampleImage(buffers: Buffer[]) {
  if (!buffers.length || buffers.length > 3)
    throw new AppError(400, "每页只允许一至三个采样帧。");
  const sizes = await Promise.all(buffers.map((b) => sharp(b).metadata())),
    width = sizes[0].width!,
    height = sizes[0].height!;
  if (
    !width ||
    !height ||
    width > 1920 ||
    height > 1080 ||
    sizes.some((s) => s.width !== width || s.height !== height)
  )
    throw new AppError(400, "页面采样尺寸不一致或超限。");
  return sharp({
    create: {
      width,
      height: height * buffers.length,
      channels: 3,
      background: "#ffffff",
    },
  })
    .composite(buffers.map((input, i) => ({ input, left: 0, top: height * i })))
    .png()
    .toBuffer();
}
