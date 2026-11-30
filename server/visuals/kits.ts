import { randomUUID } from "node:crypto";
import { FilmKitDraft, type FilmKit } from "../../shared/visuals.js";
import type { Store } from "../store.js";
import { AppError } from "../errors.js";
import { digest } from "./fingerprint.js";
import { currentKit, syncVisuals, transaction } from "./initialize.js";
import { validateKitReport } from "./checks.js";
import { warmComponents } from "../../shared/style-packs/warm-components.js";

export class FilmKitRepository {
  constructor(private readonly store: Store) {}
  kit(id: string, projectId?: string): FilmKit {
    const row = this.store.db
      .prepare("SELECT body FROM filmkit_versions WHERE id=?")
      .get(id);
    if (!row) throw new AppError(404, "整片视觉约定不存在。");
    const kit: FilmKit = JSON.parse(String(row.body));
    if (projectId && kit.projectId !== projectId)
      throw new AppError(404, "视觉约定不属于当前项目。");
    return kit;
  }
  history(projectId: string): FilmKit[] {
    return this.store.db
      .prepare(
        "SELECT body FROM filmkit_versions WHERE projectId=? ORDER BY version DESC",
      )
      .all(projectId)
      .map((row) => JSON.parse(String(row.body)));
  }
  createKit(projectId: string, value: unknown): FilmKit {
    const { library = [], ...input } = FilmKitDraft.parse(value);
    if (library.length && input.style !== "warm")
      throw new AppError(400, "暖色组件库只能用于暖色叙事风格。");
    if (new Set(library).size !== library.length)
      throw new AppError(400, "不能重复选择同一组件。");
    input.components.push(...library.map(name => {
      const { source, sample } = warmComponents.find(c => c.name === name)!;
      return { name, source, sample: { ...sample } };
    }));
    if (input.components.length > 12)
      throw new AppError(400, "自定义组件与组件库合计最多12项。");
    if (
      new Set(input.components.map((c) => c.name)).size !==
      input.components.length
    )
      throw new AppError(400, "视觉组件名称不能重复。");
    return transaction(this.store.db, () => {
      this.store.project(projectId);
      const version = Number(
        this.store.db
          .prepare(
            "SELECT COALESCE(MAX(version),0)+1 n FROM filmkit_versions WHERE projectId=?",
          )
          .get(projectId)!.n,
      );
      const kit: FilmKit = {
        ...input,
        id: randomUUID(),
        projectId,
        version,
        status: "draft",
        components: input.components.map((c) => ({ ...c, hash: digest(c) })),
        createdAt: new Date().toISOString(),
      };
      this.store.db
        .prepare("INSERT INTO filmkit_versions VALUES(?,?,?,?,?)")
        .run(kit.id, projectId, version, kit.status, JSON.stringify(kit));
      return kit;
    });
  }
  checkKit(id: string, reportRunId: string): FilmKit {
    return transaction(this.store.db, () => {
      const kit = this.kit(id);
      validateKitReport(this.store.db, kit, reportRunId);
      if (kit.status === "frozen") return kit;
      const next = {
        ...kit,
        status: "checked" as const,
        reportRunId,
        error: undefined,
      };
      this.store.db
        .prepare("UPDATE filmkit_versions SET status=?,body=? WHERE id=?")
        .run(next.status, JSON.stringify(next), id);
      return next;
    });
  }
  freezeKit(projectId: string, id: string, expectedKitId: string): FilmKit {
    return transaction(this.store.db, () => {
      const kit = this.kit(id, projectId),
        current = currentKit(this.store.db, projectId);
      if (current.id !== expectedKitId)
        throw new AppError(
          409,
          "整片视觉约定已经变化，请刷新。",
          "KIT_CONFLICT",
        );
      if (!["checked", "frozen"].includes(kit.status) || !kit.reportRunId)
        throw new AppError(409, "请先完成整片视觉组件检查。");
      validateKitReport(this.store.db, kit, kit.reportRunId);
      const next = { ...kit, status: "frozen" as const };
      const changed = this.store.db
        .prepare(
          "UPDATE project_visual_settings SET kitId=? WHERE projectId=? AND kitId=?",
        )
        .run(id, projectId, expectedKitId);
      if (!changed.changes)
        throw new AppError(409, "整片视觉约定已经变化。", "KIT_CONFLICT");
      this.store.db
        .prepare("UPDATE filmkit_versions SET status=?,body=? WHERE id=?")
        .run(next.status, JSON.stringify(next), id);
      syncVisuals(
        this.store.db,
        this.store.root,
        this.store.project(projectId),
      );
      return next;
    });
  }
}
