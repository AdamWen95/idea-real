import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { ProductionRecords } from "./records.js";
import type { VisualRenderer } from "../visuals/render.js";
import {
  reserveProduction,
  settleProduction,
  assertProductionActive,
} from "./budget.js";
import { directorConfig } from "../agent/config.js";
import { getKey } from "../settings.js";
import { providerRequest } from "../providers.js";
import { qualityBody, qualityResponse } from "../quality/protocol.js";
import { directorUsage } from "../agent/protocol.js";
import { QualityRecords } from "../quality/records.js";
import { pageContext } from "../quality/prompts.js";
import { visualStoryReviewGuide } from "../../shared/style-packs/guides.js";
import { AppError, UncertainError } from "../errors.js";
import { filmSampleFrames, filmSampleImage } from "./film-samples.js";
const Result = z
  .object({
    summary: z.string().max(2000),
    issues: z
      .array(
        z
          .object({
            message: z.string().max(800),
            severity: z.enum(["judgment", "suggestion", "uncertain"]),
            sceneId: z.string().uuid().optional(),
          })
          .strict(),
      )
      .max(30),
  })
  .strict();
export async function reviewFilm(
  records: ProductionRecords,
  renderer: VisualRenderer,
  id: string,
  signal: AbortSignal,
  ports: {
    request?: typeof providerRequest;
    key?: (signal: AbortSignal) => Promise<string>;
  } = {},
) {
  let r = records.get(id);
  assertProductionActive(records.store, id);
  if (r.pendingReview) return Result.parse(r.pendingReview);
  const config = directorConfig(records.store);
  if (config.configHash !== r.configHash || !config.roles.reviewer.vision)
    throw new AppError(
      409,
      "评审模型配置已变化或没有图像能力。",
      "CONFIG_CHANGED",
    );
  const pages = r.pages.map((p) => {
    const q = new QualityRecords(records.store).get(p.qualityId!),
      report = q.reports.find((x) => x.id === p.reportId)!;
    return {
      page: p,
      frames: filmSampleFrames(report.frames),
      context: pageContext(
        renderer,
        renderer.repo.program(p.programId!, r.projectId),
      ),
    };
  });
  if (pages.length > 8)
    throw new AppError(400, "整片视觉检查最多 8 页，请拆分。");
  const images = [];
  for (const p of pages) {
    const pixels = [];
    for (const frame of p.frames)
      pixels.push(
        (await renderer.sandbox.artifact(frame.runId, frame.artifactId)).bytes,
      );
    images.push(
      "data:image/png;base64," +
        (await filmSampleImage(pixels)).toString("base64"),
    );
  }
  const prompt = `${visualStoryReviewGuide}\nissues 只列实际需要处理的问题或抽样覆盖限制；正常表现与正面评价放入 summary，不得作为 judgment 问题。judgment 专用于有画面证据的错误、遮挡、内容矛盾或缺失；美术偏好和可提升之处列 suggestion，无法确定的动态列 uncertain。没有实际问题时 issues 可以为空。你正在审阅知识讲解整片，图片按页面顺序，每张图是同一页最多三个真实采样帧，从上到下按时间排列，时间见sampleTimes。结合以下简报、全部旁白及引用来源，检查叙事顺序、重复或缺失、视觉一致性、开场引入与结尾收束、主题结论是否得到支持。不得编造事实、数字或来源。抽样不能证明所有帧，无法判断列uncertain；不能因为结束帧中的物体已移出容器就断言缺少进出动画，应对照过程帧及其时间。确实可见的问题列judgment，未覆盖的动态过程列uncertain，建议不要升级为事实错误。仅返回 JSON {"summary":"整片评价","issues":[{"message":"问题与依据","severity":"judgment/suggestion/uncertain","sceneId":"相关页ID，可省略"}]}。${JSON.stringify({ brief: r.brief, pages: pages.map((p) => ({ sceneId: p.page.sceneId, sampleTimes: p.frames.map((f) => f.time), ...p.context })) })}`;
  if (prompt.length > 160000)
    throw new AppError(400, "整片评审资料过长，请减少资料。");
  const key = await (ports.key
    ? ports.key(signal)
    : getKey(records.store, "text"));
  signal.throwIfAborted();
  assertProductionActive(records.store, id);
  const model = config.roles.reviewer.model,
    request = qualityBody(
      config.roles,
      model,
      r.budget.maxOutputTokens,
      prompt,
      images,
    ),
    aid = randomUUID(),
    started = Date.now();
  if (Buffer.byteLength(JSON.stringify(request.body)) > 8 * 1024 * 1024)
    throw new AppError(400, "整片截图超过 8MB，请减少页面图片。");
  reserveProduction(records.store, id, {
    id: aid,
    model,
    reservedTokens: r.budget.maxOutputTokens,
  });
  let completed = false;
  try {
    const response = await (ports.request ?? providerRequest)(
      { ...config.provider, model },
      key,
      request.suffix,
      request.body,
      signal,
    );
    const safe = JSON.parse(
        JSON.stringify(response.data)
          .split(key || "\u0000never")
          .join("[REDACTED]"),
      ),
      usage = directorUsage(safe, config.roles.protocol === "responses");
    const result = Result.parse(
      qualityResponse(safe, config.roles.protocol === "responses"),
    );
    if (
      result.issues.some(
        (i) => i.sceneId && !r.pages.some((p) => p.sceneId === i.sceneId),
      )
    )
      throw new AppError(502, "整片评审引用了不存在的页面。", "MODEL_INVALID");
    records.store.db.exec("BEGIN IMMEDIATE");
    try {
      settleProduction(records.store, aid, {
        status: "completed",
        inputTokens: usage.input,
        outputTokens: usage.output,
        elapsedMs: Date.now() - started,
        requestId: response.requestId,
        cost:
          model === config.provider.model &&
          config.provider.inputPrice !== null &&
          config.provider.outputPrice !== null &&
          usage.input !== undefined &&
          usage.output !== undefined
            ? (usage.input * config.provider.inputPrice +
                usage.output * config.provider.outputPrice) /
              1e6
            : null,
        currency: config.provider.currency,
      });
      r = records.get(id);
      records.save({ ...r, pendingReview: result });
      records.store.db.exec("COMMIT");
      completed = true;
    } catch (e) {
      records.store.db.exec("ROLLBACK");
      throw e;
    }
    signal.throwIfAborted();
    assertProductionActive(records.store, id);
    return result;
  } catch (e) {
    if (!completed)
      settleProduction(records.store, aid, {
        status: e instanceof UncertainError ? "uncertain" : "failed",
        errorCode: e instanceof AppError ? e.code : "MODEL_INVALID",
        elapsedMs: Date.now() - started,
      });
    throw e;
  }
}
