import Fastify from "fastify";
import staticFiles from "@fastify/static";
import multipart from "@fastify/multipart";
import { createReadStream, existsSync } from "node:fs";
import { resolve, join } from "node:path";
import { randomBytes } from "node:crypto";
import {workspaceIdentity} from '../scripts/startup/identity.mjs';
import { z, ZodError } from "zod";
import { Store } from "./store.js";
import { JobRunner } from "./jobs.js";
import { AppError } from "./errors.js";
import { Id, ProjectInput, type Job } from "../shared/schema.js";
import { exampleProject } from "../shared/example.js";
import {
  assetPath,
  importAsset,
  MAX_FILE,
  validateReferences,
} from "./assets.js";
import { publicSettings, saveSettings, voices } from "./settings.js";
import { browserPath, ffmpegPath } from "./media.js";
import { SandboxService } from "./sandbox/service.js";
import { sandboxRoutes } from "./sandbox/routes.js";
import { DirectorService } from "./agent/service.js";
import { directorRoutes } from "./agent/routes.js";
import { VisualRenderer } from "./visuals/render.js";
import { visualRoutes } from "./visuals/routes.js";
import { narrationRoutes } from "./narration/routes.js";
import { QualityService } from "./quality/service.js";
import { qualityRoutes } from "./quality/routes.js";
import { ProductionService } from './production/service.js';
import { productionRoutes } from './production/routes.js';
import { creationDefaults, creationDefaultRoutes } from './creation-defaults.js';
import { OutputRate } from '../shared/output-pace.js';
import { assertBeatNarration } from './visuals/story-beats.js';
export async function buildApp(root: string, port = 4327, options: {quality?:ConstructorParameters<typeof QualityService>[2]} = {}) {
  const store = new Store(resolve(root));
  const runner = new JobRunner(store);
  const sandbox = new SandboxService(store);
  const visuals = new VisualRenderer(store, sandbox);
  const quality = new QualityService(store, visuals, options.quality);
  runner.visuals = visuals;
  const director = new DirectorService(store, {
    jobs: runner,
    sandbox,
    visuals,
  });
  const production = new ProductionService(store,director,quality,visuals,runner);
  const token = randomBytes(32).toString("hex");
  const app = Fastify({
    logger: false,
    bodyLimit: 1024 * 1024,
    requestTimeout: 60000,
  });
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const origins = new Set([...hosts].map((h) => `http://${h}`));
  app.addHook("onRequest", async (req, reply) => {
    reply
      .header("X-Content-Type-Options", "nosniff")
      .header("Referrer-Policy", "no-referrer")
      .header("Cache-Control", "no-store");
    reply.header(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    );
    if (
      !hosts.has(req.headers.host ?? "") ||
      (req.headers.origin && !origins.has(req.headers.origin))
    )
      throw new AppError(403, "仅允许通过本机工作台访问。");
    if (
      !["GET", "HEAD"].includes(req.method) &&
      req.headers["x-ideareel-token"] !== token
    )
      throw new AppError(403, "写入凭证无效，请刷新工作台。");
  });
  app.setErrorHandler((e, req, reply) => {
    if (e instanceof ZodError)
      return reply.code(400).send({
        error:
          "输入未通过校验：" +
          e.issues
            .map((i) => i.path.join(".") || "内容")
            .slice(0, 4)
            .join("、"),
        code: "VALIDATION",
      });
    if (e instanceof AppError)
      return reply.code(e.statusCode).send({ error: e.message, code: e.code });
    if ((e as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE")
      return reply.code(413).send({ error: "单个文件不能超过 20 MB。" });
    const status = (e as { statusCode?: number }).statusCode;
    return reply
      .code(status && status >= 400 && status < 500 ? status : 500)
      .send({
        error:
          status === 413
            ? "内容超过大小限制。"
            : "处理失败，原内容已保留。请检查文件权限或运行环境。",
        requestId: req.id,
      });
  });
  await app.register(multipart, {
    limits: { fileSize: MAX_FILE, files: 1, fields: 0 },
  });
  const pid = (params: unknown) => z.object({ id: Id }).parse(params).id;
  sandboxRoutes(app, sandbox);
  directorRoutes(app, director);
  visualRoutes(app, visuals, runner);
  narrationRoutes(app, visuals);
  qualityRoutes(app, quality);
  productionRoutes(app,production);
  app.get("/api/bootstrap", async () => ({ token, version: "0.7.0" }));
  app.get("/api/health", async () => {
    let browser = false;
    try {
      browserPath();
      browser = true;
    } catch {}
    return {
      ok: true,
      application: 'ideareel',
      dataIdentity: workspaceIdentity(store.root),
      browser,
      ffmpeg: existsSync(ffmpegPath),
      platform: process.platform,
    };
  });
  app.get("/api/projects", async () => store.projects());
  app.post("/api/projects", async (req) => {
    return createProject(store,req.body);
  });
  app.get("/api/projects/:id", async (req) => {
    const id = pid(req.params);
    return {
      project: store.project(id),
      assets: store.assets(id),
      jobs: store.jobs(id),
      calls: store.calls(id),
      visual: visuals.repo.project(id),
    };
  });
  app.put("/api/projects/:id", async (req) => {
    const id = pid(req.params);
    const { revision, ...data } = ProjectInput.extend({
      revision: z.number().int().positive(),
    })
      .strict()
      .parse(req.body);
    validateReferences(store, id, data.scenes);
    return store.update(id, revision, data);
  });
  app.post("/api/projects/:id/approve", async (req) => {
    const id = pid(req.params);
    const { revision } = z
      .object({ revision: z.number().int().positive() })
      .parse(req.body);
    const p = store.project(id);
    validateReferences(store, id, p.scenes);
    for (const scene of p.scenes) if (scene.narration.trim()) assertBeatNarration(scene, scene.narration);
    return store.replace({ ...p, approved: true }, revision);
  });
  app.post("/api/projects/:id/assets", async (req) => {
    const id = pid(req.params);
    store.project(id);
    const data = await req.file();
    if (!data) throw new AppError(400, "请选择资料文件。");
    return importAsset(store, id, data.filename, await data.toBuffer());
  });
  app.get("/api/assets/:id/file", async (req, reply) => {
    const id = pid(req.params);
    const a = store.asset(id);
    const path = assetPath(store, id);
    if (!existsSync(path))
      throw new AppError(404, "素材文件已缺失，请重新导入或生成。");
    return reply.type(a.mime).send(createReadStream(path));
  });
  app.post("/api/projects/:id/jobs", async (req) => {
    const id = pid(req.params);
    const body = z
      .object({
        revision: z.number().int().positive(),
        kind: z.enum([
          "storyboard",
          "narration",
          "refine",
          "speech",
          "export",
          "preview",
        ]),
        sceneId: Id.optional(),
        instruction: z.string().trim().min(1).max(2000).optional(),
        captions: z.boolean().optional(),
        playbackRate: OutputRate.optional(),
      })
      .strict()
      .parse(req.body);
    const p = store.project(id);
    if (
      ["narration", "speech", "export", "preview"].includes(body.kind) &&
      !p.approved
    )
      throw new AppError(400, "请先确认当前分镜。");
    if (body.kind === "refine" && (!body.sceneId || !body.instruction))
      throw new AppError(400, "请填写分镜修改要求。");
    const { revision, kind, ...payload } = body;
    if (kind === "export" && payload.playbackRate === undefined)
      payload.playbackRate = creationDefaults(store).playbackRate;
    const j = store.enqueue(id, revision, kind, payload);
    runner.kick();
    return j;
  });
  app.post("/api/jobs/:id/cancel", async (req) =>
    runner.cancel(pid(req.params)),
  );
  app.get("/api/projects/:id/events", async (req, reply) => {
    const id = pid(req.params);
    store.project(id);
    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      Connection: "keep-alive",
    });
    const send = (j: Job) => {
      if (j.projectId === id && !reply.raw.destroyed)
        reply.raw.write(`data: ${JSON.stringify(j)}\n\n`);
    };
    store.jobs(id).forEach(send);
    runner.events.on("job", send);
    const heartbeat = setInterval(
      () => reply.raw.write(": heartbeat\n\n"),
      15000,
    );
    reply.raw.on("close", () => {
      clearInterval(heartbeat);
      runner.events.off("job", send);
    });
  });
  app.get("/api/settings", async () => publicSettings(store));
  creationDefaultRoutes(app, store);
  app.put("/api/settings", async (req) => saveSettings(store, req.body));
  app.get("/api/voices", async () => voices());
  app.get("/api/exports/:id/:file", async (req, reply) => {
    const { id, file } = z
      .object({
        id: Id,
        file: z.enum([
          "video.mp4",
          "subtitles.srt",
          "narration.txt",
          "manifest.json",
        ]),
      })
      .parse(req.params);
    const job = store.job(id);
    if (
      !["export", "preview", "scene-preview"].includes(job.kind) ||
      job.status !== "completed"
    )
      throw new AppError(404, "该导出尚未完成。");
    const path = join(store.root, "exports", id, file);
    if (!existsSync(path))
      throw new AppError(404, "导出文件缺失，请重新导出。");
    reply.header(
      "Content-Disposition",
      `${file === "video.mp4" ? "inline" : "attachment"}; filename="${file}"`,
    );
    return reply
      .type(
        file.endsWith(".mp4")
          ? "video/mp4"
          : file.endsWith(".json")
            ? "application/json"
            : "text/plain; charset=utf-8",
      )
      .sendFile(file, join(store.root, "exports", id), {
        acceptRanges: true,
        cacheControl: false,
      });
  });
  await app.register(staticFiles, {
    root: resolve("dist/web"),
    serve: existsSync(resolve("dist/web")),
    decorateReply: true,
  });
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith("/api/") || req.url.split("?")[0] !== "/")
      return reply.code(404).send({ error: "页面不存在" });
    return reply.sendFile("index.html");
  });
  app.addHook("onClose", async () => {
    await production.stop();
    await quality.stop();
    await director.stop();
    await runner.stop();
    await sandbox.stop();
    await visuals.stop();
    store.close();
  });
  return { app, store, runner, sandbox, director, visuals, quality, production, token };
}

import { createProject } from './create-project.js';
