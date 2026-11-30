import { z } from "zod";
import type { SpeechProviderConfig } from "../shared/schema.js";
import { endpoint } from "./providers.js";
import { AppError, UncertainError, assertActive } from "./errors.js";

const Chunk = z.object({
  request_id: z.string().optional(),
  code: z.string().optional(),
  status_code: z.number().optional(),
  output: z
    .object({
      finish_reason: z.string().nullable().optional(),
      audio: z.object({ data: z.string().nullable().optional() }),
    })
    .optional(),
  usage: z
    .object({ characters: z.number().int().nonnegative().optional() })
    .optional(),
});
const invalid = () =>
  new AppError(
    502,
    "百炼语音返回的音频数据或协议无效；未自动重试。",
    "PROVIDER_INVALID",
  );
export async function qwenSpeech(
  config: SpeechProviderConfig,
  key: string,
  text: string,
  signal: AbortSignal,
  timeout = 120000,
) {
  if (!config.enabled || !key || !config.model || !config.voice)
    throw new AppError(
      400,
      "请启用百炼语音并填写模型、音色和该地域的 API Key。",
    );
  if (!text.trim() || [...text].length > 600)
    throw new AppError(
      400,
      "百炼配音每个完整句子最多600字符，请先在逐句编辑中分句。",
    );
  if (!/^qwen3-tts-flash(?:-\d{4}-\d{2}-\d{2})?$/.test(config.model))
    throw new AppError(
      400,
      "此适配支持 qwen3-tts-flash 及其日期快照，请填写非实时模型。",
    );
  assertActive(signal);
  let requestId: string | undefined, characters: number | undefined;
  const safeId = (id: string | null | undefined) =>
    id && /^[\w.:-]{1,150}$/.test(id) && !id.includes(key) ? id : undefined;
  try {
    const response = await fetch(
      endpoint(config, "services/aigc/multimodal-generation/generation"),
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
        headers: {
          "content-type": "application/json",
          Authorization: `Bearer ${key}`,
          "X-DashScope-SSE": "enable",
        },
        body: JSON.stringify({
          model: config.model,
          input: { text, voice: config.voice, language_type: "Chinese" },
        }),
      },
    );
    requestId = safeId(response.headers.get("x-request-id"));
    if (!response.ok) {
      await response.body?.cancel();
      throw new AppError(
        502,
        `百炼语音返回 HTTP ${response.status}；未自动重试。`,
        "PROVIDER_HTTP",
      );
    }
    if (
      !response.headers
        .get("content-type")
        ?.toLowerCase()
        .includes("text/event-stream") ||
      !response.body
    ) {
      await response.body?.cancel();
      throw invalid();
    }
    const chunks: Buffer[] = [],
      decoder = new TextDecoder("utf-8", { fatal: true });
    let pending = "",
      wireBytes = 0,
      audioBytes = 0,
      events = 0,
      finished = false;
    const consume = (block: string) => {
      const data = block
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trimStart())
        .join("\n");
      if (!data || data === "[DONE]") return;
      if (++events > 4096) throw invalid();
      let row: z.infer<typeof Chunk>;
      try {
        row = Chunk.parse(JSON.parse(data));
      } catch {
        throw invalid();
      }
      requestId = safeId(row.request_id) ?? requestId;
      if (row.code || (row.status_code !== undefined && row.status_code >= 400))
        throw new AppError(
          502,
          "百炼语音返回服务错误，请核对调用记录；未自动重试。",
          "PROVIDER_HTTP",
        );
      if (!row.output) throw invalid();
      const audio = row.output.audio.data;
      if (audio) {
        if (
          finished ||
          audio.length % 4 ||
          !/^[A-Za-z0-9+/]*={0,2}$/.test(audio)
        )
          throw invalid();
        const bytes = Buffer.from(audio, "base64");
        audioBytes += bytes.length;
        if (audioBytes > 24000 * 2 * 120)
          throw new AppError(
            413,
            "百炼单句音频超过120秒限制。",
            "PROVIDER_INVALID",
          );
        chunks.push(bytes);
      }
      if (row.usage?.characters !== undefined)
        characters = row.usage.characters;
      if (row.output.finish_reason === "stop") finished = true;
      else if (row.output.finish_reason && row.output.finish_reason !== "null")
        throw invalid();
    };
    for await (const bytes of response.body) {
      wireBytes += bytes.length;
      if (wireBytes > 20 * 1024 * 1024) throw invalid();
      pending += decoder.decode(bytes, { stream: true });
      let match: RegExpExecArray | null;
      while ((match = /\r?\n\r?\n/.exec(pending))) {
        consume(pending.slice(0, match.index));
        pending = pending.slice(match.index + match[0].length);
      }
      if (pending.length > 2 * 1024 * 1024) throw invalid();
    }
    pending += decoder.decode();
    if (pending.trim()) consume(pending);
    if (!finished)
      throw new UncertainError(
        "百炼语音连接结束但未收到完成标记，请先核对服务记录。",
      );
    if (!audioBytes || audioBytes % 2) throw invalid();
    const header = Buffer.alloc(44);
    header.write("RIFF", 0);
    header.writeUInt32LE(36 + audioBytes, 4);
    header.write("WAVEfmt ", 8);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(24000, 24);
    header.writeUInt32LE(48000, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write("data", 36);
    header.writeUInt32LE(audioBytes, 40);
    return { data: Buffer.concat([header, ...chunks]), requestId, characters };
  } catch (e) {
    const error =
      e instanceof AppError
        ? e
        : new UncertainError(
            "百炼语音连接中断，可能已计费，请先核对服务记录再继续。",
          );
    error.providerRequestId = requestId;
    throw error;
  }
}
