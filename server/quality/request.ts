import { randomUUID } from "node:crypto";
import { providerRequest } from "../providers.js";
import { getKey } from "../settings.js";
import { directorConfig, hash } from "../agent/config.js";
import { directorUsage } from "../agent/protocol.js";
import { AppError, UncertainError } from "../errors.js";
import type { QualityRecords } from "./records.js";
import type { QualityAttempt } from "../../shared/quality.js";
import { qualityBody, qualityResponse } from "./protocol.js";
import { reserveProduction } from '../production/budget.js';
export type QualityPorts = {
  request?: typeof providerRequest;
  key?: (signal: AbortSignal) => Promise<string>;
};
export async function qualityRequest(
  records: QualityRecords,
  id: string,
  role: "reviewer" | "author",
  prompt: string,
  images: string[],
  signal: AbortSignal,
  ports: QualityPorts = {},
) {
  let r = records.get(id);
  const verify = () => {
    signal.throwIfAborted();
    r = records.get(id);
    if (r.deadline !== undefined && Date.now() >= r.deadline)
      throw new AppError(
        409,
        "质检运行时间已到期，保存的响应未应用。",
        "BUDGET_EXHAUSTED",
      );
    const head = records.store.db
      .prepare(
        "SELECT version,draftId FROM scene_visual_heads WHERE projectId=? AND sceneId=?",
      )
      .get(r.projectId, r.sceneId);
    if (
      r.status !== "running" ||
      records.store.project(r.projectId).revision !== r.revision ||
      head?.version !== r.headVersion ||
      head?.draftId !== r.currentProgramId
    )
      throw new AppError(
        409,
        "页面或质检状态已变化，未发起或应用模型请求。",
        "QUALITY_STALE",
      );
    if (directorConfig(records.store).configHash !== r.configHash)
      throw new AppError(409, "服务配置已变化。", "QUALITY_STALE");
  };
  verify();
  if (r.pending?.role === role) return r.pending.result;
  const config = directorConfig(records.store),
    model = config.roles[role].model;
  if (r.configHash !== config.configHash)
    throw new AppError(
      409,
      "服务配置已变化，请结束后重新检查。",
      "CONFIG_CHANGED",
    );
  if (
    !config.provider.enabled ||
    !model ||
    (role === "reviewer" && !config.roles.reviewer.vision)
  )
    throw new AppError(
      400,
      "请先配置支持图像输入的评审模型。",
      "CONFIG_REQUIRED",
    );
  if (prompt.length > 160000)
    throw new AppError(400, "质检上下文超过限制。", "CONTEXT_LIMIT");
  const request = qualityBody(
      config.roles,
      model,
      r.budget.maxOutputTokens,
      prompt,
      images,
      role,
    ),
    bodyBytes = Buffer.byteLength(JSON.stringify(request.body));
  if (bodyBytes > 8 * 1024 * 1024)
    throw new AppError(400, "本次截图超过 8MB，请减少图片。", "CONTEXT_LIMIT");
  const key = await (ports.key
    ? ports.key(signal)
    : getKey(records.store, "text"));
  signal.throwIfAborted();
  verify();
  r = records.get(id);
  if (
    r.status !== "running" ||
    records.store.project(r.projectId).revision !== r.revision
  )
    throw new AppError(409, "质检已停止或项目已变化。", "REVISION_CONFLICT");
  const attempts = records.attempts(id),
    used = attempts.reduce(
      (n, a) => n + (a.outputTokens ?? a.reservedTokens),
      0,
    );
  if (
    attempts.length >= r.budget.maxCalls ||
    used + r.budget.maxOutputTokens > r.budget.totalOutputTokens ||
    Date.now() > r.deadline!
  )
    throw new AppError(
      409,
      "质检调用、Token 或时间额度已用完。",
      "BUDGET_EXHAUSTED",
    );
  const price = model === config.provider.model ? config.provider : undefined;
  if (r.budget.maxCost !== null) {
    if (
      price?.inputPrice == null ||
      price?.outputPrice == null ||
      attempts.some((a) => a.cost === null)
    )
      throw new AppError(
        409,
        "缺少完整价格或用量，无法保证金额上限。",
        "BUDGET_EXHAUSTED",
      );
    const reserve =
      (bodyBytes * price.inputPrice +
        r.budget.maxOutputTokens * price.outputPrice) /
      1e6;
    if (attempts.reduce((n, a) => n + a.cost!, 0) + reserve > r.budget.maxCost)
      throw new AppError(
        409,
        "下一次请求的保守金额预留超过授权。",
        "BUDGET_EXHAUSTED",
      );
  }
  const a: QualityAttempt = {
    id: randomUUID(),
    runId: id,
    role,
    model,
    status: "started",
    requestHash: hash(request.body),
    reservedTokens: r.budget.maxOutputTokens,
    cost: null,
    createdAt: new Date().toISOString(),
  };
  reserveProduction(records.store,id,{id:a.id,model:a.model,reservedTokens:a.reservedTokens});
  records.attempt(a);
  records.event(
    id,
    `${role === "reviewer" ? "截图评审" : "页面修复"}：第 ${attempts.length + 1} 次请求。`,
  );
  const started = Date.now();
  try {
    const response = await (ports.request ?? providerRequest)(
      { ...config.provider, model },
      key,
      request.suffix,
      request.body,
      signal,
      false,
      Math.min(120000, Math.max(1, r.deadline! - Date.now())),
    );
    a.requestId = response.requestId;
    const sanitized = JSON.parse(
      JSON.stringify(response.data)
        .split(key || "\u0000never")
        .join("[REDACTED]"),
    );
    const usage = directorUsage(
      sanitized,
      config.roles.protocol === "responses",
    );
    a.inputTokens = usage.input;
    a.outputTokens = usage.output;
    if (
      price?.inputPrice != null &&
      price?.outputPrice != null &&
      usage.input !== undefined &&
      usage.output !== undefined
    )
      a.cost =
        (usage.input * price.inputPrice + usage.output * price.outputPrice) /
        1e6;
    const result = qualityResponse(
      sanitized,
      config.roles.protocol === "responses",
    );
    a.status = "completed";
    signal.throwIfAborted();
    if (records.get(id).status !== "running")
      throw new AppError(409, "迟到响应已记录，未应用。", "CANCELLED");
    records.store.db.exec("BEGIN IMMEDIATE");
    try {
      records.attempt(a);
      records.save({
        ...records.get(id),
        pending: { role, result },
        message: "模型响应已保存，等待校验。",
      });
      records.store.db.exec("COMMIT");
    } catch (e) {
      records.store.db.exec("ROLLBACK");
      throw e;
    }
    return result;
  } catch (e) {
    if (a.status !== "completed")
      a.status = e instanceof UncertainError ? "uncertain" : "failed";
    a.errorCode = e instanceof AppError ? e.code : "MODEL_INVALID";
    if (e instanceof AppError && e.providerRequestId)
      a.requestId = e.providerRequestId
        .split(key || "\u0000never")
        .join("[REDACTED]");
    throw e;
  } finally {
    a.elapsedMs = Date.now() - started;
    records.attempt(a);
  }
}
