import { randomUUID } from "node:crypto";
import type {
  ProviderConfig,
  SpeechProviderConfig,
  CallRecord,
} from "../shared/schema.js";
import { qwenSpeech } from "./qwen-speech.js";
import { z } from "zod";
import { providerRequest } from "./providers.js";
import type { JobContext } from "./job-context.js";
import { AppError, UncertainError } from "./errors.js";
import {
  assertProductionActive,
  reserveProduction,
  settleProduction,
} from "./production/budget.js";
import { checkSpeechProfile } from "./production/speech-profile.js";
import { transaction } from "./visuals/initialize.js";
export async function callProvider(
  ctx: JobContext,
  kind: "text" | "speech",
  config: ProviderConfig,
  key: string,
  body: unknown,
  characters?: number,
  fingerprint?: string,
) {
  const parent = assertProductionActive(ctx.store, ctx.job.id);
  if (parent && kind === "speech") checkSpeechProfile(ctx.store, parent);
  if (kind === "speech" && fingerprint) {
    const cached = ctx.store.db
      .prepare(
        "SELECT audio FROM speech_responses WHERE projectId=? AND fingerprint=?",
      )
      .get(ctx.job.projectId, fingerprint);
    if (cached) return Buffer.from(cached.audio as Uint8Array);
  }
  const text =
    kind === "speech"
      ? z.object({ input: z.string().min(1) }).parse(body).input
      : "";
  // UTF-8 bytes conservatively cover the current Chinese/Latin billing units.
  const reservedCharacters =
    kind === "speech" ? Buffer.byteLength(text, "utf8") : 0;
  const call: CallRecord = {
    id: randomUUID(),
    jobId: ctx.job.id,
    projectId: ctx.job.projectId,
    provider: kind,
    status: "started",
    cost: null,
    currency: config.currency,
    characters: kind === "speech" ? undefined : characters,
    createdAt: new Date().toISOString(),
  };
  transaction(ctx.store.db, () => {
    if (parent)
      reserveProduction(ctx.store, ctx.job.id, {
        id: call.id,
        model: config.model,
        kind: kind === "speech" ? "speech" : "model",
        reservedTokens:
          kind === "speech"
            ? 0
            : z.object({ max_tokens: z.number() }).parse(body).max_tokens,
        reservedCharacters,
        reservedCost:
          config.inputPrice == null
            ? null
            : (reservedCharacters * config.inputPrice) / 1e6,
        currency: config.currency,
      });
    ctx.store.saveCall(call);
  });
  const start = Date.now();
  let persisted = false;
  try {
    const nativeSpeech =
      kind === "speech" &&
      (config as Partial<SpeechProviderConfig>).protocol === "dashscope";
    const response = nativeSpeech
      ? await qwenSpeech(
          config as SpeechProviderConfig,
          key,
          z.object({ input: z.string().min(1) }).parse(body).input,
          ctx.signal,
        )
      : await providerRequest(
          config,
          key,
          kind === "text" ? "chat/completions" : "audio/speech",
          body,
          ctx.signal,
          kind === "speech",
        );
    call.status = "completed";
    call.requestId = response.requestId;
    if ("characters" in response && typeof response.characters === "number")
      call.characters = response.characters;
    else if (kind === "speech" && !nativeSpeech) call.characters = characters;
    if (kind === "text") {
      const usage = (
        response.data as {
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        }
      ).usage;
      if (Number.isFinite(usage?.prompt_tokens) && usage!.prompt_tokens! >= 0)
        call.inputTokens = usage!.prompt_tokens;
      if (
        Number.isFinite(usage?.completion_tokens) &&
        usage!.completion_tokens! >= 0
      )
        call.outputTokens = usage!.completion_tokens;
      if (
        config.inputPrice !== null &&
        config.outputPrice !== null &&
        call.inputTokens !== undefined &&
        call.outputTokens !== undefined
      )
        call.cost =
          (call.inputTokens * config.inputPrice +
            call.outputTokens * config.outputPrice) /
          1e6;
    } else if (config.inputPrice !== null && call.characters !== undefined)
      call.cost = (call.characters * config.inputPrice) / 1e6;
    call.elapsedMs = Date.now() - start;
    transaction(ctx.store.db, () => {
      if (kind === "speech" && fingerprint)
        ctx.store.db
          .prepare("INSERT INTO speech_responses VALUES(?,?,?,?)")
          .run(
            ctx.job.projectId,
            fingerprint,
            call.id,
            response.data as Buffer,
          );
      ctx.store.saveCall(call);
      settleProduction(ctx.store, call.id, call);
    });
    persisted = true;
    return response.data;
  } catch (e) {
    if (call.status === "completed")
      throw new UncertainError(
        "服务已返回，但本地保存失败。请检查磁盘并核对原请求后继续。",
      );
    call.status = e instanceof UncertainError ? "uncertain" : "failed";
    if (e instanceof AppError) call.requestId = e.providerRequestId;
    throw e;
  } finally {
    call.elapsedMs = Date.now() - start;
    if (!persisted && call.status !== "completed")
      transaction(ctx.store.db, () => {
        ctx.store.saveCall(call);
        settleProduction(ctx.store, call.id, call);
      });
  }
}
