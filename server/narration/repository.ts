import type { DatabaseSync } from "node:sqlite";
import type { Project } from "../../shared/schema.js";
import {
  CueEdit,
  type NarrationTrack,
  semanticSentences,
  reconcileCueIds,
} from "../../shared/narration.js";
import type { Store } from "../store.js";
import { AppError } from "../errors.js";
import { transaction } from "../visuals/initialize.js";
import { legacyCueId } from "./legacy.js";
export function readTrack(
  db: DatabaseSync,
  projectId: string,
  sceneId: string,
): NarrationTrack | undefined {
  const row = db
    .prepare(
      "SELECT body FROM narration_versions WHERE projectId=? AND sceneId=? ORDER BY version DESC LIMIT 1",
    )
    .get(projectId, sceneId);
  return row ? JSON.parse(String(row.body)) : undefined;
}
function insert(db: DatabaseSync, track: NarrationTrack) {
  db.prepare(
    "INSERT INTO narration_versions(projectId,sceneId,version,body) VALUES(?,?,?,?)",
  ).run(track.projectId, track.sceneId, track.version, JSON.stringify(track));
}
function checkedSentences(text: string) {
  const parts = semanticSentences(text);
  if (parts.length > 160)
    throw new AppError(
      400,
      "每页最多160个旁白语句，请先在旁白编辑器合并或精简。",
    );
  if (parts.some((t) => t.length > 1000))
    throw new AppError(
      400,
      "单个旁白语义段最多1000字，请先在旁白编辑器使用句号或换行分句。",
    );
  return parts;
}
export function syncNarration(
  db: DatabaseSync,
  p: Project,
  migrate = false,
  preserveLegacyDrafts = false,
) {
  for (const scene of p.scenes) {
    const previous = readTrack(db, p.id, scene.id);
    if (previous?.narration === scene.narration) continue;
    let cues,
      mode: "legacy" | "semantic" = "semantic";
    let requiresUpgrade: boolean | undefined;
    if (migrate && scene.audio?.clips.length) {
      mode = "legacy";
      const seen = new Map<string, number>();
      cues = scene.audio.clips.map((c) => {
        const n = seen.get(c.text) ?? 0;
        seen.set(c.text, n + 1);
        return { id: legacyCueId(scene.id, c.text, n), text: c.text };
      });
    } else {
      const parts = semanticSentences(scene.narration);
      if (
        preserveLegacyDrafts &&
        (parts.length > 160 || parts.some((t) => t.length > 1000))
      ) {
        mode = "legacy";
        requiresUpgrade = true;
        cues = [
          {
            id: legacyCueId(scene.id, scene.narration, 0),
            text: scene.narration,
          },
        ];
      } else
        cues = reconcileCueIds(
          previous?.cues ?? [],
          checkedSentences(scene.narration),
        );
    }
    insert(db, {
      projectId: p.id,
      sceneId: scene.id,
      version: (previous?.version ?? 0) + 1,
      mode,
      narration: scene.narration,
      cues,
      requiresUpgrade,
    });
  }
}
export class NarrationRepository {
  constructor(readonly store: Store) {}
  get(projectId: string, sceneId: string) {
    if (!this.store.project(projectId).scenes.some((s) => s.id === sceneId))
      throw new AppError(404, "旁白不属于当前项目。");
    const track = readTrack(this.store.db, projectId, sceneId);
    if (!track) throw new AppError(409, "旁白轨道缺失，请恢复备份。");
    return track;
  }
  edit(
    projectId: string,
    sceneId: string,
    revision: number,
    version: number,
    cues: unknown,
  ) {
    return transaction(this.store.db, () => {
      const p = this.store.project(projectId),
        old = this.get(projectId, sceneId);
      if (old.version !== version || p.revision !== revision)
        throw new AppError(
          409,
          "旁白或项目已变化，请重新读取。",
          "REVISION_CONFLICT",
        );
      const edits = CueEdit.array().min(1).max(160).parse(cues);
      if (edits.some((c) => c.id && !old.cues.some((o) => o.id === c.id)))
        throw new AppError(400, "不能替换已有语句编号。");
      const rows = edits.map((c) => ({
        ...c,
        id: c.id ?? "cue-" + crypto.randomUUID(),
      }));
      if (new Set(rows.map((c) => c.id)).size !== rows.length)
        throw new AppError(400, "旁白编号不能重复。");
      const narration = rows.map((c) => c.text).join("\n");
      if (narration.length > 5000)
        throw new AppError(400, "本页旁白超过5000字限制。");
      const next = { ...old, version: old.version + 1, narration, cues: rows };
      insert(this.store.db, next);
      const project = this.store.replace(
        {
          ...p,
          approved: false,
          scenes: p.scenes.map((s) =>
            s.id === sceneId ? { ...s, narration, audio: undefined } : s,
          ),
        },
        revision,
      );
      return { project, track: next };
    });
  }
  upgrade(
    projectId: string,
    sceneId: string,
    revision: number,
    version: number,
  ) {
    return transaction(this.store.db, () => {
      const p = this.store.project(projectId),
        old = this.get(projectId, sceneId);
      if (p.revision !== revision || old.version !== version)
        throw new AppError(409, "项目或旁白已变化。", "REVISION_CONFLICT");
      if (old.mode === "semantic") return { project: p, track: old };
      const track = {
        ...old,
        version: old.version + 1,
        mode: "semantic" as const,
        cues: reconcileCueIds([], checkedSentences(old.narration)),
        requiresUpgrade: undefined,
      };
      insert(this.store.db, track);
      const project = this.store.replace(
        {
          ...p,
          approved: false,
          scenes: p.scenes.map((s) =>
            s.id === sceneId ? { ...s, audio: undefined } : s,
          ),
        },
        revision,
      );
      return { project, track };
    });
  }
}
