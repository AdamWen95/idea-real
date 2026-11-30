import type { ProviderConfig } from "../shared/schema.js";
import { AppError, UncertainError } from "./errors.js";
export function endpoint(config: ProviderConfig, suffix: string): string {
  let url: URL;
  try {
    url = new URL(config.baseUrl);
  } catch {
    throw new AppError(400, "请填写完整的服务地址。");
  }
  if (url.username || url.password || url.search || url.hash)
    throw new AppError(400, "服务地址不能包含凭据、查询参数或片段。");
  if (!["http:", "https:"].includes(url.protocol))
    throw new AppError(400, "仅支持 HTTP/HTTPS 服务。");
  return `${url.href.replace(/\/$/, "")}/${suffix}`;
}
export async function providerRequest(
  config: ProviderConfig,
  key: string,
  suffix: string,
  body: unknown,
  signal: AbortSignal,
  binary = false,
  timeout = 120000,
): Promise<{ data: unknown; requestId?: string }> {
  const url = endpoint(config, suffix);
  if (!config.enabled || !config.model)
    throw new AppError(400, "请先启用并配置模型服务。");
  signal.throwIfAborted();
  let requestId: string | undefined;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
      redirect: "error",
    });
    const id = response.headers.get("x-request-id");
    requestId = id && /^[\w.:-]{1,150}$/.test(id) ? id : undefined;
    if (!response.ok) {
      await response.body?.cancel();
      throw new AppError(
        502,
        `模型服务返回 HTTP ${response.status}；未自动重试。`,
        "PROVIDER_HTTP",
      );
    }
    const limit = binary ? 20 * 1024 * 1024 : 2 * 1024 * 1024;
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (response.body)
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > limit) {
          throw new AppError(502, "服务响应超过大小限制。", "PROVIDER_INVALID");
        }
        chunks.push(chunk);
      }
    const raw = Buffer.concat(chunks);
    let data: unknown = raw;
    if (!binary) {
      try {
        data = JSON.parse(raw.toString("utf8"));
      } catch {
        throw new AppError(
          502,
          "服务返回的内容不是有效 JSON。",
          "PROVIDER_INVALID",
        );
      }
    }
    return { data, requestId };
  } catch (e) {
    const error = e instanceof AppError ? e : new UncertainError();
    error.providerRequestId = requestId;
    throw error;
  }
}
