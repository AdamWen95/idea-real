import { randomUUID } from "node:crypto";
import {
  VisualDraft,
  type VisualProgram,
  type VisualProject,
  type VisualHead,
  type SceneVisual,
} from "../../shared/visuals.js";
import { presetData } from "../../shared/presets.js";
import type { Store } from "../store.js";
import { AppError } from "../errors.js";
import { dependencies, digest, sceneHash, sourceHash } from "./fingerprint.js";
import {
  currentKit,
  nextProgramVersion,
  saveProgram,
  transaction,
} from "./initialize.js";
import { FilmKitRepository } from "./kits.js";
import { validateProgramReport } from "./checks.js";
import { prepareImages } from "./images.js";
import { assertNoKnownQualityErrors } from "../quality/gate.js";
import { assertBeatActions } from "./story-beats.js";
import { localCues } from "./fingerprint.js";

export class VisualRepository extends FilmKitRepository {
  constructor(readonly records: Store) {
    super(records);
  }
  program(id: string, projectId?: string): VisualProgram {
    const row = this.records.db
      .prepare("SELECT body FROM scene_programs WHERE id=?")
      .get(id);
    if (!row) throw new AppError(404, "画面程序不存在。");
    const program: VisualProgram = JSON.parse(String(row.body));
    if (projectId && program.projectId !== projectId)
      throw new AppError(404, "画面程序不属于当前项目。");
    return program;
  }
  private head(projectId: string, sceneId: string): VisualHead {
    const row = this.records.db
      .prepare(
        "SELECT * FROM scene_visual_heads WHERE projectId=? AND sceneId=?",
      )
      .get(projectId, sceneId);
    if (!row) throw new AppError(404, "分镜画面不存在。");
    return { ...row } as unknown as VisualHead;
  }
  private validateCurrent(program: VisualProgram) {
    const project = this.records.project(program.projectId),
      scene = project.scenes.find((s) => s.id === program.sceneId);
    if (!scene)
      throw new AppError(409, "原分镜已经删除。", "VISUAL_DEPENDENCY_CHANGED");
    const kit = currentKit(this.records.db, project.id);
    const latest = dependencies(
      this.records.db,
      this.records.root,
      project,
      scene,
      kit,
      program.components,
      program.assetIds,
    );
    if (digest(latest) !== digest(program.dependencies))
      throw new AppError(
        409,
        "画面依赖已经变化，请重新制作并检查此页。",
        "VISUAL_DEPENDENCY_CHANGED",
      );
    return project;
  }
  private scene(projectId: string, sceneId: string): SceneVisual {
    const head = this.head(projectId, sceneId),
      draft = this.program(head.draftId, projectId);
    const accepted = head.acceptedId
      ? this.program(head.acceptedId, projectId)
      : null;
    let current = false,
      reason: string | undefined;
    if (accepted) {
      try {
        this.validateCurrent(accepted);
        current = true;
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        reason = error.message;
      }
    }
    const history = this.records.db
      .prepare(
        "SELECT body FROM scene_programs WHERE projectId=? AND sceneId=? ORDER BY version DESC",
      )
      .all(projectId, sceneId)
      .map((row) => JSON.parse(String(row.body)) as VisualProgram);
    return { head, draft, accepted, current, reason, history };
  }
  project(projectId: string): VisualProject {
    const project = this.records.project(projectId);
    return {
      projectId,
      kit: currentKit(this.records.db, projectId),
      kitHistory: this.history(projectId),
      scenes: project.scenes.map((scene) => this.scene(projectId, scene.id)),
    };
  }
  draft(projectId: string, value: unknown): VisualProgram {
    const input = VisualDraft.parse(value);
    if (
      new Set(input.components).size !== input.components.length ||
      new Set(input.assetIds).size !== input.assetIds.length
    )
      throw new AppError(400, "组件和图片引用不能重复。");
    return transaction(this.records.db, () => {
      const p = this.records.project(projectId),
        scene = p.scenes.find((s) => s.id === input.sceneId);
      if (!scene) throw new AppError(404, "分镜不属于当前项目。");
      assertBeatActions(scene, localCues(p, scene.id), input.actions);
      const currentHead = this.head(projectId, scene.id);
      if (currentHead.version !== input.headVersion)
        throw new AppError(
          409,
          "画面草稿已变化，请重新读取后再提交。",
          "VISUAL_CONFLICT",
        );
      const kit = this.kit(input.filmKitId, projectId);
      if (
        kit.status !== "frozen" ||
        currentKit(this.records.db, projectId).id !== kit.id
      )
        throw new AppError(409, "请选择当前已冻结的整片视觉约定。");
      const program: VisualProgram = {
        ...input,
        id: randomUUID(),
        projectId,
        version: nextProgramVersion(this.records.db, projectId, scene.id),
        kind: "generated",
        sourceHash: sourceHash(input.source),
        data: { ...presetData(scene), ...input.data },
        sceneHash: sceneHash(scene),
        dependencies: dependencies(
          this.records.db,
          this.records.root,
          p,
          scene,
          kit,
          input.components,
          input.assetIds,
        ),
        status: "draft",
        createdAt: new Date().toISOString(),
      };
      const head = this.head(projectId, scene.id);
      saveProgram(this.records.db, program);
      this.records.db
        .prepare(
          "UPDATE scene_visual_heads SET draftId=?,version=version+1 WHERE projectId=? AND sceneId=? AND version=?",
        )
        .run(program.id, projectId, scene.id, head.version);
      return program;
    });
  }
  async checked(
    id: string,
    reportRunId: string,
    runtimeId: string,
  ): Promise<VisualProgram> {
    const initial = this.program(id);
    const images = await prepareImages(
      this.records,
      initial.projectId,
      initial.assetIds,
    );
    return transaction(this.records.db, () => {
      const program = this.program(id),
        project = this.validateCurrent(program);
      const report = validateProgramReport(
        this.records.db,
        project,
        program,
        this.kit(program.filmKitId, project.id),
        reportRunId,
        runtimeId,
      );
      if (digest(report.input.render.images) !== digest(images))
        throw new AppError(409, "检查报告中的图片与项目素材不匹配。");
      const next: VisualProgram = {
        ...program,
        status: program.status === "accepted" ? "accepted" : "checked",
        reportRunId,
        runtimeId,
        error: undefined,
      };
      this.records.db
        .prepare("UPDATE scene_programs SET status=?,body=? WHERE id=?")
        .run(next.status, JSON.stringify(next), id);
      return next;
    });
  }
  retime(
    projectId: string,
    sceneId: string,
    headVersion: number,
    programId: string,
    actions?: unknown,
  ) {
    const program = this.program(programId, projectId),
      p = this.records.project(projectId),
      scene = p.scenes.find((s) => s.id === sceneId);
    if (!scene || program.sceneId !== sceneId)
      throw new AppError(404, "画面不属于该分镜。");
    return this.draft(projectId, {
      headVersion,
      sceneId,
      source: program.source,
      filmKitId: this.project(projectId).kit.id,
      components: program.components,
      assetIds: program.assetIds,
      actions: actions ?? program.actions ?? [],
      data: { ...program.data, ...presetData(scene) },
    });
  }
  failed(id: string, error: string): void {
    transaction(this.records.db, () => {
      const program = this.program(id);
      if (program.status === "accepted") return;
      const next: VisualProgram = {
        ...program,
        status: "failed",
        error: error.slice(0, 2000),
      };
      this.records.db
        .prepare("UPDATE scene_programs SET status=?,body=? WHERE id=?")
        .run(next.status, JSON.stringify(next), id);
    });
  }
  accept(
    projectId: string,
    sceneId: string,
    version: number,
    id: string,
  ): SceneVisual {
    return transaction(this.records.db, () => {
      const head = this.head(projectId, sceneId),
        program = this.program(id, projectId);
      if (head.version !== version)
        throw new AppError(
          409,
          "画面版本已经变化，请刷新。",
          "VISUAL_CONFLICT",
        );
      if (program.sceneId !== sceneId)
        throw new AppError(404, "画面程序不属于当前分镜。");
      assertNoKnownQualityErrors(this.records, program.id);
      if (!["checked", "accepted"].includes(program.status))
        throw new AppError(409, "画面尚未通过检查。");
      const project = this.validateCurrent(program);
      if (program.kind === "generated") {
        if (!program.reportRunId || !program.runtimeId)
          throw new AppError(409, "画面缺少检查报告。");
        validateProgramReport(
          this.records.db,
          project,
          program,
          this.kit(program.filmKitId, projectId),
          program.reportRunId,
          program.runtimeId,
        );
      }
      const changed = this.records.db
        .prepare(
          "UPDATE scene_visual_heads SET acceptedId=?,draftId=?,version=version+1 WHERE projectId=? AND sceneId=? AND version=?",
        )
        .run(id, id, projectId, sceneId, version);
      if (!changed.changes)
        throw new AppError(409, "画面版本已经变化。", "VISUAL_CONFLICT");
      const next: VisualProgram = { ...program, status: "accepted" };
      this.records.db
        .prepare("UPDATE scene_programs SET status=?,body=? WHERE id=?")
        .run(next.status, JSON.stringify(next), id);
      return this.scene(projectId, sceneId);
    });
  }
}
