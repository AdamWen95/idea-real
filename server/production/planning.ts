import { randomUUID } from "node:crypto";
import type { ProductionRecords } from "./records.js";
import type { DirectorService } from "../agent/service.js";
import type { ProductionPages } from "./pages.js";
import { canResumeChildren, resumeDirector } from "./recovery.js";
import { transaction } from "../visuals/initialize.js";
import { AppError } from "../errors.js";
export async function prepareProduction(
  records: ProductionRecords,
  director: DirectorService,
  pages: ProductionPages,
  id: string,
  signal: AbortSignal,
) {
  let r = canResumeChildren(records, id);
  if (!r.plannerId) {
    transaction(records.store.db, () => {
      const child = director.create(
        r.projectId,
        {
          requestId: randomUUID(),
          revision: r.revision,
          brief: r.brief,
          budget: { maxCalls: 30, maxOutputTokens: r.budget.maxOutputTokens },
        },
        { parentId: id, mode: "planning" },
      );
      records.link(id, child.id, "director");
      director.records.save({...child,playbackRate:r.defaultPlaybackRate ?? 1,
        messages:r.instruction ? [...child.messages,{role:'user',content:r.instruction}] : child.messages});
      r = records.patch(id, { plannerId: child.id });
    });
  }
  let child = director.records.get(r.plannerId!);
  if (child.status === "awaiting_approval") {
    records.patch(id, {
      status: "awaiting_approval",
      message: "请审阅并确认导演提出的具体分镜。",
    });
    return false;
  }
  if (child.status !== "completed") {
    if (
      [
        "ready",
        "paused",
        "failed",
        "budget_exhausted",
        "uncertain",
        "awaiting_user",
      ].includes(child.status)
    )
      await resumeDirector(records,director,id,child.id);
    child = (await pages.wait(
      id,
      child.id,
      "director",
      signal,
    )) as typeof child;
  }
  r = canResumeChildren(records, id);
  records.patch(id, { revision: child.projectRevision });
  if (child.status === "awaiting_approval") {
    records.patch(id, {
      status: "awaiting_approval",
      message: "请审阅并确认导演提出的具体分镜。",
    });
    return false;
  }
  if (child.status !== "completed")
    throw new AppError(
      409,
      child.message,
      child.status === "uncertain"
        ? "ACK_REQUIRED"
        : child.status === "budget_exhausted"
          ? "BUDGET_EXHAUSTED"
          : "PLANNING_ATTENTION",
    );
  records.patch(id, {
    phase: "pages",
    speechPreparedRevision: child.projectRevision,
    message: "旁白、实测配音和整片约定已准备，开始逐页制作。",
  });
  return true;
}
