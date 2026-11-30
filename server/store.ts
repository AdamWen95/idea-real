import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  ProjectInput,
  type Project,
  type Asset,
  type Job,
  type JobKind,
  type CallRecord,
} from "../shared/schema.js";
import { reconcileScenes } from "../shared/domain.js";
import { AppError } from "./errors.js";
import { migrate } from "./migrations/index.js";
import { syncVisuals, transaction } from "./visuals/initialize.js";
import { syncNarration } from "./narration/repository.js";
const now = () => new Date().toISOString();
export class Store {
  readonly db: DatabaseSync;
  constructor(readonly root: string) {
    mkdirSync(root, { recursive: true });
    for (const d of ["assets", "exports", "jobs"])
      mkdirSync(join(root, d), { recursive: true });
    this.db = new DatabaseSync(join(root, "idea-reel.sqlite"));
    this.db.exec(
      "PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;",
    );
    try {
      migrate(this.db, root);
    } catch (e) {
      this.db.close();
      throw e;
    }
  }
  close() {
    this.db.close();
  }
  project(id: string): Project {
    const row = this.db
      .prepare("SELECT body FROM projects WHERE id=?")
      .get(id) as { body: string } | undefined;
    if (!row) throw new AppError(404, "项目不存在");
    return JSON.parse(row.body);
  }
  projects(): Project[] {
    return (
      this.db.prepare("SELECT body FROM projects").all() as { body: string }[]
    )
      .map((r) => JSON.parse(r.body))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  create(input: unknown, example = false): Project {
    const data = ProjectInput.parse(input);
    if (new Set(data.scenes.map((s) => s.id)).size !== data.scenes.length)
      throw new AppError(400, "分镜 ID 重复");
    data.scenes = data.scenes.map((s) => ({ ...s, audio: undefined }));
    const p: Project = {
      ...data,
      id: randomUUID(),
      revision: 1,
      approved: false,
      createdAt: now(),
      updatedAt: now(),
      example,
    };
    transaction(this.db, () => {
      this.db
        .prepare("INSERT INTO projects VALUES(?,?,?)")
        .run(p.id, p.revision, JSON.stringify(p));
      syncVisuals(this.db, this.root, p);
      syncNarration(this.db, p);
    });
    return p;
  }
  update(id: string, expected: number, input: unknown): Project {
    const old = this.project(id);
    const data = ProjectInput.parse(input);
    if (new Set(data.scenes.map((s) => s.id)).size !== data.scenes.length)
      throw new AppError(400, "分镜 ID 重复");
    data.scenes = reconcileScenes(old, data.scenes);
    if (data.theme !== old.theme)
      throw new AppError(
        409,
        "画面风格现由整片视觉约定管理，请在画面版本面板切换风格。",
      );
    if (JSON.stringify(data.speech) !== JSON.stringify(old.speech))
      data.scenes = data.scenes.map((s) => ({ ...s, audio: undefined }));
    return this.replace({ ...old, ...data, approved: false }, expected);
  }
  replace(p: Project, expected: number): Project {
    return transaction(this.db, () => {
      const previous = this.db
        .prepare("SELECT revision,body FROM projects WHERE id=?")
        .get(p.id);
      if (!previous) throw new AppError(404, "项目不存在");
      const next = { ...p, revision: expected + 1, updatedAt: now() };
      const result = this.db
        .prepare(
          "UPDATE projects SET revision=?, body=? WHERE id=? AND revision=?",
        )
        .run(next.revision, JSON.stringify(next), p.id, expected);
      if (!result.changes)
        throw new AppError(
          409,
          "项目已在其他操作中更新，请重新加载后再保存。",
          "REVISION_CONFLICT",
        );
      this.db
        .prepare(
          "INSERT OR IGNORE INTO project_revisions(projectId,revision,body) VALUES(?,?,?)",
        )
        .run(p.id, previous.revision, previous.body);
      syncVisuals(this.db, this.root, next);
      syncNarration(this.db, next);
      return next;
    });
  }
  addAsset(asset: Asset) {
    this.db
      .prepare("INSERT INTO assets VALUES(?,?,?)")
      .run(asset.id, asset.projectId, JSON.stringify(asset));
  }
  asset(id: string, projectId?: string): Asset {
    const row = this.db
      .prepare("SELECT body FROM assets WHERE id=?")
      .get(id) as { body: string } | undefined;
    if (!row) throw new AppError(404, "素材不存在");
    const a: Asset = JSON.parse(row.body);
    if (projectId && a.projectId !== projectId)
      throw new AppError(404, "素材不属于当前项目");
    return a;
  }
  assets(projectId: string): Asset[] {
    return (
      this.db
        .prepare("SELECT body FROM assets WHERE projectId=?")
        .all(projectId) as { body: string }[]
    ).map((r) => JSON.parse(r.body));
  }
  job(id: string): Job {
    const row = this.db.prepare("SELECT body FROM jobs WHERE id=?").get(id) as
      { body: string } | undefined;
    if (!row) throw new AppError(404, "任务不存在");
    return JSON.parse(row.body);
  }
  jobs(projectId?: string): Job[] {
    const rows = (
      projectId
        ? this.db
            .prepare("SELECT body FROM jobs WHERE projectId=?")
            .all(projectId)
        : this.db.prepare("SELECT body FROM jobs").all()
    ) as { body: string }[];
    return rows
      .map((r) => JSON.parse(r.body))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  enqueue(
    projectId: string,
    revision: number,
    kind: JobKind,
    payload: Record<string, unknown>,
  ): Job {
    const p = this.project(projectId);
    if (p.revision !== revision)
      throw new AppError(409, "项目版本已变化，请刷新。");
    if (
      this.jobs(projectId).some(
        (j) => j.status === "queued" || j.status === "running",
      )
    )
      throw new AppError(409, "此项目已有任务正在执行，请等待或取消。");
    const j: Job = {
      id: randomUUID(),
      projectId,
      revision,
      kind,
      payload,
      status: "queued",
      progress: 0,
      message: "等待执行",
      createdAt: now(),
      updatedAt: now(),
    };
    this.db
      .prepare("INSERT INTO jobs VALUES(?,?,?,?)")
      .run(j.id, projectId, j.status, JSON.stringify(j));
    return j;
  }
  saveJob(job: Job) {
    job.updatedAt = now();
    this.db
      .prepare("UPDATE jobs SET status=?, body=? WHERE id=?")
      .run(job.status, JSON.stringify(job), job.id);
  }
  recover() {
    for (const j of this.jobs())
      if (j.status === "running" || j.status === "queued") {
        j.status = "interrupted";
        j.message = "应用上次运行中断；请检查调用记录后手动恢复。";
        this.saveJob(j);
      }
  }
  saveCall(call: CallRecord) {
    this.db
      .prepare(
        "INSERT INTO calls VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body",
      )
      .run(call.id, call.projectId, JSON.stringify(call));
  }
  calls(projectId: string): CallRecord[] {
    return (
      this.db
        .prepare("SELECT body FROM calls WHERE projectId=?")
        .all(projectId) as { body: string }[]
    ).map((r) => JSON.parse(r.body));
  }
  setting<T>(key: string): T | undefined {
    const r = this.db
      .prepare("SELECT body FROM settings WHERE key=?")
      .get(key) as { body: string } | undefined;
    return r ? JSON.parse(r.body) : undefined;
  }
  setSetting(key: string, value: unknown) {
    this.db
      .prepare(
        "INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET body=excluded.body",
      )
      .run(key, JSON.stringify(value));
  }
}
