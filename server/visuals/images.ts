import sharp from "sharp";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import type { Store } from "../store.js";
import type { RenderImage } from "../../shared/visuals.js";
import { AppError } from "../errors.js";
import { assetPath } from "../assets.js";
export async function prepareImages(
  store: Store,
  projectId: string,
  assetIds: string[],
): Promise<RenderImage[]> {
  if (assetIds.length > 8 || new Set(assetIds).size !== assetIds.length)
    throw new AppError(400, "单页最多8张不同图片。");
  const images: RenderImage[] = [];
  let bytes = 0;
  for (const id of assetIds) {
    const asset = store.asset(id, projectId);
    if (asset.kind !== "image")
      throw new AppError(400, "渲染素材必须是项目图片。");
    let raw: Buffer;
    try {
      raw = await readFile(assetPath(store, id));
    } catch {
      throw new AppError(
        404,
        "自备图片文件缺失，请重新导入。",
        "IMAGE_MISSING",
      );
    }
    const valid =
      raw
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
      (raw[0] === 255 && raw[1] === 216 && raw[2] === 255) ||
      (raw.subarray(0, 4).toString() === "RIFF" &&
        raw.subarray(8, 12).toString() === "WEBP");
    if (!valid || raw.length > 20 * 1024 * 1024)
      throw new AppError(
        400,
        "图片格式无效或超过20MB；不接受SVG、地址或路径。",
        "IMAGE_FORMAT",
      );
    try {
      const image = sharp(raw, {
        limitInputPixels: 24_000_000,
        animated: false,
      });
      const meta = await image.metadata();
      if (
        (meta.pages ?? 1) !== 1 ||
        !["png", "jpeg", "webp"].includes(meta.format ?? "")
      )
        throw Error("Unsupported image");
      const { data, info } = await image
        .rotate()
        .resize({
          width: 1920,
          height: 1080,
          fit: "inside",
          withoutEnlargement: true,
        })
        .png()
        .toBuffer({ resolveWithObject: true });
      bytes += data.length;
      if (bytes > 9 * 1024 * 1024)
        throw new AppError(
          413,
          "本页图片规范化后超过9MB，请缩小图片或减少数量。",
          "IMAGE_SIZE",
        );
      images.push({
        id,
        mime: "image/png",
        width: info.width,
        height: info.height,
        base64: data.toString("base64"),
        sha256: createHash("sha256").update(data).digest("hex"),
      });
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw new AppError(
        400,
        "图片无法安全解码，可能损坏或像素过大。",
        "IMAGE_DECODE",
      );
    }
  }
  return images;
}
