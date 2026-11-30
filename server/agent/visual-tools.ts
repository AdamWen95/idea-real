import type { DirectorRecords } from "./records.js";
import type { VisualRenderer } from "../visuals/render.js";
import type { DirectorRun, ToolCall } from "../../shared/director.js";
import { toolSchemas } from "./tools.js";
import { AppError } from "../errors.js";
import { VisualRepository } from "../visuals/repository.js";
import { pendingAuthoredScenes } from "../../shared/visuals.js";
import { timeline } from "../../shared/domain.js";
import { localCues } from "../visuals/fingerprint.js";
import { NarrationRepository } from "../narration/repository.js";
import { bindStoryBeats } from "../../shared/storyboard.js";
export function visualContext(records: DirectorRecords, r: DirectorRun) {
  const state = new VisualRepository(records.store).project(r.projectId);
  const project = records.store.project(r.projectId);
  const durations = timeline(project.scenes);
  return {
    filmKit: state.kit,
    visualSceneIds: r.visualSceneIds,
    requiresAuthoring: pendingAuthoredScenes(
      state,
      r.visualSceneIds,
      r.animationRequired,
    ),
    animationRequired: !!r.animationRequired,
    scenes: state.scenes.map((s) => ({
      sceneId: s.head.sceneId,
      narrationMode: new NarrationRepository(records.store).get(
        r.projectId,
        s.head.sceneId,
      ).mode,
      actions: s.draft.actions ?? [],
      durationSeconds: durations.find((e) => e.scene.id === s.head.sceneId)!
        .duration,
      recommendedSampleTimes: [
        0,
        durations.find((e) => e.scene.id === s.head.sceneId)!.duration / 2,
        Math.max(
          0,
          durations.find((e) => e.scene.id === s.head.sceneId)!.duration -
            1 / 30,
        ),
      ],
      cues: localCues(project, s.head.sceneId),
      storyBeats: bindStoryBeats(project.scenes.find(scene => scene.id === s.head.sceneId)?.beats, localCues(project, s.head.sceneId)),
      headVersion: s.head.version,
      draftId: s.draft.id,
      draftStatus: s.draft.status,
      draftKind: s.draft.kind,
      draftProgram: r.visualSceneIds?.includes(s.head.sceneId)
        ? {
            id: s.draft.id,
            source: s.draft.source,
            filmKitId: s.draft.filmKitId,
            components: s.draft.components,
            assetIds: s.draft.assetIds,
            data: s.draft.data,
          }
        : undefined,
      error: s.draft.error,
      acceptedId: s.accepted?.id,
      acceptedKind: s.accepted?.kind,
      current: s.current,
      reason: s.reason,
    })),
    programs: (r.sceneProgramIds ?? []).map((id) => {
      const p = new VisualRepository(records.store).program(id, r.projectId);
      return {
        id: p.id,
        sceneId: p.sceneId,
        status: p.status,
        reportRunId: p.reportRunId,
        error: p.error,
      };
    }),
  };
}
export class DirectorVisualTools {
  constructor(
    readonly records: DirectorRecords,
    readonly renderer?: VisualRenderer,
  ) {}
  private active(id: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const r = this.records.get(id);
    if (r.status !== "running")
      throw new AppError(409, "运行已暂停。", "PAUSED");
    if (this.records.store.project(r.projectId).revision !== r.projectRevision)
      throw new AppError(409, "项目版本已变化。", "REVISION_CONFLICT");
    if (!this.renderer) throw new AppError(503, "隔离画面服务不可用。");
    return r;
  }
  async preview(id: string, call: ToolCall, signal: AbortSignal) {
    let r = this.active(id, signal);
    const { programId, times } = toolSchemas.request_preview.parse(
      JSON.parse(call.function.arguments),
    );
    if (!r.sceneProgramIds?.includes(programId))
      throw new AppError(404, "程序不属于本次运行。");
    const v = this.renderer!;
    const run = await v.check(programId, times, (child) => {
      r = this.active(id, signal);
      r = this.records.save({
        ...r,
        visualChecks: { ...r.visualChecks, [programId]: child.id },
        message: "正在检查本页隔离渲染与确定性。",
      });
    });
    const complete = await v.wait(run.id, signal);
    this.active(id, signal);
    const program = await v.publishCheck(programId, complete);
    const head = v.repo
      .project(r.projectId)
      .scenes.find((s) => s.head.sceneId === program.sceneId)!.head;
    return {
      programId,
      sandboxId: run.id,
      status: program.status,
      headVersion: head.version,
      checks: "隔离运行与采样确定性通过；不是视觉语义质检",
      artifacts: v.sandbox.records
        .artifacts(run.id)
        .map((a) => ({ id: a.id, kind: a.kind, time: a.time })),
    };
  }
  async kit(id: string, call: ToolCall, signal: AbortSignal) {
    let r = this.active(id, signal);
    if (
      r.visualSceneIds &&
      r.visualSceneIds.length !==
        this.records.store.project(r.projectId).scenes.length
    )
      throw new AppError(
        400,
        "局部重做请复用当前视觉约定，不能改变其他页面的共享组件。",
        "TOOL_DENIED",
      );
    const { expectedKitId, ...input } = toolSchemas.submit_filmkit.parse(
      JSON.parse(call.function.arguments),
    );
    const v = this.renderer!;
    let artifact = r.toolArtifacts?.[call.id];
    if (!artifact) {
      this.records.transaction(() => {
        r = this.active(id, signal);
        if (v.repo.project(r.projectId).kit.id !== expectedKitId)
          throw new AppError(
            409,
            "整片视觉约定已变化，请重新读取。",
            "VISUAL_CONFLICT",
          );
        const kit = v.repo.createKit(r.projectId, input);
        artifact = { id: kit.id, kind: "filmkit", expectedKitId };
        r = this.records.save({
          ...r,
          toolArtifacts: { ...r.toolArtifacts, [call.id]: artifact },
          message: "整片视觉组件草稿已保存，正在隔离检查。",
        });
      });
    }
    if (!artifact!.runId) {
      await v.kitCheck(artifact!.id, (child) => {
        r = this.active(id, signal);
        artifact = { ...r.toolArtifacts![call.id], runId: child.id };
        this.records.save({
          ...r,
          toolArtifacts: { ...r.toolArtifacts, [call.id]: artifact },
        });
      });
    }
    await v.wait(artifact!.runId!, signal);
    r = this.active(id, signal);
    v.repo.checkKit(artifact!.id, artifact!.runId!);
    const kit = v.repo.freezeKit(
      r.projectId,
      artifact!.id,
      artifact!.expectedKitId,
    );
    return {
      filmKitId: kit.id,
      version: kit.version,
      style: kit.style,
      components: kit.components.map((c) => ({
        name: c.name,
        source: c.source,
        sample: c.sample,
      })),
      status: "frozen",
    };
  }
  cancel(r: DirectorRun) {
    for (const id of [
      ...Object.values(r.visualChecks ?? {}),
      ...Object.values(r.toolArtifacts ?? {}).flatMap((a) =>
        a.runId ? [a.runId] : [],
      ),
    ]) {
      if (!this.renderer) continue;
      const run = this.renderer.sandbox.records.get(id);
      if (["queued", "running"].includes(run.status))
        this.renderer.sandbox.cancel(id);
    }
  }
}
