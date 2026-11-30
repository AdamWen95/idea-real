import { randomUUID } from "node:crypto";
import type { ProductionRun, FilmReport } from "../../shared/production.js";
import type { VisualRenderer } from "../visuals/render.js";
import { timeline, subtitles } from "../../shared/domain.js";
import { QualityRecords } from "../quality/records.js";
import { digest } from "../visuals/fingerprint.js";
export function filmSignature(renderer: VisualRenderer, projectId: string) {
  const p = renderer.store.project(projectId),
    visual = renderer.signature(p);
  return digest({ project: p, visual: visual.signature });
}
export function filmCheck(
  renderer: VisualRenderer,
  r: ProductionRun,
): FilmReport {
  const p = renderer.store.project(r.projectId),
    entries = timeline(p.scenes),
    duration = entries.reduce((n, e) => n + e.duration, 0),
    captions = subtitles(p.scenes),
    report: FilmReport = {
      id: randomUUID(),
      signature: filmSignature(renderer, p.id),
      createdAt: new Date().toISOString(),
      issues: [],
      vision: "not_requested",
      duration,
      sceneCount: p.scenes.length,
      cueCount: p.scenes.reduce((n, s) => n + (s.audio?.clips.length ?? 0), 0),
    };
  const add = (
    code: string,
    message: string,
    severity: "error" | "suggestion" | "uncertain" = "error",
    sceneId?: string,
  ) => report.issues.push({ code, message, severity, sceneId });
  if (!r.fromApproved && (p.scenes.length < 5 || p.scenes.length > 8))
    add("SCENE_COUNT", "新整片应为 5–8 个分镜。");
  const outputDuration = duration / (r.defaultPlaybackRate ?? 1);
  if (!r.fromApproved && (outputDuration < 60 || outputDuration > 180))
    add("DURATION", "按所选节奏导出的新整片时长应为 60–180 秒。");
  const narrations = new Set<string>(),
    titles = new Set<string>();
  for (const scene of p.scenes) {
    const narration = scene.narration.replace(/[\s，。！？、；]/g, "");
    if (!narration || !scene.audio?.clips.length)
      add("MISSING_CONTENT", "分镜缺少旁白或实测音频。", "error", scene.id);
    if (narrations.has(narration) && narration.length > 15)
      add(
        "REPEATED_NARRATION",
        "本页完整旁白与其他页重复。",
        "error",
        scene.id,
      );
    narrations.add(narration);
    if (titles.has(scene.title))
      add(
        "REPEATED_TITLE",
        "分镜标题重复，请确认叙事是否推进。",
        "suggestion",
        scene.id,
      );
    titles.add(scene.title);
    const page = r.pages.find((x) => x.sceneId === scene.id);
    const current = renderer.repo
      .project(p.id)
      .scenes.find((s) => s.head.sceneId === scene.id);
    if (
      current?.accepted?.id !== page?.programId ||
      current?.head.draftId !== page?.programId
    )
      add(
        "PAGE_CHANGED",
        "本页画面在质检后发生变化，请重新检查当前版本。",
        "error",
        scene.id,
      );
    if (!page?.qualityId || !page.reportId) {
      add("PAGE_UNCHECKED", "本页缺少本次可用的质检报告。", "error", scene.id);
      continue;
    }
    const qr = new QualityRecords(renderer.store).get(page.qualityId),
      q = qr.reports.find((x) => x.id === page.reportId);
    if (
      !q ||
      q.programId !== page.programId ||
      q.sourceHash !== current?.accepted?.sourceHash ||
      q.runtimeId !== r.runtimeId ||
      q.issues.some((i) => ["error", "judgment"].includes(i.severity))
    )
      add("PAGE_QUALITY", "单页仍有未解决错误或视觉判断。", "error", scene.id);
    if (q?.issues.some((i) => i.severity === "uncertain"))
      add(
        "PAGE_UNCERTAIN",
        "本页有几何、字体或语义不确定项，最终观看时需核实。",
        "uncertain",
        scene.id,
      );
    if (r.vision && q?.vision !== "completed")
      add("VISION_MISSING", "本页尚未完成截图评审。", "error", scene.id);
  }
  if (
    captions.some(
      (c, i) =>
        c.end <= c.start ||
        c.end > duration + 0.001 ||
        (i > 0 && c.start < captions[i - 1].end - 0.001),
    )
  )
    add("CAPTION_TIMING", "字幕顺序或时间范围不正确。");
  const visual = renderer.repo.project(p.id);
  if (
    !r.fromApproved &&
    !visual.scenes.some((s) =>
      s.accepted?.actions?.some((a) => a.enabled && a.kind === "camera"),
    )
  )
    add("CAMERA_MISSING", "整片至少需要一次有讲解目的的镜头聚焦。");
  if (!r.vision)
    add(
      "FILM_VISION_NOT_RUN",
      "未配置本次视觉评审，仅完成确定性整片检查。",
      "uncertain",
    );
  return report;
}
