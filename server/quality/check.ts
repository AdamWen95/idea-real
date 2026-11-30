import { randomUUID } from "node:crypto";
import type { QualityReport, QualityRun } from "../../shared/quality.js";
import type { VisualRenderer } from "../visuals/render.js";
import { localCues } from "../visuals/fingerprint.js";
import { sceneSamples } from "../../shared/audio-clock.js";
import { resolveAnimations } from "../../shared/animation.js";
import { inspectCode } from "./code.js";
import { inspectFrame, inspectTime, samplePlan } from "./analyze.js";
import { AppError } from "../errors.js";
import { assetPath } from "../assets.js";
import { probe } from "../media.js";
export async function checkPage(
  renderer: VisualRenderer,
  run: QualityRun,
  signal: AbortSignal,
  onChild: (id: string) => void,
): Promise<QualityReport> {
  const program = renderer.repo.program(run.currentProgramId, run.projectId),
    p = renderer.store.project(run.projectId),
    scene = p.scenes.find((s) => s.id === run.sceneId)!;
  const cues = localCues(p, scene.id),
    duration = sceneSamples(scene) / 48000;
  const resolved = resolveAnimations(
    program.actions ?? [],
    cues,
    Math.ceil(duration * 30),
  );
  const plan = samplePlan(duration, cues, resolved.actions);
  const report: QualityReport = {
    id: randomUUID(),
    programId: program.id,
    sourceHash: program.sourceHash,
    createdAt: new Date().toISOString(),
    issues: [],
    frames: [],
    sampleTimes: plan.times,
    omitted: plan.omitted,
    vision: run.vision ? "pending" : "not_requested",
    content: [],
  };
  report.issues.push(
    ...(await inspectCode(
      program.source,
      program.assetIds,
      program.components,
    )),
  );
  const kit = renderer.repo.kit(program.filmKitId, p.id);
  for (const component of kit.components.filter((c) =>
    program.components.includes(c.name),
  ))
    report.issues.push(
      ...(
        await inspectCode(
          component.source,
          program.assetIds,
          program.components,
        )
      ).map((i) => ({
        ...i,
        target: component.name,
        message: `组件 ${component.name}：${i.message}`,
      })),
    );
  for (const issue of resolved.issues)
    report.issues.push({
      code: issue.code,
      category: "time",
      severity: "error",
      message: issue.message,
      target: issue.id,
    });
  if (!scene.audio?.clips.length)
    report.issues.push({
      code: "AUDIO_MISSING",
      category: "time",
      severity: "error",
      message: "缺少实测配音，无法验证语音同步。",
    });
  for (const clip of scene.audio?.clips ?? []) {
    signal.throwIfAborted();
    try {
      const info = await probe(assetPath(renderer.store, clip.assetId), signal),
        audio = info.streams.find((s) => s.codec_type === "audio");
      if (
        audio?.sample_rate !== "48000" ||
        Math.abs(
          (audio.duration_ts ?? 0) -
            (clip.samples ?? Math.round(clip.duration * 48000)),
        ) > 1
      )
        throw Error();
    } catch {
      if (signal.aborted) signal.throwIfAborted();
      report.issues.push({
        code: "AUDIO_INVALID",
        category: "time",
        severity: "error",
        message: "音频缺失、损坏或与保存时长不一致。",
        target: clip.cueId,
      });
    }
  }
  if (
    !report.issues.some(
      (i) =>
        i.category === "code" ||
        i.code === "CUE_MISSING" ||
        i.code === "ACTION_RANGE",
    )
  ) {
    for (let offset = 0; offset < plan.times.length; offset += 16) {
      signal.throwIfAborted();
      try {
        const child = await renderer.check(
          program.id,
          plan.times.slice(offset, offset + 16),
          (r) => onChild(r.id),
        );
        await renderer.wait(child.id, signal);
        if (report.runtimeId && report.runtimeId !== child.runtimeId)
          throw new AppError(
            409,
            "检查期间隔离运行时已变化，请重新检查。",
            "RUNTIME_CHANGED",
          );
        report.runtimeId = child.runtimeId;
        const artifacts = renderer.sandbox.records.artifacts(child.id),
          a = artifacts.find((a) => a.kind === "report")!;
        const raw = await renderer.sandbox.artifact(child.id, a.id),
          data = JSON.parse(raw.bytes.toString());
        const images = artifacts.filter((a) => a.kind === "frame");
        for (let i = 0; i < images.length; i++) {
          const frame = {
            time: images[i].time!,
            runId: child.id,
            artifactId: images[i].id,
            metrics: data.metrics[i],
          };
          report.frames.push(frame);
          report.issues.push(...inspectFrame(frame.metrics, frame.time));
        }
      } catch (e) {
        signal.throwIfAborted();
        report.issues.push({
          code: e instanceof AppError ? e.code : "RENDER_FAILED",
          category: "code",
          severity: "error",
          message: e instanceof AppError ? e.message : "隔离检查失败。",
        });
        break;
      }
    }
  }
  report.issues.push(...inspectTime(cues, resolved.actions, report.frames));
  if (plan.omitted)
    report.issues.push({
      code: "SAMPLE_COVERAGE",
      category: "time",
      severity: "uncertain",
      message: `达到 64 帧采样上限，另有 ${plan.omitted} 个关键点未采样。`,
    });
  report.content = [
    ...new Set(
      report.frames.flatMap((f) =>
        f.metrics
          .filter((n) => n.kind === "text" && n.role !== "decoration")
          .map((n) => String(n.text)),
      ),
    ),
  ];
  // Keep reports bounded without hiding that findings were capped.
  if (report.issues.length > 400)
    report.issues = [
      ...report.issues.slice(0, 399),
      {
        code: "ISSUE_LIMIT",
        category: "layout",
        severity: "uncertain",
        message: "问题超过 400 项，先处理已有问题后重新检查。",
      },
    ];
  return report;
}
