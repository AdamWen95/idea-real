import { createHash } from "node:crypto";
import type { Store } from "../store.js";
import type { Project } from "../../shared/schema.js";
import type { ProductionRun } from "../../shared/production.js";
import { getSettings } from "../settings.js";
import { AppError } from "../errors.js";

export function speechProfile(
  store: Store,
  p: Project,
): NonNullable<ProductionRun["speechProfile"]> {
  const config = getSettings(store).speech;
  const hash = createHash("sha256")
    .update(
      JSON.stringify({
        speech: p.speech,
        ...(p.speech.mode === "cloud"
          ? { config, key: store.setting("key.speech") }
          : {}),
      }),
    )
    .digest("hex");
  return { config, speech: p.speech, hash };
}
export function checkSpeechProfile(store: Store, r: ProductionRun) {
  const p = store.project(r.projectId);
  const config = getSettings(store).speech;
  if (
    p.speech.mode === "cloud" &&
    (!config.enabled ||
      !config.model ||
      !config.voice ||
      !store.setting("key.speech"))
  )
    throw new AppError(400, "请先在服务设置中启用并配置云端配音。");
  if (r.speechProfile && r.speechProfile.hash !== speechProfile(store, p).hash)
    throw new AppError(
      409,
      "配音服务、音色或价格已变化，请新建任务以确认新配置。旧内容与额度保留。",
      "REVISION_CONFLICT",
    );
  if (p.speech.mode === "cloud" && !r.speechProfile)
    throw new AppError(
      409,
      "旧任务未授权自动云端配音，请从当前版本新建整片任务。",
      "CLOUD_SPEECH_REQUIRED",
    );
}
