import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { Id, type Project, type SceneSpec } from "../../shared/schema.js";
import type { FilmKit, VisualDependency } from "../../shared/visuals.js";
import { cueTrack } from "../cues.js";
import { AppError } from "../errors.js";

function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, ordered(v)]),
    );
  return value;
}
export function digest(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(ordered(value)) ?? "<undefined>")
    .digest("hex");
}
export function sourceHash(source: string): string {
  return createHash("sha256").update(source).digest("hex");
}
export function sceneHash(scene: SceneSpec): string {
  return digest(scene);
}
export function localCues(project: Project, sceneId: string) {
  const scene = project.scenes.find((s) => s.id === sceneId);
  if (!scene) throw new AppError(404, "分镜不属于当前项目。");
  return cueTrack({ ...project, scenes: [scene] });
}
export function assetHash(
  db: DatabaseSync,
  root: string,
  projectId: string,
  id: string,
) {
  Id.parse(id);
  const row = db
    .prepare("SELECT body FROM assets WHERE id=? AND projectId=?")
    .get(id, projectId);
  if (!row)
    throw new AppError(404, "图片不属于当前项目。", "VISUAL_ASSET_INVALID");
  const asset = JSON.parse(String(row.body));
  if (asset.kind !== "image")
    throw new AppError(400, "画面只能引用已导入的图片。");
  try {
    const path = join(root, "assets", id),
      size = statSync(path).size;
    if (size > 20 * 1024 * 1024) throw Error("size");
    return digest({
      asset,
      bytes: createHash("sha256").update(readFileSync(path)).digest("hex"),
    });
  } catch {
    throw new AppError(
      409,
      "图片文件缺失或超过大小限制，请重新导入。",
      "VISUAL_ASSET_INVALID",
    );
  }
}
export function dependencies(
  db: DatabaseSync,
  root: string,
  project: Project,
  scene: SceneSpec,
  kit: FilmKit,
  components: string[],
  assetIds: string[],
): VisualDependency[] {
  const result: VisualDependency[] = [
    { kind: "scene", key: scene.id, hash: sceneHash(scene) },
    { kind: "style", key: "style", hash: digest(kit.style) },
  ];
  for (const name of components) {
    const component = kit.components.find((c) => c.name === name);
    if (!component)
      throw new AppError(
        409,
        `视觉组件 ${name} 不存在。`,
        "VISUAL_DEPENDENCY_CHANGED",
      );
    result.push({ kind: "component", key: name, hash: component.hash });
  }
  for (const id of assetIds)
    result.push({
      kind: "asset",
      key: id,
      hash: assetHash(db, root, project.id, id),
    });
  return result;
}
