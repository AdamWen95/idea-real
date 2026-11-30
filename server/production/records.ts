import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import type { Store } from "../store.js";
import { AppError } from "../errors.js";
import { directorConfig } from "../agent/config.js";
import {
  CreateProduction,
  type ProductionRun,
  type ProductionAttempt,
} from "../../shared/production.js";
import { transaction } from "../visuals/initialize.js";
import { creationDefaults } from "../creation-defaults.js";
import { speechProfile } from './speech-profile.js';
export class ProductionRecords {
  readonly events = new EventEmitter();
  constructor(readonly store: Store) {}
  get(id: string): ProductionRun {
    const row = this.store.db
      .prepare("SELECT body FROM production_runs WHERE id=?")
      .get(id);
    if (!row) throw new AppError(404, "整片任务不存在。");
    return JSON.parse(String(row.body));
  }
  list(projectId?: string): ProductionRun[] {
    return (
      projectId
        ? this.store.db
            .prepare(
              "SELECT body FROM production_runs WHERE projectId=? ORDER BY rowid DESC",
            )
            .all(projectId)
        : this.store.db
            .prepare("SELECT body FROM production_runs ORDER BY rowid DESC")
            .all()
    ).map((r) => JSON.parse(String(r.body)));
  }
  create(projectId: string, value: unknown) {
    const input = CreateProduction.parse(value),
      old = this.store.db
        .prepare("SELECT id FROM production_runs WHERE requestId=?")
        .get(input.requestId);
    if (old) {
      const r = this.get(String(old.id));
      if (r.projectId !== projectId)
        throw new AppError(409, "请求编号已使用。");
      return r;
    }
    const p = this.store.project(projectId);
    if (p.revision !== input.revision)
      throw new AppError(409, "项目已变化，请刷新。");
    if (
      this.list(projectId).some(
        (r) =>
          !["completed", "cancelled", "stale", "ready_for_review"].includes(
            r.status,
          ),
      )
    )
      throw new AppError(409, "该项目已有整片任务，请继续或取消原任务。");
    if (
      input.sceneIds &&
      (!input.fromApproved ||
        new Set(input.sceneIds).size !== input.sceneIds.length ||
        input.sceneIds.some((id) => !p.scenes.some((s) => s.id === id)))
    )
      throw new AppError(400, "局部重做范围无效。");
    if (input.fromApproved && !p.approved)
      throw new AppError(409, "请先确认当前分镜。");
    const now = new Date().toISOString(),
      r: ProductionRun = {
        ...input,
        id: randomUUID(),
        projectId,
        version: 1,
        status: "ready",
        phase: input.fromApproved ? "pages" : "planning",
        message: "制作要求已保存，尚未调用模型。",
        configHash: directorConfig(this.store).configHash,
        createdAt: now,
        updatedAt: now,
        pages: [],
        defaultPlaybackRate: creationDefaults(this.store).playbackRate,
        speechProfile: speechProfile(this.store,p),
      };
    return transaction(this.store.db, () => {
      this.store.db
        .prepare("INSERT INTO production_runs VALUES(?,?,?,?,?,?)")
        .run(
          r.id,
          r.requestId,
          projectId,
          r.status,
          r.version,
          JSON.stringify(r),
        );
      this.link(r.id, r.id, "film");
      return r;
    });
  }
  save(r: ProductionRun) {
    const next = {
      ...r,
      version: r.version + 1,
      updatedAt: new Date().toISOString(),
    };
    if (
      !this.store.db
        .prepare(
          "UPDATE production_runs SET status=?,version=?,body=? WHERE id=? AND version=?",
        )
        .run(next.status, next.version, JSON.stringify(next), r.id, r.version)
        .changes
    )
      throw new AppError(
        409,
        "整片任务状态已变化，请刷新。",
        "PRODUCTION_CONFLICT",
      );
    this.event(r.id, next.message);
    return next;
  }
  patch(id: string, fields: Partial<ProductionRun>) {
    return this.save({ ...this.get(id), ...fields });
  }
  event(id: string, message: string) {
    this.store.db
      .prepare("INSERT INTO production_events(parentId,body) VALUES(?,?)")
      .run(
        id,
        JSON.stringify({ message, createdAt: new Date().toISOString() }),
      );
    this.events.emit("change", id);
  }
  history(id: string, after = 0) {
    return this.store.db
      .prepare(
        "SELECT sequence,body FROM production_events WHERE parentId=? AND sequence>? ORDER BY sequence",
      )
      .all(id, after)
      .map((r) => ({
        sequence: Number(r.sequence),
        ...JSON.parse(String(r.body)),
      }));
  }
  link(parentId: string, childId: string, kind: string) {
    this.store.db
      .prepare("INSERT INTO production_children VALUES(?,?,?)")
      .run(childId, parentId, kind);
  }
  children(id: string) {
    return this.store.db
      .prepare("SELECT childId,kind FROM production_children WHERE parentId=?")
      .all(id) as { childId: string; kind: string }[];
  }
  attempts(id: string): ProductionAttempt[] {
    return this.store.db
      .prepare(
        "SELECT body FROM production_attempts WHERE parentId=? ORDER BY rowid",
      )
      .all(id)
      .map((r) => JSON.parse(String(r.body)));
  }
  recover() {
    for (const r of this.list()) {
      let uncertain = false;
      for (const a of this.attempts(r.id))
        if (a.status === "started") {
          this.store.db
            .prepare("UPDATE production_attempts SET body=? WHERE id=?")
            .run(
              JSON.stringify({
                ...a,
                status: "uncertain",
                errorCode: "PROCESS_INTERRUPTED",
              }),
              a.id,
            );
          uncertain = true;
        }
      if (r.status !== "cancelled" && (r.status === "running" || uncertain))
        this.patch(r.id, {
          status: uncertain ? "uncertain" : "paused",
          message: uncertain
            ? "外部结果不明，请核对记录后再继续。"
            : "整片制作已中断，进度保留，等待手动继续。",
        });
    }
  }
}
