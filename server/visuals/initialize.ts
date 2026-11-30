import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  Id,
  ProjectInput,
  type Project,
  type SceneSpec,
} from "../../shared/schema.js";
import type {
  FilmKit,
  VisualProgram,
  VisualHead,
} from "../../shared/visuals.js";
import {
  PRESET_VERSION,
  presetData,
  presetSource,
} from "../../shared/presets.js";
import { dependencies, digest, sceneHash, sourceHash } from "./fingerprint.js";

export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  const owned = !db.isTransaction;
  if (owned) db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    if (owned) db.exec("COMMIT");
    return result;
  } catch (error) {
    if (owned) db.exec("ROLLBACK");
    throw error;
  }
}
export function saveProgram(db: DatabaseSync, program: VisualProgram) {
  db.prepare(
    "INSERT INTO scene_programs(id,projectId,sceneId,version,status,body) VALUES(?,?,?,?,?,?)",
  ).run(
    program.id,
    program.projectId,
    program.sceneId,
    program.version,
    program.status,
    JSON.stringify(program),
  );
  for (const dep of program.dependencies)
    db.prepare(
      "INSERT INTO program_dependencies(programId,kind,dependencyKey,hash) VALUES(?,?,?,?)",
    ).run(program.id, dep.kind, dep.key, dep.hash);
}
export function nextProgramVersion(
  db: DatabaseSync,
  projectId: string,
  sceneId: string,
) {
  return Number(
    db
      .prepare(
        "SELECT COALESCE(MAX(version),0)+1 n FROM scene_programs WHERE projectId=? AND sceneId=?",
      )
      .get(projectId, sceneId)!.n,
  );
}
export function currentKit(db: DatabaseSync, projectId: string): FilmKit {
  const row = db
    .prepare(
      "SELECT f.body FROM filmkit_versions f JOIN project_visual_settings s ON s.kitId=f.id WHERE s.projectId=?",
    )
    .get(projectId);
  if (!row) throw Error("项目视觉约定缺失，请恢复数据库备份。");
  return JSON.parse(String(row.body));
}
function defaultKit(db: DatabaseSync, project: Project): FilmKit {
  const kit: FilmKit = {
    id: randomUUID(),
    projectId: project.id,
    version: 1,
    label: "整片视觉约定",
    style: project.theme === "dark" ? "tech" : "whiteboard",
    components: [],
    status: "frozen",
    createdAt: new Date().toISOString(),
  };
  db.prepare(
    "INSERT INTO filmkit_versions(id,projectId,version,status,body) VALUES(?,?,?,?,?)",
  ).run(kit.id, project.id, kit.version, kit.status, JSON.stringify(kit));
  db.prepare(
    "INSERT INTO project_visual_settings(projectId,kitId) VALUES(?,?)",
  ).run(project.id, kit.id);
  return kit;
}
export function syncVisuals(db: DatabaseSync, root: string, project: Project) {
  let kit: FilmKit;
  if (
    db
      .prepare("SELECT kitId FROM project_visual_settings WHERE projectId=?")
      .get(project.id)
  )
    kit = currentKit(db, project.id);
  else kit = defaultKit(db, project);
  for (const scene of project.scenes) {
    const row = db
      .prepare(
        "SELECT * FROM scene_visual_heads WHERE projectId=? AND sceneId=?",
      )
      .get(project.id, scene.id);
    const head = row as unknown as VisualHead | undefined;
    const priorRow = head?.acceptedId
      ? db
          .prepare("SELECT body FROM scene_programs WHERE id=?")
          .get(head.acceptedId)
      : undefined;
    const prior: VisualProgram | undefined = priorRow
      ? JSON.parse(String(priorRow.body))
      : undefined;
    if (prior?.kind === "generated") continue;
    const assetIds = scene.imageId ? [scene.imageId] : [];
    const deps = dependencies(db, root, project, scene, kit, [], assetIds);
    const source = presetSource(scene.kind);
    if (
      prior &&
      prior.presetKind === scene.kind &&
      digest(prior.dependencies) === digest(deps) &&
      prior.sourceHash === sourceHash(source)
    )
      continue;
    const program: VisualProgram = {
      id: randomUUID(),
      projectId: project.id,
      sceneId: scene.id,
      version: nextProgramVersion(db, project.id, scene.id),
      kind: "preset",
      presetKind: scene.kind,
      source,
      sourceHash: sourceHash(source),
      data: presetData(scene),
      filmKitId: kit.id,
      components: [],
      assetIds,
      sceneHash: sceneHash(scene),
      dependencies: deps,
      status: "accepted",
      runtimeId: PRESET_VERSION,
      createdAt: new Date().toISOString(),
    };
    saveProgram(db, program);
    db.prepare(
      `INSERT INTO scene_visual_heads(projectId,sceneId,version,draftId,acceptedId) VALUES(?,?,?,?,?)
      ON CONFLICT(projectId,sceneId) DO UPDATE SET version=excluded.version,draftId=excluded.draftId,acceptedId=excluded.acceptedId`,
    ).run(
      project.id,
      scene.id,
      (head?.version ?? 0) + 1,
      head && head.draftId !== head.acceptedId ? head.draftId : program.id,
      program.id,
    );
  }
}
function migrationProject(row: {
  id: string;
  revision: number;
  body: string;
}): Project {
  try {
    const project = JSON.parse(row.body);
    Id.parse(project.id);
    if (project.id !== row.id || project.revision !== row.revision)
      throw Error("identity");
    const { title, idea, theme, scenes, speech } = project;
    ProjectInput.parse({ title, idea, theme, scenes, speech });
    if (
      !Array.isArray(scenes) ||
      new Set(scenes.map((s: SceneSpec) => s.id)).size !== scenes.length
    )
      throw Error("scenes");
    return project;
  } catch {
    throw Error(
      `视觉迁移失败：项目 ${row.id} 的结构或分镜不完整；原数据已保留，请修复项目或恢复备份。`,
    );
  }
}
export function initializeVisuals(db: DatabaseSync, root: string) {
  const rows = db.prepare("SELECT id,revision,body FROM projects").all() as {
    id: string;
    revision: number;
    body: string;
  }[];
  for (const row of rows) {
    const project = migrationProject(row);
    syncVisuals(db, root, project);
    db.prepare(
      "INSERT INTO project_revisions(projectId,revision,body) VALUES(?,?,?)",
    ).run(row.id, row.revision, row.body);
    const runs = db
      .prepare("SELECT body FROM director_runs WHERE projectId=?")
      .all(row.id);
    for (const record of runs) {
      const run = JSON.parse(String(record.body));
      for (const old of run.programs ?? []) {
        if (!Id.safeParse(old.sceneId).success)
          throw Error(
            `视觉迁移失败：项目 ${row.id} 的历史绘图程序分镜编号无效；原记录已保留。`,
          );
        const scene = project.scenes.find((s) => s.id === old.sceneId);
        if (
          typeof old.source !== "string" ||
          !old.source.length ||
          old.source.length > 64000
        )
          throw Error(
            `视觉迁移失败：项目 ${row.id} 的历史绘图程序无效；原记录已保留。`,
          );
        const kit = currentKit(db, row.id);
        // A deleted scene's source remains a visible historical draft; never invent its missing inputs.
        const program: VisualProgram = {
          id: randomUUID(),
          projectId: row.id,
          sceneId: old.sceneId,
          version: nextProgramVersion(db, row.id, old.sceneId),
          kind: "generated",
          source: old.source,
          sourceHash: sourceHash(old.source),
          data: scene ? presetData(scene) : {},
          filmKitId: kit.id,
          components: [],
          assetIds: [],
          sceneHash: scene
            ? sceneHash(scene)
            : digest({ missingScene: old.sceneId }),
          dependencies: scene
            ? dependencies(db, root, project, scene, kit, [], [])
            : [],
          status: "draft",
          createdAt: old.createdAt ?? new Date().toISOString(),
          ...(!scene
            ? {
                error:
                  "历史程序对应的分镜已删除，仅保留代码草稿；不能直接接纳或检查。",
              }
            : {}),
        };
        saveProgram(db, program);
      }
    }
  }
}
