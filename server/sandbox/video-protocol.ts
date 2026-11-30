import { z } from "zod";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { AppError } from "../errors.js";
export type FrameRange = { fps: 30; from: number; count: number };
export const frameTimes = (r: FrameRange) =>
  Array.from({ length: r.count }, (_, i) => r.from + i / r.fps);
export class VideoProtocol {
  count = 0;
  complete = false;
  error?: string;
  oomKills = 0;
  security?: {
    type: "security";
    uid: number;
    chromiumSandbox: true;
    details: string;
    runtime: string;
  };
  metrics: unknown[] = [];
  private validated = false;
  private pending = false;
  constructor(
    readonly range: FrameRange,
    readonly dimensions: { width: number; height: number },
    readonly sink: (
      bytes: Buffer,
      index: number,
      time: number,
    ) => Promise<void>,
    readonly progress: (value: number) => void = () => {},
  ) {}
  async accept(line: string) {
    if (this.complete || this.pending)
      throw new AppError(502, "渲染输出顺序无效。", "SANDBOX_PROTOCOL");
    const raw = JSON.parse(line);
    if (raw.type === "security") {
      if (this.security) throw Error("Duplicate security report");
      this.security = z
        .object({
          type: z.literal("security"),
          uid: z.literal(1000),
          chromiumSandbox: z.literal(true),
          details: z.string().max(4000),
          runtime: z.literal("phase5-sdk-1"),
        })
        .strict()
        .parse(raw);
      return;
    }
    if (raw.type === "error") {
      const error = z
        .object({
          type: z.literal("error"),
          message: z.string().max(1500),
          oomKills: z.number().int().nonnegative().optional(),
        })
        .strict()
        .parse(raw);
      this.error = error.message;
      this.oomKills = error.oomKills ?? 0;
      return;
    }
    if (!this.security)
      throw new AppError(502, "缺少浏览器沙箱证明。", "SANDBOX_PROTOCOL");
    if (raw.type === "validated") {
      if (this.validated) throw Error("Duplicate sample validation");
      const checked = z
        .object({
          type: z.literal("validated"),
          sampleTimes: z.array(z.number().finite()).min(1).max(3),
          metrics: z.array(z.unknown()).max(3),
        })
        .strict()
        .parse(raw);
      this.metrics = checked.metrics;
      const expected = [
        ...new Set([
          this.range.from,
          this.range.from + Math.floor((this.range.count - 1) / 2) / 30,
          this.range.from + (this.range.count - 1) / 30,
        ]),
      ];
      if (JSON.stringify(checked.sampleTimes) !== JSON.stringify(expected))
        throw new AppError(
          502,
          "采样时间不符合视频帧范围。",
          "SANDBOX_PROTOCOL",
        );
      this.validated = true;
      return;
    }
    if (!this.validated)
      throw new AppError(502, "缺少帧一致性检查。", "SANDBOX_PROTOCOL");
    if (raw.type === "video_frame") {
      const f = z
        .object({
          type: z.literal("video_frame"),
          index: z.number().int().nonnegative(),
          time: z.number().finite(),
          image: z
            .string()
            .max(6 * 1024 * 1024)
            .regex(/^[A-Za-z0-9+/]+={0,2}$/),
          sha256: z.string().regex(/^[a-f0-9]{64}$/),
        })
        .strict()
        .parse(raw);
      if (
        f.index !== this.count ||
        f.index >= this.range.count ||
        Math.abs(f.time - (this.range.from + f.index / 30)) > 1e-9
      )
        throw new AppError(502, "帧编号或时间不一致。", "SANDBOX_PROTOCOL");
      const bytes = Buffer.from(f.image, "base64");
      if (
        bytes.length > 4 * 1024 * 1024 ||
        createHash("sha256").update(bytes).digest("hex") !== f.sha256
      )
        throw new AppError(502, "帧摘要无效。", "SANDBOX_PROTOCOL");
      this.pending = true;
      try {
        const image = sharp(bytes, {
          limitInputPixels: this.dimensions.width * this.dimensions.height,
        });
        const meta = await image.metadata();
        if (
          meta.format !== "jpeg" ||
          meta.width !== this.dimensions.width ||
          meta.height !== this.dimensions.height ||
          (meta.pages ?? 1) !== 1
        )
          throw new AppError(502, "帧图片尺寸或格式无效。", "SANDBOX_PROTOCOL");
        const safe = await image.jpeg({ quality: 94 }).toBuffer();
        await this.sink(safe, f.index, f.time);
        this.count++;
        this.progress((this.count / this.range.count) * 100);
      } finally {
        this.pending = false;
      }
      return;
    }
    if (raw.type === "complete") {
      z.object({
        type: z.literal("complete"),
        count: z.literal(this.range.count),
        determinism: z.literal("sampled-fresh-context-and-reverse-verified"),
      })
        .strict()
        .parse(raw);
      if (this.count !== this.range.count)
        throw new AppError(502, "输出帧不完整。", "SANDBOX_PROTOCOL");
      this.complete = true;
      return;
    }
    throw new AppError(502, "隔离执行器返回未知视频产物。", "SANDBOX_PROTOCOL");
  }
}
