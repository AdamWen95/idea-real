import type { Store } from "../store.js";
import { AppError } from "../errors.js";
import type { QualityRun } from "../../shared/quality.js";
export function assertNoKnownQualityErrors(store: Store, programId: string) {
  const runs = store.db
    .prepare(
      "SELECT body FROM quality_runs WHERE projectId=(SELECT projectId FROM scene_programs WHERE id=?) ORDER BY rowid DESC",
    )
    .all(programId)
    .map((row) => JSON.parse(String(row.body)) as QualityRun);
  if (
    runs.some(
      (r) =>
        r.currentProgramId === programId &&
        ["ready", "running", "paused", "uncertain"].includes(r.status),
    )
  )
    throw new AppError(
      409,
      "此画面的质检或修复尚未结束，请等待完成或明确取消。",
      "QUALITY_PENDING",
    );
  const reports = runs.flatMap((r) =>
    r.reports.filter((report) => report.programId === programId),
  );
  const latest = reports.sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  )[0];
  if (latest?.issues.some((i) => i.severity === "error"))
    throw new AppError(
      409,
      "此画面存在未解决的质检错误，请修复并重新检查后接纳或导出。",
      "QUALITY_ERRORS",
    );
}
