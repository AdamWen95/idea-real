import { z } from "zod";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { AppError } from "../errors.js";
const Frame = z
  .object({
    type: z.literal("frame"),
    index: z.number().int().min(0).max(15),
    time: z.number().finite(),
    png: z
      .string()
      .max(6 * 1024 * 1024)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    metrics: z
      .array(
        z
          .object({
            kind: z.string().max(80),
            x: z.number().finite(),
            y: z.number().finite(),
            width: z.number().finite(),
            height: z.number().finite(),
          })
          .passthrough(),
      )
      .max(2000)
      .optional(),
  })
  .strict();
export async function decodeFrame(
  input: unknown,
  times: number[],
  dimensions = { width: 960, height: 540 },
) {
  const frame = Frame.parse(input);
  if (times[frame.index] !== frame.time)
    throw new AppError(502, "渲染帧与请求时间不一致。", "SANDBOX_PROTOCOL");
  const raw = Buffer.from(frame.png, "base64");
  if (
    raw.length > 4 * 1024 * 1024 ||
    createHash("sha256").update(raw).digest("hex") !== frame.sha256
  )
    throw new AppError(502, "渲染帧摘要不匹配。", "SANDBOX_PROTOCOL");
  const image = sharp(raw, {
    limitInputPixels: dimensions.width * dimensions.height,
  });
  const meta = await image.metadata();
  if (
    meta.format !== "png" ||
    meta.width !== dimensions.width ||
    meta.height !== dimensions.height ||
    (meta.pages ?? 1) !== 1
  )
    throw new AppError(502, "隔离执行器返回了非预期图片。", "SANDBOX_PROTOCOL");
  const png = await image.png().toBuffer();
  return {
    index: frame.index,
    time: frame.time,
    png,
    sha256: createHash("sha256").update(png).digest("hex"),
    metrics: frame.metrics ?? [],
  };
}
export class OutputProtocol {
  frames: unknown[] = [];
  security?: {
    type: "security";
    uid: number;
    chromiumSandbox: true;
    details: string;
    runtime: string;
  };
  complete = false;
  error?: string;
  oomKills = 0;
  private progressCount = 0;
  constructor(
    readonly times: number[],
    readonly progress: (value: number) => void,
  ) {}
  accept(line: string) {
    const data = JSON.parse(line);
    if (this.complete)
      throw new AppError(502, "完成标记之后仍有输出。", "SANDBOX_PROTOCOL");
    if (data.type === "security") {
      if (this.security) throw new Error("Duplicate security report");
      this.security = z
        .object({
          type: z.literal("security"),
          uid: z.literal(1000),
          chromiumSandbox: z.literal(true),
          details: z.string().max(4000),
          runtime: z.literal("phase5-sdk-1"),
        })
        .strict()
        .parse(data);
      return;
    }
    if (data.type === "error") {
      const e = z
        .object({
          type: z.literal("error"),
          message: z.string().max(1500),
          oomKills: z.number().int().min(0).optional(),
        })
        .strict()
        .parse(data);
      this.error = e.message;
      this.oomKills = e.oomKills ?? 0;
      return;
    }
    if (!this.security)
      throw new AppError(502, "缺少浏览器沙箱状态证明。", "SANDBOX_PROTOCOL");
    if (data.type === "progress") {
      const p = z
        .object({
          type: z.literal("progress"),
          index: z.number().int().nonnegative(),
          count: z.literal(this.times.length),
        })
        .strict()
        .parse(data);
      if (
        p.index >= this.times.length ||
        ++this.progressCount > this.times.length
      )
        throw new Error("Invalid progress");
      this.progress(10 + ((p.index + 1) / p.count) * 65);
      return;
    }
    if (data.type === "frame") {
      Frame.parse(data);
      if (
        this.frames.length >= this.times.length ||
        data.index !== this.frames.length
      )
        throw new AppError(502, "帧编号重复或越界。", "SANDBOX_PROTOCOL");
      this.frames.push(data);
      return;
    }
    if (data.type === "complete") {
      z.object({
        type: z.literal("complete"),
        count: z.literal(this.times.length),
        determinism: z.literal("fresh-context-and-reverse-verified"),
      })
        .strict()
        .parse(data);
      if (this.frames.length !== this.times.length)
        throw new Error("Incomplete frames");
      this.complete = true;
      return;
    }
    throw new AppError(
      502,
      "隔离执行器返回未知产物，已拒绝。",
      "SANDBOX_PROTOCOL",
    );
  }
}
