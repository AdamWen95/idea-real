import { randomUUID } from "node:crypto";
import { providerRequest } from "../providers.js";
import { getKey } from "../settings.js";
import { AppError, UncertainError } from "../errors.js";
import { reserveProduction } from '../production/budget.js';
import { hash, directorConfig } from "./config.js";
import {
  buildDirectorRequest,
  directorUsage,
  parseDirectorResponse,
} from "./protocol.js";
import type { DirectorRecords } from "./records.js";
import type {
  DirectorRun,
  DirectorMessage,
  DirectorAttempt,
} from "../../shared/director.js";
export type RequestPorts = {
  request?: typeof providerRequest;
  key?: (signal: AbortSignal) => Promise<string>;
};
// Scrub every provider string before persistence. Only opaque reasoning is retained.
function scrub(value: unknown, key: string): unknown {
  if (typeof value === "string")
    return key ? value.split(key).join("[REDACTED]") : value;
  if (Array.isArray(value)) return value.map((v) => scrub(v, key));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, scrub(v, key)]),
    );
  return value;
}
export async function directorRequest(
  records: DirectorRecords,
  r: DirectorRun,
  signal: AbortSignal,
  ports: RequestPorts,
  context: unknown,
): Promise<{ message: DirectorMessage; attempt: DirectorAttempt }> {
  if (directorConfig(records.store).configHash !== r.configHash)
    throw new AppError(
      409,
      "模型或凭据配置已变化，请结束原任务后创建新任务。",
      "CONFIG_CHANGED",
    );
  const role = r.phase === "visuals" ? "author" : "director";
  if (!r.provider.enabled || !r.roles[role].model || !r.roles[role].tools)
    throw new AppError(
      400,
      "请在导演设置中选择支持工具调用的模型，并确认该能力。",
      "CONFIG_REQUIRED",
    );
  const config = { ...r.provider, model: r.roles[role].model };
  if (config.model !== r.provider.model) {
    config.inputPrice = null;
    config.outputPrice = null;
  }
  const { suffix, body } = buildDirectorRequest(r, config.model, context);
  if (JSON.stringify(body).length > 160000)
    throw new AppError(
      400,
      "本次上下文超过 16 万字符，请减少资料或结束后拆分制作。",
      "CONTEXT_LIMIT",
    );
  const key = await (ports.key
    ? ports.key(signal)
    : getKey(records.store, "text"));
  signal.throwIfAborted();
  const current = records.get(r.id);
  if (current.status !== "running")
    throw new AppError(409, "运行已暂停。", "PAUSED");
  if (records.store.project(r.projectId).revision !== r.projectRevision)
    throw new AppError(409, "项目版本已变化。", "REVISION_CONFLICT");
  if (directorConfig(records.store).configHash !== r.configHash)
    throw new AppError(409, "模型配置已变化。", "CONFIG_CHANGED");
  const attempt: DirectorAttempt = {
    id: randomUUID(),
    runId: r.id,
    role,
    model: config.model,
    requestHash: hash(body),
    status: "started",
    cost: null,
    currency: config.currency,
    createdAt: new Date().toISOString(),
  };
  records.transaction(() => {
    if (records.attempts(r.id).length >= current.budget.maxCalls)
      throw new AppError(409, "本次授权调用次数已用完。", "BUDGET_EXHAUSTED");
    reserveProduction(records.store,r.id,{id:attempt.id,model:attempt.model,reservedTokens:r.budget.maxOutputTokens});
    records.attempt(attempt);
    records.event(
      r.id,
      "request",
      `${role === "author" ? "画面作者" : "导演"}开始第 ${records.attempts(r.id).length} 次调用。`,
    );
  });
  const start = Date.now();
  try {
    const response = await (ports.request ?? providerRequest)(
      config,
      key,
      suffix,
      body,
      signal,
    );
    attempt.requestId =
      String(scrub(response.requestId ?? "", key)) || undefined;
    const data = scrub(response.data, key);
    const usage = directorUsage(data, r.roles.protocol === "responses");
    attempt.inputTokens = usage.input;
    attempt.outputTokens = usage.output;
    if (
      config.inputPrice !== null &&
      config.outputPrice !== null &&
      attempt.inputTokens !== undefined &&
      attempt.outputTokens !== undefined
    )
      attempt.cost =
        (attempt.inputTokens * config.inputPrice +
          attempt.outputTokens * config.outputPrice) /
        1e6;
    const message = parseDirectorResponse(
      data,
      r.roles.protocol === "responses",
    );
    attempt.status = "completed";
    return { message, attempt };
  } catch (e) {
    attempt.status = e instanceof UncertainError ? "uncertain" : "failed";
    attempt.errorCode = e instanceof AppError ? e.code : "REQUEST_FAILED";
    if (e instanceof AppError && e.providerRequestId)
      attempt.requestId = String(scrub(e.providerRequestId, key));
    throw e;
  } finally {
    attempt.elapsedMs = Date.now() - start;
    // A successful attempt is committed atomically with its consumable response below.
    if (attempt.status !== "completed") records.attempt(attempt);
  }
}
export function persistResponse(
  records: DirectorRecords,
  id: string,
  response: { message: DirectorMessage; attempt: DirectorAttempt },
  signal: AbortSignal,
) {
  return records.transaction(() => {
    let r = records.get(id);
    const { message, attempt } = response;
    if (signal.aborted || r.status !== "running") {
      records.attempt(attempt);
      records.event(
        id,
        "late_response",
        "暂停或取消后到达的模型结果已记录，未执行其操作。",
      );
      return undefined;
    }
    if (records.store.project(r.projectId).revision !== r.projectRevision) {
      records.attempt(attempt);
      records.save({
        ...r,
        status: "stale",
        message: "项目版本已变化，迟到的模型结果未应用。",
      });
      records.event(id, "stale", "项目新编辑已保留。 ");
      return undefined;
    }
    const call = message.tool_calls?.[0];
    if (
      call &&
      r.messages.some((m) => m.tool_calls?.some((c) => c.id === call.id))
    ) {
      records.attempt({
        ...attempt,
        status: "failed",
        errorCode: "DUPLICATE_TOOL",
      });
      records.save({
        ...r,
        status: "failed",
        message: "服务返回重复的工具调用 ID，未执行。",
      });
      records.event(id, "tool_error", "重复工具调用未执行。");
      return undefined;
    }
    records.attempt(attempt);
    r = records.save({
      ...r,
      messages: [...r.messages, message],
      pending: call,
      status: call ? "running" : "awaiting_user",
      message: message.content || "模型未提交可执行操作，请补充要求后继续。",
    });
    if (!call) records.event(id, "message", r.message);
    return r;
  });
}
