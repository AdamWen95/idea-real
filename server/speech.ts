import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Project, SceneSpec, Asset } from "../shared/schema.js";
import { MAX_SPEECH_CHUNKS } from "../shared/domain.js";
import { getSettings, getKey, voices, windows } from "./settings.js";
import { assetPath } from "./assets.js";
import { normalizeAudio } from "./media.js";
import { AppError, assertActive } from "./errors.js";
import type { JobContext } from "./job-context.js";
import { callProvider } from "./calls.js";
import { NarrationRepository } from "./narration/repository.js";
import { cueTrack } from "./cues.js";
import { clipSamples } from "../shared/audio-clock.js";
import { assertProductionActive } from "./production/budget.js";
import { checkSpeechProfile } from "./production/speech-profile.js";
export async function makeSpeech(
  ctx: JobContext,
  p: Project,
  ports: { key?: typeof getKey } = {},
) {
  const { store, job, signal } = ctx;
  const parent = assertProductionActive(store, job.id);
  if (parent) checkSpeechProfile(store, parent);
  const config = getSettings(store).speech;
  const key =
    p.speech.mode === "cloud"
      ? await (ports.key ?? getKey)(store, "speech")
      : "";
  let voice = p.speech.voice;
  if (p.speech.mode === "local") {
    const available = await voices();
    if (!voice)
      voice = available.find((v) => v.culture === "zh-CN")?.name ?? "";
    if (!voice || !available.some((v) => v.name === voice))
      throw new AppError(
        400,
        "未找到所选中文系统语音，请在配音设置中选择可用音色。",
      );
  } else if (!config.enabled || !config.model || !config.voice)
    throw new AppError(400, "请先配置云端配音服务和音色。");
  const folder = join(store.root, "jobs", job.id);
  await mkdir(folder, { recursive: true });
  const cache =
    store.setting<
      Record<
        string,
        { assetId: string; text: string; duration: number; samples?: number }
      >
    >(`speech-cache.${p.id}`) ?? {};
  const scenes: SceneSpec[] = [];
  const tracks = new Map(
    p.scenes.map((s) => [s.id, new NarrationRepository(store).get(p.id, s.id)]),
  );
  if ([...tracks.values()].some((t) => t.requiresUpgrade))
    throw new AppError(
      400,
      "有旧版长稿尚未完成语义分句，请先在逐句时间轴升级或在旁白编辑器分句。",
    );
  const total = p.scenes.reduce((n, s) => n + tracks.get(s.id)!.cues.length, 0);
  let done = 0;
  if (!total || p.scenes.some((s) => !s.narration.trim()))
    throw new AppError(400, "请先为每个分镜填写旁白。");
  if (total > MAX_SPEECH_CHUNKS)
    throw new AppError(400, "旁白过长，首版最多支持 160 个短句，请精简。");
  if (
    p.speech.mode === "cloud" &&
    config.protocol === "dashscope" &&
    [...tracks.values()].some((t) =>
      t.cues.some((c) => [...c.text].length > 600),
    )
  )
    throw new AppError(
      400,
      "百炼配音单句最多600字符，请在逐句编辑中先拆分长句。",
    );
  for (const scene of p.scenes) {
    const clips: NonNullable<SceneSpec["audio"]>["clips"] = [];
    for (const cue of tracks.get(scene.id)!.cues) {
      const text = cue.text;
      assertActive(signal);
      assertProductionActive(store, job.id);
      if (store.project(p.id).revision !== job.revision)
        throw new AppError(
          409,
          "配音期间项目已更新，未发起后续请求。",
          "REVISION_CONFLICT",
        );
      const hash = createHash("sha256")
        .update(
          JSON.stringify({
            text,
            mode: p.speech.mode,
            voice,
            rate: p.speech.rate,
            cloud:
              p.speech.mode === "cloud"
                ? {
                    base: config.baseUrl,
                    model: config.model,
                    voice: config.voice,
                    ...(config.protocol === "dashscope"
                      ? { protocol: "dashscope", language: "Chinese" }
                      : {}),
                  }
                : null,
          }),
        )
        .digest("hex");
      let clip = cache[hash];
      if (clip) {
        try {
          store.asset(clip.assetId, p.id);
          await readFile(assetPath(store, clip.assetId));
        } catch {
          clip = undefined!;
        }
      }
      if (!clip) {
        const raw = join(folder, `${hash}.raw`);
        const id = randomUUID();
        const output = assetPath(store, id);
        if (p.speech.mode === "local")
          await windows(
            { action: "speak", voice, rate: p.speech.rate, text, target: raw },
            signal,
          );
        else {
          const response = await callProvider(
            ctx,
            "speech",
            config,
            key,
            {
              model: config.model,
              voice: config.voice,
              input: text,
              response_format: "wav",
            },
            [...text].length,
            hash,
          );
          await writeFile(raw, response as Buffer);
        }
        assertActive(signal);
        const duration = await normalizeAudio(raw, output, signal);
        const asset: Asset = {
          id,
          projectId: p.id,
          name: `旁白-${scene.title}`,
          kind: "audio",
          mime: "audio/wav",
          size: (await readFile(output)).length,
          pages: [],
          createdAt: new Date().toISOString(),
        };
        store.addAsset(asset);
        clip = {
          assetId: id,
          text,
          duration,
          samples: Math.round(duration * 48000),
        };
        cache[hash] = clip;
        store.setSetting(`speech-cache.${p.id}`, cache);
      }
      clips.push({
        ...clip,
        cueId: cue.id,
        samples: clip.samples ?? Math.round(clip.duration * 48000),
      });
      done++;
      ctx.progress(
        (done / total) * 95,
        `配音 ${done}/${total} · ${scene.title}`,
      );
    }
    const priorCues = scene.audio ? cueTrack({ ...p, scenes: [scene] }) : [];
    const unchanged =
      scene.audio?.clips.length === clips.length &&
      clips.every((c, i) => {
        const old = scene.audio!.clips[i];
        return (
          old.assetId === c.assetId &&
          old.text === c.text &&
          clipSamples(old) === clipSamples(c) &&
          priorCues[i]?.id === c.cueId
        );
      });
    scenes.push({
      ...scene,
      audio: unchanged
        ? scene.audio
        : {
            hash: createHash("sha256")
              .update(JSON.stringify(clips))
              .digest("hex"),
            clips,
            duration: clips.reduce((n, c) => n + c.samples!, 0) / 48000,
          },
    });
  }
  assertActive(signal);
  assertProductionActive(store, job.id);
  if (store.project(p.id).revision !== job.revision)
    throw new AppError(
      409,
      "配音期间项目已更新，原始音频已缓存，未覆盖新编辑。",
      "REVISION_CONFLICT",
    );
  return JSON.stringify(scenes) === JSON.stringify(p.scenes)
    ? p
    : store.replace({ ...p, scenes }, job.revision);
}
