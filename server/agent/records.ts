import { EventEmitter } from "node:events";
import type { Store } from "../store.js";
import { AppError } from "../errors.js";
import { settleProduction } from '../production/budget.js';
import { transaction } from '../visuals/initialize.js';
import type {
  DirectorRun,
  DirectorEvent,
  DirectorAttempt,
} from "../../shared/director.js";
export class DirectorRecords {
  readonly events = new EventEmitter();
  constructor(readonly store: Store) {}
  transaction<T>(fn: () => T): T {
    return transaction(this.store.db,fn);
  }
  get(id: string): DirectorRun {
    const row = this.store.db
      .prepare("SELECT body FROM director_runs WHERE id=?")
      .get(id) as { body: string } | undefined;
    if (!row) throw new AppError(404, "导演任务不存在。");
    return JSON.parse(row.body);
  }
  list(projectId?: string): DirectorRun[] {
    const rows = (
      projectId
        ? this.store.db
            .prepare(
              "SELECT body FROM director_runs WHERE projectId=? ORDER BY rowid DESC",
            )
            .all(projectId)
        : this.store.db
            .prepare("SELECT body FROM director_runs ORDER BY rowid DESC")
            .all()
    ) as { body: string }[];
    return rows.map((r) => JSON.parse(r.body));
  }
  byRequest(id: string): DirectorRun | undefined {
    const row = this.store.db
      .prepare("SELECT body FROM director_runs WHERE requestId=?")
      .get(id) as { body: string } | undefined;
    return row ? JSON.parse(row.body) : undefined;
  }
  insert(r: DirectorRun) {
    if (
      this.list(r.projectId).some(
        (x) => !["completed", "cancelled", "stale"].includes(x.status) && !(r.pipeline?.mode==='page'&&x.pipeline?.mode==='page'&&r.pipeline.parentId===x.pipeline.parentId&&!(r.visualSceneIds??[]).some(id=>x.visualSceneIds?.includes(id))),
      )
    )
      throw new AppError(409, "该项目已有导演任务，请继续或取消原任务。");
    this.store.db
      .prepare("INSERT INTO director_runs VALUES(?,?,?,?,?,?)")
      .run(
        r.id,
        r.requestId,
        r.projectId,
        r.status,
        r.version,
        JSON.stringify(r),
      );
  }
  save(r: DirectorRun) {
    const next = {
      ...r,
      version: r.version + 1,
      updatedAt: new Date().toISOString(),
    };
    const result = this.store.db
      .prepare(
        "UPDATE director_runs SET status=?,version=?,body=? WHERE id=? AND version=?",
      )
      .run(next.status, next.version, JSON.stringify(next), r.id, r.version);
    if (!result.changes)
      throw new AppError(409, "导演任务状态已变化，请刷新。", "RUN_CONFLICT");
    return next;
  }
  check(id: string, version: number) {
    const r = this.get(id);
    if (r.version !== version)
      throw new AppError(409, "导演任务状态已变化，请刷新。");
    return r;
  }
  event(runId: string, kind: string, message: string) {
    const event = { runId, kind, message, createdAt: new Date().toISOString() };
    const result = this.store.db
      .prepare("INSERT INTO director_events(runId,body) VALUES(?,?)")
      .run(runId, JSON.stringify(event));
    // Consumers reread committed events; an emission is only a wakeup hint.
    this.events.emit("change", runId);
    return { ...event, sequence: Number(result.lastInsertRowid) };
  }
  history(id: string, after = 0): DirectorEvent[] {
    return (
      this.store.db
        .prepare(
          "SELECT sequence,body FROM director_events WHERE runId=? AND sequence>? ORDER BY sequence",
        )
        .all(id, after) as { sequence: number; body: string }[]
    ).map((row) => ({ ...JSON.parse(row.body), sequence: row.sequence }));
  }
  attempts(id: string): DirectorAttempt[] {
    return (
      this.store.db
        .prepare(
          "SELECT body FROM director_attempts WHERE runId=? ORDER BY rowid",
        )
        .all(id) as { body: string }[]
    ).map((row) => JSON.parse(row.body));
  }
  attempt(a: DirectorAttempt) {
    settleProduction(this.store,a.id,a);
    this.store.db
      .prepare(
        "INSERT INTO director_attempts VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body",
      )
      .run(a.id, a.runId, JSON.stringify(a));
  }
  recover() {
    for (const r of this.list()) {
      let uncertain = false;
      for (const a of this.attempts(r.id))
        if (a.status === "started") {
          this.attempt({
            ...a,
            status: "uncertain",
            errorCode: "PROCESS_INTERRUPTED",
          });
          uncertain = true;
        }
      if (
        (r.status === "running" || uncertain) &&
        !["completed", "cancelled", "stale"].includes(r.status)
      ) {
        this.save({
          ...r,
          status: uncertain ? "uncertain" : "paused",
          message: uncertain
            ? "上次模型请求结果不明，请核对服务记录。"
            : "上次运行中断，已保留确认与完成步骤，请手动继续。",
        });
        this.event(r.id, "recovery", "启动恢复完成；未发起模型请求。");
      }
    }
  }
}
