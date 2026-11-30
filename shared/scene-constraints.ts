import type { SceneSpec } from "./schema.js";
export function sceneItemLimit(kind: SceneSpec["kind"]) {
  return kind === "title" ? 1 : kind === "comparison" ? 3 : 6;
}
export function sceneLayoutIssues(scene: Pick<SceneSpec, "kind" | "items">) {
  const limit = sceneItemLimit(scene.kind);
  return scene.items.length > limit
    ? [
        `${scene.kind === "title" ? "开场" : scene.kind === "comparison" ? "对比" : "分镜"}最多支持${limit}个条目，请合并或拆分，不能静默截断。`,
      ]
    : [];
}
