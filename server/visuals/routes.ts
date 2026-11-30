import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { Id } from "../../shared/schema.js";
import { VisualDraft, FilmKitDraft } from "../../shared/visuals.js";
import type { VisualRenderer } from "./render.js";
import type { JobRunner } from "../jobs.js";
import { AppError } from "../errors.js";
export function visualRoutes(
  app: FastifyInstance,
  visuals: VisualRenderer,
  jobs: JobRunner,
) {
  const id = (params: unknown) => z.object({ id: Id }).parse(params).id;
  const summary = async (runId: string) => {
    const run = visuals.sandbox.records.get(runId);
    if (run.status === "completed" && run.input.programId)
      await visuals.publishCheck(run.input.programId, run);
    return {
      id: run.id,
      status: run.status,
      message: run.message,
      progress: run.progress,
      artifacts: visuals.sandbox.records.artifacts(runId),
    };
  };
  app.get("/api/visuals/checks/:id", async (req) => summary(id(req.params)));
  app.get("/api/projects/:id/visuals", async (req) =>
    visuals.repo.project(id(req.params)),
  );
  app.post("/api/projects/:id/programs", async (req) => {
    const projectId = id(req.params),
      { revision, ...input } = VisualDraft.extend({
        revision: z.number().int().positive(),
      }).parse(req.body);
    if (visuals.store.project(projectId).revision !== revision)
      throw new AppError(409, "项目已变化，请重新读取。");
    return visuals.repo.draft(projectId, input);
  });
  app.get("/api/visuals/programs/:id", async (req) =>
    visuals.repo.program(id(req.params)),
  );
  app.post("/api/visuals/programs/:id/check", async (req) => {
    const { times } = z
      .object({
        times: z.array(z.number().min(0).max(300)).min(1).max(16).default([0]),
      })
      .strict()
      .parse(req.body);
    return summary((await visuals.check(id(req.params), times)).id);
  });
  app.post("/api/projects/:id/visuals/accept", async (req) => {
    const { sceneId, headVersion, programId } = z
      .object({
        sceneId: Id,
        headVersion: z.number().int().positive(),
        programId: Id,
      })
      .strict()
      .parse(req.body);
    return visuals.repo.accept(id(req.params), sceneId, headVersion, programId);
  });
  app.post("/api/visuals/programs/:id/preview", async (req) => {
    const input = z
      .object({
        from: z.number().min(0).max(300).default(0),
        duration: z.number().min(0.1).max(8).default(4),
      })
      .strict()
      .parse(req.body);
    const program = visuals.repo.program(id(req.params));
    const p = visuals.store.project(program.projectId);
    const job = visuals.store.enqueue(p.id, p.revision, "scene-preview", {
      programId: program.id,
      ...input,
    });
    jobs.kick();
    return job;
  });
  app.post("/api/projects/:id/filmkits", async (req) =>
    visuals.repo.createKit(id(req.params), FilmKitDraft.parse(req.body)),
  );
  app.post("/api/visuals/filmkits/:id/check", async (req) =>
    visuals.kitCheck(id(req.params)),
  );
  app.post("/api/projects/:id/filmkits/freeze", async (req) => {
    const { kitId, expectedKitId, reportRunId } = z
      .object({ kitId: Id, expectedKitId: Id, reportRunId: Id })
      .strict()
      .parse(req.body);
    const kit = visuals.repo.kit(kitId, id(req.params));
    visuals.repo.checkKit(kit.id, reportRunId);
    return visuals.repo.freezeKit(kit.projectId, kit.id, expectedKitId);
  });
}
