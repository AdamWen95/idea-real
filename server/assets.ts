import { randomUUID } from "node:crypto";
import { writeFile, unlink } from "node:fs/promises";
import { extname, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { Id, type Asset } from "../shared/schema.js";
import type { Store } from "./store.js";
import { AppError } from "./errors.js";
import { sceneLayoutIssues } from "../shared/scene-constraints.js";
export const MAX_FILE = 20 * 1024 * 1024;
export function assetPath(store: Store, id: string) {
  Id.parse(id);
  return join(store.root, "assets", id);
}
export async function importAsset(
  store: Store,
  projectId: string,
  name: string,
  bytes: Buffer,
): Promise<Asset> {
  store.project(projectId);
  if (bytes.length > MAX_FILE)
    throw new AppError(413, "单个素材不能超过 20 MB。");
  if (store.assets(projectId).filter((a) => a.kind !== "audio").length >= 30)
    throw new AppError(400, "每个项目最多导入 30 个资料文件。");
  const ext = extname(name).toLowerCase();
  let kind: Asset["kind"] = "text",
    mime = "text/plain";
  let pages: Asset["pages"] = [];
  if ([".png", ".jpg", ".jpeg", ".webp"].includes(ext)) {
    try {
      bytes = await sharp(bytes, { limitInputPixels: 20_000_000 })
        .rotate()
        .resize({
          width: 1920,
          height: 1080,
          fit: "inside",
          withoutEnlargement: true,
        })
        .png()
        .toBuffer();
    } catch {
      throw new AppError(400, "图片损坏或尺寸超过限制。");
    }
    kind = "image";
    mime = "image/png";
  } else if ([".txt", ".md"].includes(ext)) {
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new AppError(400, "文字文件必须采用 UTF-8 编码。");
    }
    pages = [{ page: 1, text }];
  } else if (ext === ".pdf") {
    if (!bytes.subarray(0, 8).toString().startsWith("%PDF-"))
      throw new AppError(400, "PDF 文件格式无效。");
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = getDocument({
      data: new Uint8Array(bytes),
      useSystemFonts: false,
      standardFontDataUrl:
        join(
          dirname(
            fileURLToPath(import.meta.resolve("pdfjs-dist/package.json")),
          ),
          "standard_fonts",
        ) + "/",
    });
    const timer = setTimeout(() => void task.destroy(), 30000);
    try {
      const pdf = await task.promise;
      if (pdf.numPages > 100)
        throw new AppError(400, "PDF 最多支持 100 页，请拆分后导入。");
      let chars = 0;
      for (let page = 1; page <= pdf.numPages; page++) {
        const p = await pdf.getPage(page);
        const content = await p.getTextContent();
        const text = content.items
          .map((i) => ("str" in i ? i.str : ""))
          .join(" ");
        chars += text.length;
        if (chars > 100000)
          throw new AppError(400, "资料文字超过 10 万字，请拆分。");
        pages.push({ page, text });
      }
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw new AppError(400, "PDF 无法读取，可能已损坏、加密或处理超时。");
    } finally {
      clearTimeout(timer);
      await task.destroy();
    }
    mime = "application/pdf";
  } else
    throw new AppError(
      400,
      "仅支持 TXT、Markdown、文字 PDF 和 PNG/JPG/WebP 图片。",
    );
  if (kind === "text") {
    const text = pages.map((p) => p.text).join("\n");
    if (!text.trim())
      throw new AppError(400, "文件没有可提取的文字；扫描 PDF 暂不支持 OCR。");
    if (text.length > 100000)
      throw new AppError(400, "资料文字超过 10 万字，请拆分。");
  }
  const asset: Asset = {
    id: randomUUID(),
    projectId,
    name: name.replace(/^.*[\\/]/, "").slice(0, 200),
    kind,
    mime,
    size: bytes.length,
    pages,
    createdAt: new Date().toISOString(),
  };
  const target = assetPath(store, asset.id);
  await writeFile(target, bytes, { flag: "wx" });
  try {
    store.addAsset(asset);
  } catch (e) {
    await unlink(target);
    throw e;
  }
  return asset;
}
export function validateReferences(
  store: Store,
  projectId: string,
  scenes: import("../shared/schema.js").SceneSpec[],
) {
  for (const s of scenes) {
    const issues = sceneLayoutIssues(s);
    if (issues.length)
      throw new AppError(400, issues.join(" "), "SCENE_LAYOUT");
    if (s.imageId && store.asset(s.imageId, projectId).kind !== "image")
      throw new AppError(400, "所选素材不是图片。");
    for (const ref of s.sources) {
      const a = store.asset(ref.assetId, projectId);
      if (ref.page && !a.pages.some((p) => p.page === ref.page))
        throw new AppError(400, "引用页码不存在。");
    }
  }
}
