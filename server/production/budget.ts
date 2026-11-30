import type { Store } from "../store.js";
import { AppError } from "../errors.js";
import { transaction } from "../visuals/initialize.js";
import { ProductionRecords } from "./records.js";
import type { ProductionAttempt } from "../../shared/production.js";
import { productionUsage } from "../../shared/production-usage.js";
export function assertProductionActive(store: Store, childId: string) {
  const link = store.db
    .prepare("SELECT parentId FROM production_children WHERE childId=?")
    .get(childId);
  if (!link) return;
  const r = new ProductionRecords(store).get(String(link.parentId));
  if (r.status !== "running")
    throw new AppError(
      409,
      "整片任务已暂停，旧结果未应用。",
      "PRODUCTION_STOPPED",
    );
  if (r.deadline && Date.now() >= r.deadline)
    throw new AppError(409, "整片运行时间额度已用完。", "BUDGET_EXHAUSTED");
  return r;
}
export function reserveProduction(
  store: Store,
  childId: string,
  input: Pick<
    ProductionAttempt,
    | "id"
    | "model"
    | "reservedTokens"
    | "kind"
    | "reservedCharacters"
    | "reservedCost"
    | "currency"
  >,
) {
  return transaction(store.db, () => {
    const link = store.db
      .prepare("SELECT parentId FROM production_children WHERE childId=?")
      .get(childId);
    if (!link) return;
    const records = new ProductionRecords(store),
      r = records.get(String(link.parentId)),
      attempts = records.attempts(r.id);
    if (r.status !== "running")
      throw new AppError(
        409,
        "整片任务已停止，未发起新调用。",
        "PRODUCTION_STOPPED",
      );
    if (r.deadline && Date.now() >= r.deadline)
      throw new AppError(409, "整片时间额度已用完。", "BUDGET_EXHAUSTED");
    if (attempts.some((a) => a.status === "uncertain" && !a.acknowledgedAt))
      throw new AppError(
        409,
        "请先核对整片任务中的不确定调用。",
        "ACK_REQUIRED",
      );
    const usage = productionUsage(attempts);
    if (
      attempts.length >= r.budget.maxCalls ||
      input.reservedTokens > r.budget.maxOutputTokens ||
      usage.tokens + input.reservedTokens > r.budget.totalOutputTokens ||
      (input.kind === "speech" &&
        (usage.speechCalls >= (r.budget.maxSpeechCalls ?? 0) ||
          usage.characters + (input.reservedCharacters ?? 0) >
            (r.budget.maxSpeechCharacters ?? 0) ||
          (r.budget.maxSpeechCost != null &&
            (input.reservedCost == null ||
              usage.unknownSpeechCost ||
              usage.speechCost + input.reservedCost >
                r.budget.maxSpeechCost + 1e-10))))
    )
      throw new AppError(
        409,
        "整片调用、Token 或配音额度不足，请调整授权后继续。",
        "BUDGET_EXHAUSTED",
      );
    const a: ProductionAttempt = {
      ...input,
      parentId: r.id,
      childId,
      status: "started",
      createdAt: new Date().toISOString(),
    };
    store.db
      .prepare("INSERT INTO production_attempts VALUES(?,?,?)")
      .run(a.id, r.id, JSON.stringify(a));
  });
}
export function settleProduction(
  store: Store,
  id: string,
  fields: Partial<ProductionAttempt>,
) {
  const row = store.db
    .prepare("SELECT body FROM production_attempts WHERE id=?")
    .get(id);
  if (!row) return;
  const before: ProductionAttempt = JSON.parse(String(row.body));
  store.db.prepare("UPDATE production_attempts SET body=? WHERE id=?").run(
    JSON.stringify({
      ...before,
      ...fields,
      id: before.id,
      parentId: before.parentId,
      childId: before.childId,
      reservedTokens: before.reservedTokens,
      reservedCharacters: before.reservedCharacters,
      reservedCost: before.reservedCost,
      kind: before.kind,
    }),
    id,
  );
}
