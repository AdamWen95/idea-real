import type { DatabaseSync } from "node:sqlite";
import type { FilmKit, VisualProgram } from "../../shared/visuals.js";
import type { Project } from "../../shared/schema.js";
import { digest, localCues } from "./fingerprint.js";
import { AppError } from "../errors.js";
import { programAnimations } from "./animation.js";

export function completedReport(
  db: DatabaseSync,
  id: string,
  projectId: string,
) {
  const row = db
    .prepare("SELECT projectId,status,body FROM workflow_runs WHERE id=?")
    .get(id);
  if (!row || row.projectId !== projectId || row.status !== "completed")
    throw new AppError(409, "检查任务未完成或不属于当前项目。");
  const run = JSON.parse(String(row.body));
  if (
    run.status !== "completed" ||
    run.projectId !== projectId ||
    run.input?.projectId !== projectId
  )
    throw new AppError(409, "检查报告与当前项目不匹配。");
  return run;
}
function components(kit: FilmKit, names?: string[]) {
  return kit.components
    .filter((c) => !names || names.includes(c.name))
    .map(({ hash: _hash, ...c }) => c);
}
export function validateProgramReport(
  db: DatabaseSync,
  project: Project,
  program: VisualProgram,
  kit: FilmKit,
  id: string,
  runtimeId: string,
) {
  const run = completedReport(db, id, project.id),
    input = run.input;
  if (
    !runtimeId ||
    run.runtimeId !== runtimeId ||
    input.programId !== program.id ||
    input.filmKitId !== program.filmKitId ||
    input.sceneId !== program.sceneId ||
    input.source !== program.source ||
    digest(input.data) !== digest(program.data) ||
    input.render?.style !== kit.style ||
    digest(input.render?.actions ?? []) !==
      digest(programAnimations(project, program)) ||
    digest(input.render?.components) !==
      digest(components(kit, program.components)) ||
    digest(run.cues) !== digest(localCues(project, program.sceneId))
  )
    throw new AppError(409, "检查报告与程序、资源或旁白时间不匹配。");
  return run;
}
export function validateKitReport(db: DatabaseSync, kit: FilmKit, id: string) {
  const input = completedReport(db, id, kit.projectId).input;
  if (
    input.filmKitId !== kit.id ||
    input.sceneId ||
    input.programId ||
    input.render?.style !== kit.style ||
    digest(input.render?.components) !== digest(components(kit))
  )
    throw new AppError(409, "检查报告与整片视觉组件不匹配。");
}
