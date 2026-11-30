import { randomUUID } from "node:crypto";
import type { Store } from "./store.js";
import type {
  WorkflowRun,
  RunStatus,
  RunStep,
  RunArtifact,
} from "../shared/sandbox.js";
import { AppError } from "./errors.js";
const now = () => new Date().toISOString();
export class Workflows {
  constructor(readonly store: Store) {}
  clearCleanup(id: string) {
    const run = this.get(id);
    if (run.errorCode !== "CONTAINER_CREATE_UNCERTAIN") return;
    run.errorCode = undefined;
    this.store.db
      .prepare("UPDATE workflow_runs SET body=? WHERE id=?")
      .run(JSON.stringify(run), id);
    this.step(
      id,
      "cleanup-confirmed",
      run.status,
      "已核对并清理创建结果不明的容器，原任务仍保持结束状态。",
    );
  }
  create(
    input: Omit<
      WorkflowRun,
      "id" | "status" | "progress" | "message" | "createdAt" | "updatedAt"
    >,
    onCreated?: (run: WorkflowRun) => void,
  ) {
    const run: WorkflowRun = {
      ...input,
      id: randomUUID(),
      status: "queued",
      progress: 0,
      message: "等待隔离预览",
      createdAt: now(),
      updatedAt: now(),
    };
    const db = this.store.db;
    db.exec("BEGIN IMMEDIATE");
    try {
      if (
        Number(
          db
            .prepare(
              "SELECT COUNT(*) n FROM workflow_runs WHERE status IN ('queued','running')",
            )
            .get()!.n,
        ) >= 8
      )
        throw new AppError(409, "预览队列已满，请等待已有任务。");
      if (
        db
          .prepare(
            "SELECT id FROM workflow_runs WHERE inputHash=? AND status IN ('queued','running')",
          )
          .get(run.inputHash)
      )
        throw new AppError(409, "相同预览已在队列中。");
      db.prepare("INSERT INTO workflow_runs VALUES(?,?,?,?,?)").run(
        run.id,
        run.projectId ?? null,
        run.status,
        run.inputHash,
        JSON.stringify(run),
      );
      this.step(run.id, "queued", "queued", run.message);
      onCreated?.(run);
      db.exec("COMMIT");
      return run;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  get(id: string): WorkflowRun {
    const row = this.store.db
      .prepare("SELECT body FROM workflow_runs WHERE id=?")
      .get(id) as { body: string } | undefined;
    if (!row) throw new AppError(404, "预览任务不存在");
    return JSON.parse(row.body);
  }
  list(): WorkflowRun[] {
    return (
      this.store.db
        .prepare("SELECT body FROM workflow_runs ORDER BY rowid DESC LIMIT 100")
        .all() as { body: string }[]
    ).map((r) => JSON.parse(r.body));
  }
  transition(
    id: string,
    from: RunStatus,
    to: RunStatus,
    patch: Partial<
      Pick<WorkflowRun, "progress" | "message" | "errorCode">
    > = {},
  ) {
    const old = this.get(id);
    if (old.status !== from) return undefined;
    if (!["queued", "running"].includes(from))
      throw new AppError(409, "已结束任务不能被旧结果更新。");
    const next = { ...old, ...patch, status: to, updatedAt: now() };
    const result = this.store.db
      .prepare(
        "UPDATE workflow_runs SET status=?,body=? WHERE id=? AND status=?",
      )
      .run(to, JSON.stringify(next), id, from);
    return result.changes ? next : undefined;
  }
  step(runId: string, name: string, status: RunStatus, message: string) {
    const step = { runId, name, status, message, createdAt: now() };
    const result = this.store.db
      .prepare("INSERT INTO workflow_steps(runId,body) VALUES(?,?)")
      .run(runId, JSON.stringify(step));
    return { ...step, sequence: Number(result.lastInsertRowid) };
  }
  steps(runId: string): RunStep[] {
    return (
      this.store.db
        .prepare(
          "SELECT sequence,body FROM workflow_steps WHERE runId=? ORDER BY sequence",
        )
        .all(runId) as { sequence: number; body: string }[]
    ).map((r) => ({ ...JSON.parse(r.body), sequence: r.sequence }));
  }
  addArtifact(a: RunArtifact) {
    if (this.get(a.runId).status !== "running")
      throw new AppError(409, "任务不再接受产物");
    this.store.db
      .prepare("INSERT INTO workflow_artifacts VALUES(?,?,?)")
      .run(a.id, a.runId, JSON.stringify(a));
  }
  artifacts(runId: string): RunArtifact[] {
    return (
      this.store.db
        .prepare("SELECT body FROM workflow_artifacts WHERE runId=?")
        .all(runId) as { body: string }[]
    ).map((r) => JSON.parse(r.body));
  }
  recover() {
    const interrupted: WorkflowRun[] = [];
    for (const r of this.list())
      if (["queued", "running"].includes(r.status)) {
        const next = this.transition(r.id, r.status, "interrupted", {
          message: "应用运行中断；已保留输入与记录，请手动重新预览。",
        });
        if (next) {
          this.step(r.id, "recovered", "interrupted", next.message);
          interrupted.push(next);
        }
      }
    return interrupted;
  }
}
