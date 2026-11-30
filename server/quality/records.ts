import { EventEmitter } from "node:events";
import type { Store } from "../store.js";
import { AppError } from "../errors.js";
import { settleProduction } from '../production/budget.js';
import type { QualityRun, QualityAttempt } from "../../shared/quality.js";
export class QualityRecords {
  events = new EventEmitter();
  constructor(readonly store: Store) {}
  get(id: string): QualityRun {
    const row = this.store.db
      .prepare("SELECT body FROM quality_runs WHERE id=?")
      .get(id);
    if (!row) throw new AppError(404, "质检任务不存在。");
    return JSON.parse(String(row.body));
  }
  list(projectId?: string): QualityRun[] {
    return (
      projectId
        ? this.store.db
            .prepare(
              "SELECT body FROM quality_runs WHERE projectId=? ORDER BY rowid DESC",
            )
            .all(projectId)
        : this.store.db
            .prepare("SELECT body FROM quality_runs ORDER BY rowid DESC")
            .all()
    ).map((r) => JSON.parse(String(r.body)));
  }
  byRequest(id: string): QualityRun | undefined {
    const row = this.store.db
      .prepare("SELECT body FROM quality_runs WHERE requestId=?")
      .get(id);
    return row ? JSON.parse(String(row.body)) : undefined;
  }
  insert(r: QualityRun) {
    this.store.db
      .prepare("INSERT INTO quality_runs VALUES(?,?,?,?,?,?)")
      .run(
        r.id,
        r.requestId,
        r.projectId,
        r.status,
        r.version,
        JSON.stringify(r),
      );
  }
  save(r: QualityRun) {
    const next = {
      ...r,
      version: r.version + 1,
      updatedAt: new Date().toISOString(),
    };
    if (
      !this.store.db
        .prepare(
          "UPDATE quality_runs SET status=?,version=?,body=? WHERE id=? AND version=?",
        )
        .run(next.status, next.version, JSON.stringify(next), r.id, r.version)
        .changes
    )
      throw new AppError(409, "质检状态已变化，请刷新。", "QUALITY_CONFLICT");
    this.event(r.id, next.message);
    return next;
  }
  event(id: string, message: string) {
    this.store.db
      .prepare("INSERT INTO quality_events(runId,body) VALUES(?,?)")
      .run(
        id,
        JSON.stringify({ message, createdAt: new Date().toISOString() }),
      );
    this.events.emit("change", id);
  }
  history(id: string, after = 0) {
    return this.store.db
      .prepare(
        "SELECT sequence,body FROM quality_events WHERE runId=? AND sequence>? ORDER BY sequence",
      )
      .all(id, after)
      .map((r) => ({
        sequence: Number(r.sequence),
        ...JSON.parse(String(r.body)),
      }));
  }
  attempts(id: string): QualityAttempt[] {
    return this.store.db
      .prepare("SELECT body FROM quality_attempts WHERE runId=? ORDER BY rowid")
      .all(id)
      .map((r) => JSON.parse(String(r.body)));
  }
  attempt(a: QualityAttempt) {
    settleProduction(this.store,a.id,a);
    this.store.db
      .prepare(
        "INSERT INTO quality_attempts VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body",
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
      if (r.status !== "cancelled" && (r.status === "running" || uncertain))
        this.save({
          ...r,
          status: uncertain ? "uncertain" : "paused",
          message: uncertain
            ? "外部请求结果不明，请核对服务记录。"
            : "检查中断，已有报告和额度已保留。",
        });
    }
  }
}
