import { access } from "node:fs/promises";
import type { Project } from "../shared/schema.js";
import { timeline } from "../shared/domain.js";
import { assetPath, validateReferences } from "./assets.js";
import { AppError, assertActive } from "./errors.js";
import type { JobContext } from "./job-context.js";
import type { VisualRenderer } from "./visuals/render.js";
import { renderMovie } from "./visuals/movie.js";
import { productionExportGate } from './production/gate.js';
export async function validateExport(ctx: JobContext, p: Project) {
  if (!p.approved) throw new AppError(400, "请先确认分镜。");
  validateReferences(ctx.store, p.id, p.scenes);
  for (const s of p.scenes) {
    if (!s.audio?.clips.length)
      throw new AppError(400, `「${s.title}」尚未完成配音，请先生成配音。`);
    for (const clip of s.audio.clips) {
      ctx.store.asset(clip.assetId, p.id);
      try {
        await access(assetPath(ctx.store, clip.assetId));
      } catch {
        throw new AppError(400, "配音文件缺失，请重新生成配音。");
      }
    }
    if (s.kind === "image" && !s.imageId)
      throw new AppError(400, "图文分镜尚未选择图片。");
    if (
      s.kind === "chart" &&
      (!s.dataConfirmed ||
        !s.sources.length ||
        s.items.some((i) => i.value === undefined || i.label.length > 10))
    )
      throw new AppError(
        400,
        "图表需填写数值、引用资料并确认数据，标签最多十字。",
      );
  }
  if (timeline(p.scenes).reduce((n, e) => n + e.duration, 0) > 300)
    throw new AppError(400, "首版导出最多五分钟，请精简分镜。");
}
export async function exportMovie(
  ctx: JobContext,
  p: Project,
  renderer?: VisualRenderer,
  preview = false,
) {
  assertActive(ctx.signal);
  productionExportGate(ctx.store,p,ctx.job,renderer);
  await validateExport(ctx, p);
  assertActive(ctx.signal);
  if (!renderer) throw new AppError(503, "隔离画面服务未就绪。");
  return renderMovie(ctx, p, renderer, preview);
}
