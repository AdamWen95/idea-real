import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { Id, SceneSchema } from "../../shared/schema.js";
import { DirectorBudget, DirectorRoles } from "../../shared/director.js";
import type { DirectorService } from "./service.js";
import { reopenNarration } from "./timing.js";
import { saveManualNarration } from "./manual-narration.js";
import { toolSchemas } from "./tools.js";
const Action = z.object({ version: z.number().int().positive() }).strict();
export function directorRoutes(app: FastifyInstance, service: DirectorService) {
  const id = (params: unknown) => z.object({ id: Id }).parse(params).id;
  app.get("/api/director/roles", async () =>
    DirectorRoles.parse(service.store.setting("director.roles") ?? {}),
  );
  app.put("/api/director/roles", async (req) => {
    const roles = DirectorRoles.parse(req.body);
    service.store.setSetting("director.roles", roles);
    return roles;
  });
  app.get("/api/projects/:id/director", async (req) => {
    const projectId = id(req.params);
    service.store.project(projectId);
    return service.records
      .list(projectId)
      .map(({ messages, materials, programs, ...r }) => ({
        ...r,
        programCount: programs.length,
      }));
  });
  app.post("/api/projects/:id/director", async (req) =>
    service.create(id(req.params), req.body),
  );
  app.get("/api/director/runs/:id", async (req) => {
    const runId = id(req.params);
    return {
      run: service.records.get(runId),
      events: service.records.history(runId),
      attempts: service.records.attempts(runId),
    };
  });
  app.post("/api/director/runs/:id/start", async (req) => {
    const { version, ...options } = Action.extend({
      message: z.string().trim().max(3000).optional(),
      acknowledgeUncertain: z.boolean().optional(),
    }).parse(req.body);
    return service.start(id(req.params), version, options);
  });
  app.post("/api/director/runs/:id/approve", async (req) => {
    const { version, proposalId } = Action.extend({ proposalId: Id }).parse(
      req.body,
    );
    return service.approve(id(req.params), version, proposalId);
  });
  app.post("/api/director/runs/:id/budget", async (req) => {
    const { version, budget } = Action.extend({ budget: DirectorBudget }).parse(
      req.body,
    );
    return service.updateBudget(id(req.params), version, budget);
  });
  app.post("/api/director/runs/:id/timing", async (req) => {
    const { version, targetSeconds, layoutFixes } = Action.extend({
      targetSeconds: z.number().int().min(60).max(180),
      layoutFixes: z
        .array(
          z.object({ sceneId: Id, items: SceneSchema.shape.items }).strict(),
        )
        .max(24)
        .optional(),
    }).parse(req.body);
    return reopenNarration(
      service.records,
      id(req.params),
      version,
      targetSeconds,
      layoutFixes,
    );
  });
  app.post("/api/director/runs/:id/manual-narration", async (req) => {
    const { version, scenes } = Action.extend({
      scenes: toolSchemas.submit_narration.shape.scenes,
    }).parse(req.body);
    return saveManualNarration(service.records, id(req.params), version, {
      scenes,
    });
  });
  app.post("/api/director/runs/:id/revise", async (req) => {
    const { version, proposalId, message } = Action.extend({
      proposalId: Id,
      message: z.string().trim().min(1).max(3000),
    }).parse(req.body);
    return service.revise(id(req.params), version, proposalId, message);
  });
  for (const name of ["pause", "cancel"] as const)
    app.post(`/api/director/runs/:id/${name}`, async (req) =>
      service.pause(
        id(req.params),
        Action.parse(req.body).version,
        name === "cancel",
      ),
    );
  app.get("/api/director/runs/:id/events", async (req, reply) => {
    const runId = id(req.params);
    service.records.get(runId);
    const query = z
      .object({ after: z.coerce.number().int().min(0).default(0) })
      .parse(req.query);
    const last = Number(req.headers["last-event-id"] ?? 0);
    let after = Math.max(
      query.after,
      Number.isSafeInteger(last) && last >= 0 ? last : 0,
    );
    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      Connection: "keep-alive",
    });
    let closed = false;
    const send = () => {
      if (closed || reply.raw.destroyed) return;
      for (const event of service.records.history(runId, after)) {
        if (
          !reply.raw.write(
            `id: ${event.sequence}\ndata: ${JSON.stringify(event)}\n\n`,
          )
        ) {
          reply.raw.destroy();
          return;
        }
        after = event.sequence;
      }
    };
    // Read only committed records, and periodically cover events written during a transaction.
    const changed = (target: string) => {
      if (target === runId) setImmediate(send);
    };
    service.records.events.on("change", changed);
    send();
    const heartbeat = setInterval(() => {
      send();
      if (!closed) reply.raw.write(": heartbeat\n\n");
    }, 3000);
    reply.raw.on("close", () => {
      closed = true;
      clearInterval(heartbeat);
      service.records.events.off("change", changed);
    });
  });
}
