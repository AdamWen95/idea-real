import type { Store } from "../store.js";
import type { Project, Job } from "../../shared/schema.js";
import { ProductionRecords } from "./records.js";
import { AppError } from "../errors.js";
import type { VisualRenderer } from "../visuals/render.js";
import { filmSignature } from "./film-check.js";
export function productionExportGate(
  store: Store,
  p: Project,
  job: Job,
  renderer?: VisualRenderer,
) {
  const latest = new ProductionRecords(store).list(p.id)[0];
  if (!latest) return;
  if (
    job.kind === "export" &&
    (!latest.reviewedAt ||
      latest.exportJobId !== job.id ||
      job.payload.productionId !== latest.id ||
      latest.revision !== p.revision ||
      !renderer ||
      job.payload.productionSignature !== latest.signature ||
      (job.payload.playbackRate ?? 1) !== (latest.reviewedPlaybackRate ?? 1) ||
      filmSignature(renderer, p.id) !== latest.signature)
  )
    throw new AppError(
      409,
      "请在整片制作中观看当前预览并确认后，再发起正式导出。",
      "PRODUCTION_REVIEW_REQUIRED",
    );
}
